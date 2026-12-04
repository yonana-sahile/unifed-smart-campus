from django.test import SimpleTestCase
from django.urls import resolve
from django.utils import timezone
from rest_framework.test import APITestCase
from django.core import mail
from django.test import override_settings
import re
from datetime import timedelta

from .models import (
    Assignment,
    Course,
    Exam,
    ExamAttempt,
    Grade,
    Question,
    Submission,
    User,
    PasswordResetOTP,
)


class ZoomClassroomRouteTests(SimpleTestCase):
    def test_frontend_classroom_actions_are_routed(self):
        routes = {
            '/api/zoom-sessions/1/attend/': 'attend',
            '/api/zoom-sessions/1/leave-class/': 'leave_class',
            '/api/zoom-sessions/1/chat/': 'classroom_chat',
            '/api/zoom-sessions/1/hand/': 'set_classroom_hand',
            '/api/zoom-sessions/1/lower-hands/': 'lower_classroom_hands',
        }

        for path, action in routes.items():
            with self.subTest(path=path):
                self.assertEqual(resolve(path).func.actions['post'], action)


class CriticalSecurityRegressionTests(APITestCase):
    def create_user(self, username, role, **kwargs):
        return User.objects.create_user(
            username=username,
            password='Base-Line#Secure2026',
            role=role,
            **kwargs,
        )

    def create_course(self, code, instructor, department='Software Engineering'):
        return Course.objects.create(
            course_code=code,
            course_title=f'{code} Course',
            credit_hours=3,
            description='Security regression test course',
            department=department,
            instructor=instructor,
            semester='1',
            academic_year=2026,
        )

    def create_grade(self, student, course):
        return Grade.objects.create(
            student=student,
            student_name=student.full_name,
            course=course,
            course_title=course.course_title,
            course_code=course.course_code,
            credit_hours=course.credit_hours,
            semester=course.semester,
        )

    def create_exam(self, course, question, status='ACTIVE', category='MID_EXAM'):
        exam = Exam.objects.create(
            course=course,
            course_title=course.course_title,
            exam_title='Security Test Exam',
            exam_date=timezone.now(),
            duration_minutes=30,
            total_marks=5,
            instructions='Answer all questions.',
            status=status,
            is_pushed=True,
            category=category,
        )
        exam.questions.add(question)
        return exam

    def test_public_registration_ignores_privileged_role_and_activation_fields(self):
        privileged_roles = (
            'ADMIN', 'DEAN', 'REGISTRAR', 'INSTRUCTOR',
            'DEPARTMENT_HEAD', 'MATERIAL_MANAGER',
        )
        for index, role in enumerate(privileged_roles):
            with self.subTest(role=role):
                response = self.client.post(
                    '/api/auth/register/',
                    {
                        'username': f'public-user-{index}',
                        'email': f'public-user-{index}@example.test',
                        'full_name': 'Public User',
                        'password': 'Initial#SecurePassword2026',
                        'role': role,
                        'is_active': False,
                    },
                    format='json',
                )
                self.assertEqual(response.status_code, 200, response.data)
                user = User.objects.get(username=f'public-user-{index}')
                self.assertEqual(user.role, 'STUDENT')
                self.assertTrue(user.is_active)

    def test_student_cannot_retrieve_unreleased_answer_key(self):
        student = self.create_user('student-answer', 'STUDENT')
        instructor = self.create_user('instructor-answer', 'INSTRUCTOR')
        course = self.create_course('SEC101', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='What is 2 + 2?',
            question_type='MCQ',
            options=['3', '4'],
            correct_answer='4',
            marks=5,
            created_by=instructor,
        )
        exam = self.create_exam(course, question, status='GRADED')
        self.client.force_authenticate(student)

        response = self.client.get(f'/api/exams/{exam.pk}/')
        self.assertEqual(response.status_code, 200, response.data)
        self.assertNotIn('correct_answer', response.data['questions'][0])

        ExamAttempt.objects.create(
            exam=exam,
            exam_title=exam.exam_title,
            student=student,
            student_name=student.full_name,
            answers={'0': '4'},
            score=5,
            status='SUBMITTED',
            submitted_at=timezone.now(),
        )
        released = self.client.get(f'/api/exams/{exam.pk}/')
        self.assertEqual(released.status_code, 200, released.data)
        self.assertEqual(released.data['questions'][0]['correct_answer'], '4')

    def test_student_cannot_modify_grade(self):
        student = self.create_user('student-grade', 'STUDENT')
        instructor = self.create_user('instructor-grade', 'INSTRUCTOR')
        course = self.create_course('GRD101', instructor)
        grade = self.create_grade(student, course)
        self.client.force_authenticate(student)

        response = self.client.patch(
            f'/api/grades/{grade.pk}/',
            {'mid_exam_score': 20},
            format='json',
        )
        self.assertEqual(response.status_code, 403)
        grade.refresh_from_db()
        self.assertEqual(grade.mid_exam_score, 0)

    def test_student_cannot_change_attempt_score(self):
        student = self.create_user('student-attempt', 'STUDENT')
        instructor = self.create_user('instructor-attempt', 'INSTRUCTOR')
        course = self.create_course('ATM101', instructor)
        question = Question.objects.create(
            question_text='Question',
            question_type='MCQ',
            options=['A', 'B'],
            correct_answer='A',
            marks=5,
            created_by=instructor,
        )
        exam = self.create_exam(course, question)
        self.create_grade(student, course)
        attempt = ExamAttempt.objects.create(
            exam=exam,
            exam_title=exam.exam_title,
            student=student,
            student_name=student.full_name,
        )
        self.client.force_authenticate(student)

        response = self.client.patch(
            f'/api/exam-attempts/{attempt.pk}/',
            {'score': 5},
            format='json',
        )
        self.assertEqual(response.status_code, 400)
        attempt.refresh_from_db()
        self.assertIsNone(attempt.score)

    def test_student_cannot_change_submission_grading_status(self):
        student = self.create_user('student-submission', 'STUDENT')
        instructor = self.create_user('instructor-submission', 'INSTRUCTOR')
        course = self.create_course('SUB101', instructor)
        assignment = Assignment.objects.create(
            course=course,
            title='Security Assignment',
            due_date=timezone.now(),
            description='Test assignment',
        )
        submission = Submission.objects.create(
            assignment=assignment,
            assignment_title=assignment.title,
            course=course,
            student=student,
            student_name=student.full_name,
        )
        self.client.force_authenticate(student)

        response = self.client.patch(
            f'/api/submissions/{submission.pk}/',
            {'status': 'GRADED', 'score': 100},
            format='json',
        )
        self.assertEqual(response.status_code, 400)
        submission.refresh_from_db()
        self.assertEqual(submission.status, 'PENDING')
        self.assertIsNone(submission.score)

    def test_instructor_cannot_modify_records_outside_assigned_course(self):
        instructor = self.create_user('instructor-own', 'INSTRUCTOR')
        other_instructor = self.create_user('instructor-other', 'INSTRUCTOR')
        student = self.create_user('student-other', 'STUDENT')
        own_course = self.create_course('OWN101', instructor)
        other_course = self.create_course('OTH101', other_instructor, 'Other Department')
        grade = self.create_grade(student, other_course)
        assignment = Assignment.objects.create(
            course=other_course,
            title='Other Assignment',
            due_date=timezone.now(),
            description='Test assignment',
        )
        submission = Submission.objects.create(
            assignment=assignment,
            assignment_title=assignment.title,
            course=other_course,
            student=student,
            student_name=student.full_name,
        )
        question = Question.objects.create(
            question_text='Other question',
            question_type='MCQ',
            options=['A', 'B'],
            correct_answer='A',
            marks=5,
            created_by=other_instructor,
        )
        exam = self.create_exam(other_course, question)
        attempt = ExamAttempt.objects.create(
            exam=exam,
            exam_title=exam.exam_title,
            student=student,
            student_name=student.full_name,
        )
        self.client.force_authenticate(instructor)

        grade_response = self.client.patch(
            f'/api/grades/{grade.pk}/',
            {'mid_exam_score': 12},
            format='json',
        )
        submission_response = self.client.patch(
            f'/api/submissions/{submission.pk}/',
            {'score': 12, 'status': 'GRADED'},
            format='json',
        )
        attempt_response = self.client.patch(
            f'/api/exam-attempts/{attempt.pk}/',
            {'score': 12},
            format='json',
        )
        question_response = self.client.patch(
            f'/api/questions/{question.pk}/',
            {'question_text': 'Changed'},
            format='json',
        )
        self.assertEqual(grade_response.status_code, 404)
        self.assertEqual(submission_response.status_code, 404)
        self.assertEqual(attempt_response.status_code, 404)
        self.assertEqual(question_response.status_code, 404)
        self.assertNotEqual(own_course.pk, other_course.pk)

    def test_profile_update_without_password_preserves_password(self):
        user = self.create_user('profile-user', 'STUDENT', first_name='Before')
        self.client.force_authenticate(user)

        response = self.client.patch(
            f'/api/users/{user.pk}/',
            {'full_name': 'Updated Profile', 'phone_number': '5551234'},
            format='json',
        )
        self.assertEqual(response.status_code, 200, response.data)
        user.refresh_from_db()
        self.assertTrue(user.check_password('Base-Line#Secure2026'))
        self.assertEqual(user.full_name, 'Updated Profile')

    def test_password_change_requires_current_password_and_validates_new_password(self):
        user = self.create_user('password-user', 'STUDENT')
        self.client.force_authenticate(user)

        weak_password = self.client.post(
            '/api/users/change_password/',
            {
                'current_password': 'Base-Line#Secure2026',
                'new_password': 'weak',
            },
            format='json',
        )
        self.assertEqual(weak_password.status_code, 400)
        user.refresh_from_db()
        self.assertTrue(user.check_password('Base-Line#Secure2026'))

        invalid_current = self.client.post(
            '/api/users/change_password/',
            {
                'current_password': 'wrong-current-password',
                'new_password': 'Fresh#SecurePassword2026',
            },
            format='json',
        )
        self.assertEqual(invalid_current.status_code, 400)
        user.refresh_from_db()
        self.assertTrue(user.check_password('Base-Line#Secure2026'))

        changed = self.client.post(
            '/api/users/change_password/',
            {
                'current_password': 'Base-Line#Secure2026',
                'new_password': 'Fresh#SecurePassword2026',
            },
            format='json',
        )
        self.assertEqual(changed.status_code, 200, changed.data)
        user.refresh_from_db()
        self.assertTrue(user.check_password('Fresh#SecurePassword2026'))

    def test_unauthorized_users_cannot_access_privileged_account_creation(self):
        student = self.create_user('student-unauthorized', 'STUDENT')
        self.client.force_authenticate(student)
        response = self.client.post(
            '/api/users/',
            {
                'username': 'unauthorized-admin',
                'full_name': 'Unauthorized Admin',
                'email': 'unauthorized-admin@example.test',
                'password': 'Initial#SecurePassword2026',
                'role': 'ADMIN',
            },
            format='json',
        )
        self.assertEqual(response.status_code, 403)
        self.assertFalse(User.objects.filter(username='unauthorized-admin').exists())

        self.client.force_authenticate(user=None)
        grades_response = self.client.get('/api/grades/')
        self.assertEqual(grades_response.status_code, 401)
        password_response = self.client.post(
            '/api/users/change_password/',
            {'current_password': 'x', 'new_password': 'Fresh#SecurePassword2026'},
            format='json',
        )
        self.assertEqual(password_response.status_code, 401)

    @override_settings(
        EMAIL_BACKEND='django.core.mail.backends.locmem.EmailBackend',
        EMAIL_HOST_USER='security@example.test',
    )
    def test_password_reset_is_enumeration_safe_and_otp_is_hashed(self):
        known = self.create_user(
            'known-reset',
            'STUDENT',
            email='known-reset@example.test',
        )
        mail.outbox = []

        known_response = self.client.post(
            '/api/users/request_password_reset/',
            {'email': known.email},
            format='json',
        )
        unknown_response = self.client.post(
            '/api/users/request_password_reset/',
            {'email': 'unknown-reset@example.test'},
            format='json',
        )

        self.assertEqual(known_response.status_code, 200)
        self.assertEqual(unknown_response.status_code, 200)
        self.assertEqual(known_response.data, unknown_response.data)

        reset = PasswordResetOTP.objects.get(email=known.email)
        self.assertTrue(reset.otp_hash)
        self.assertNotEqual(reset.otp_hash, known.email)
        self.assertEqual(reset.failed_attempts, 0)
        self.assertEqual(reset.otp_hash, reset.otp_hash.lower())
        self.assertEqual(len(mail.outbox), 1)

        for _ in range(6):
            brute_response = self.client.post(
                '/api/users/confirm_password_reset/',
                {
                    'email': known.email,
                    'otp': '000000',
                    'new_password': 'Brute-Force#Secure2026',
                },
                format='json',
            )
            self.assertIn(brute_response.status_code, (400, 429))

        known.refresh_from_db()
        self.assertTrue(known.check_password('Base-Line#Secure2026'))
        self.assertFalse(
            PasswordResetOTP.objects.filter(email=known.email).exists()
        )

    def test_exam_rejects_attempt_before_start_and_after_duration(self):
        student = self.create_user('timed-student', 'STUDENT')
        instructor = self.create_user('timed-instructor', 'INSTRUCTOR')
        course = self.create_course('TIME101', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Timed question',
            question_type='MCQ',
            options=['A', 'B'],
            correct_answer='A',
            marks=5,
            created_by=instructor,
        )
        exam = self.create_exam(course, question)
        exam.exam_date = timezone.now() + timedelta(hours=1)
        exam.save(update_fields=['exam_date'])
        self.client.force_authenticate(student)

        before_start = self.client.post(
            '/api/exam-attempts/',
            {'exam': exam.pk, 'answers': {}},
            format='json',
        )
        self.assertEqual(before_start.status_code, 400)

        exam.exam_date = timezone.now() - timedelta(minutes=31)
        exam.save(update_fields=['exam_date'])
        expired = self.client.post(
            '/api/exam-attempts/',
            {'exam': exam.pk, 'answers': {}},
            format='json',
        )
        self.assertEqual(expired.status_code, 400)

    def test_final_exam_does_not_overwrite_midterm_grade(self):
        student = self.create_user('final-grade-student', 'STUDENT')
        instructor = self.create_user('final-grade-instructor', 'INSTRUCTOR')
        course = self.create_course('FINAL101', instructor)
        grade = self.create_grade(student, course)
        grade.mid_exam_score = 18
        grade.save(update_fields=['mid_exam_score'])

        question = Question.objects.create(
            question_text='Final question',
            question_type='MCQ',
            options=['A', 'B'],
            correct_answer='A',
            marks=5,
            created_by=instructor,
        )
        exam = self.create_exam(course, question, category='FINAL_EXAM')
        attempt = ExamAttempt.objects.create(
            exam=exam,
            exam_title=exam.exam_title,
            student=student,
            student_name=student.full_name,
        )
        self.client.force_authenticate(student)

        response = self.client.post(
            f'/api/exam-attempts/{attempt.pk}/submit/',
            {'answers': {'0': 'A'}},
            format='json',
        )
        self.assertEqual(response.status_code, 200)
        grade.refresh_from_db()
        self.assertEqual(grade.mid_exam_score, 18)
        self.assertEqual(grade.final_exam_score, 5)

    def test_exam_attempt_submission_is_duplicate_safe(self):
        student = self.create_user('duplicate-student', 'STUDENT')
        instructor = self.create_user('duplicate-instructor', 'INSTRUCTOR')
        course = self.create_course('DUP101', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Duplicate question',
            question_type='MCQ',
            options=['A', 'B'],
            correct_answer='A',
            marks=5,
            created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt = ExamAttempt.objects.create(
            exam=exam,
            exam_title=exam.exam_title,
            student=student,
            student_name=student.full_name,
        )
        self.client.force_authenticate(student)

        first = self.client.post(
            f'/api/exam-attempts/{attempt.pk}/submit/',
            {'answers': {'0': 'A'}},
            format='json',
        )
        second = self.client.post(
            f'/api/exam-attempts/{attempt.pk}/submit/',
            {'answers': {'0': 'A'}},
            format='json',
        )
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 400)
        attempt.refresh_from_db()
        self.assertEqual(attempt.status, 'SUBMITTED')
        self.assertEqual(attempt.score, 5)

    def test_direct_exam_submission_is_repeat_safe_but_allows_different_attempts(self):
        student = self.create_user('direct-submit-student', 'STUDENT')
        instructor = self.create_user('direct-submit-instructor', 'INSTRUCTOR')
        course = self.create_course('DIRECT101', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Direct submission question',
            question_type='MCQ',
            options=['A', 'B'],
            correct_answer='A',
            marks=5,
            created_by=instructor,
        )
        exam = self.create_exam(course, question)
        self.client.force_authenticate(student)

        first = self.client.post(
            f'/api/exams/{exam.pk}/submit_attempt/',
            {'answers': {'0': 'A'}},
            format='json',
        )
        repeat = self.client.post(
            f'/api/exams/{exam.pk}/submit_attempt/',
            {'answers': {'0': 'A'}},
            format='json',
        )
        different = self.client.post(
            f'/api/exams/{exam.pk}/submit_attempt/',
            {'answers': {'0': 'B'}},
            format='json',
        )

        self.assertEqual(first.status_code, 200)
        self.assertEqual(repeat.status_code, 200)
        self.assertEqual(repeat.data['id'], first.data['id'])
        self.assertEqual(different.status_code, 200)
        self.assertNotEqual(different.data['id'], first.data['id'])
        attempts = ExamAttempt.objects.filter(
            exam=exam,
            student=student,
            status='SUBMITTED',
        )
        self.assertEqual(attempts.count(), 2)

    def test_password_reset_model_string_does_not_reference_removed_field(self):
        reset = PasswordResetOTP.objects.create(
            email='otp-string@example.test',
            otp_hash='f' * 64,
        )
        self.assertEqual(str(reset), 'otp-string@example.test - OTP record')

    def test_department_membership_does_not_replace_course_enrollment(self):
        student = self.create_user(
            'dept-only-student',
            'STUDENT',
            department='Software Engineering',
        )
        instructor = self.create_user('dept-only-instructor', 'INSTRUCTOR')
        course = self.create_course('DEP101', instructor)
        question = Question.objects.create(
            question_text='Enrollment question',
            question_type='MCQ',
            options=['A', 'B'],
            correct_answer='A',
            marks=5,
            created_by=instructor,
        )
        exam = self.create_exam(course, question)
        self.client.force_authenticate(student)

        response = self.client.post(
            '/api/exam-attempts/',
            {'exam': exam.pk, 'answers': {}},
            format='json',
        )
        self.assertEqual(response.status_code, 403)

    def test_assignment_submission_rejects_past_deadline(self):
        student = self.create_user('deadline-student', 'STUDENT')
        instructor = self.create_user('deadline-instructor', 'INSTRUCTOR')
        course = self.create_course('DEAD101', instructor)
        self.create_grade(student, course)
        assignment = Assignment.objects.create(
            course=course,
            title='Past deadline',
            due_date=timezone.now() - timedelta(minutes=1),
            description='Deadline test',
        )
        self.client.force_authenticate(student)

        response = self.client.post(
            '/api/submissions/',
            {
                'assignment': assignment.pk,
            },
            format='json',
        )
        self.assertEqual(response.status_code, 400)

    def test_instructor_student_response_excludes_sensitive_financial_data(self):
        student = self.create_user(
            'restricted-student',
            'STUDENT',
            phone_number='555-0100',
            student_id='STUDENT-RESTRICTED',
            gpa=3.8,
            cgpa=3.7,
            outstanding_fees=500,
        )
        instructor = self.create_user('restricted-instructor', 'INSTRUCTOR')
        course = self.create_course('SEC200', instructor)
        self.create_grade(student, course)
        self.client.force_authenticate(instructor)

        response = self.client.get('/api/users/')
        self.assertEqual(response.status_code, 200)
        data = response.data.get('results', response.data)
        student_row = next(
            (row for row in data if row.get('id') == student.pk),
            None,
        )
        self.assertIsNotNone(student_row)
        self.assertNotIn('gpa', student_row)
        self.assertNotIn('cgpa', student_row)
        self.assertNotIn('phone_number', student_row)
        self.assertNotIn('outstanding_fees', student_row)
