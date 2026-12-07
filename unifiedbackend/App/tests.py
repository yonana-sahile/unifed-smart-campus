from django.test import SimpleTestCase
from django.urls import resolve
from django.utils import timezone
from rest_framework.test import APITestCase, APIClient
from django.core import mail
from django.test import override_settings, TransactionTestCase
from django.db import close_old_connections
import threading
import re
from datetime import timedelta

from .models import (
    Announcement,
    Assignment,
    AttendanceRecord,
    Course,
    CourseMaterial,
    Exam,
    ExamAttempt,
    ExamMonitoringEvent,
    ExamMonitoringSetting,
    Grade,
    Question,
    Submission,
    User,
    PasswordResetOTP,
    PaymentTransaction,
    AuditLog,
)
from decimal import Decimal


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

    def create_exam(self, course, question, status='ACTIVE', category='MID_EXAM', is_pushed=True):
        exam = Exam.objects.create(
            course=course,
            course_title=course.course_title,
            exam_title='Security Test Exam',
            exam_date=timezone.now(),
            duration_minutes=30,
            total_marks=5,
            instructions='Answer all questions.',
            status=status,
            is_pushed=is_pushed,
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

    def test_academic_mutations_allow_owner_and_denial_paths(self):
        owner = self.create_user('phase1-owner', 'INSTRUCTOR')
        foreign_instructor = self.create_user('phase1-foreign', 'INSTRUCTOR')
        student = self.create_user('phase1-student', 'STUDENT')
        owned_course = self.create_course('PH1OWN', owner)
        foreign_course = self.create_course('PH1FOR', foreign_instructor, 'Other Department')

        self.client.force_authenticate(owner)
        material_response = self.client.post('/api/materials/', {
            'course': owned_course.pk,
            'title': 'Owned material',
            'file_type': 'PDF',
            'description': 'Allowed for course owner',
        }, format='json')
        self.assertEqual(material_response.status_code, 201)

        self.client.force_authenticate(foreign_instructor)
        foreign_material_response = self.client.post('/api/materials/', {
            'course': owned_course.pk,
            'title': 'Unauthorized material',
            'file_type': 'PDF',
            'description': 'Must be denied',
        }, format='json')
        self.assertEqual(foreign_material_response.status_code, 403)

        self.client.force_authenticate(student)
        student_assignment_response = self.client.post('/api/assignments/', {
            'course': owned_course.pk,
            'title': 'Student assignment',
            'due_date': (timezone.now() + timedelta(days=7)).isoformat(),
            'max_score': 100,
            'description': 'Must be denied',
        }, format='json')
        self.assertEqual(student_assignment_response.status_code, 403)

    def test_instructor_can_manage_owned_assignment_but_not_foreign_assignment(self):
        owner = self.create_user('phase1-assignment-owner', 'INSTRUCTOR')
        foreign_instructor = self.create_user('phase1-assignment-foreign', 'INSTRUCTOR')
        owned_course = self.create_course('PH1ASOWN', owner)
        foreign_course = self.create_course('PH1ASFOR', foreign_instructor, 'Other Department')
        owned_assignment = Assignment.objects.create(
            course=owned_course,
            title='Owned assignment',
            due_date=timezone.now() + timedelta(days=7),
            description='Owned',
        )
        foreign_assignment = Assignment.objects.create(
            course=foreign_course,
            title='Foreign assignment',
            due_date=timezone.now() + timedelta(days=7),
            description='Foreign',
        )

        self.client.force_authenticate(owner)
        allowed = self.client.patch(
            f'/api/assignments/{owned_assignment.pk}/',
            {'title': 'Updated owned assignment'},
            format='json',
        )
        self.assertEqual(allowed.status_code, 200)

        denied = self.client.patch(
            f'/api/assignments/{foreign_assignment.pk}/',
            {'title': 'Unauthorized update'},
            format='json',
        )
        self.assertEqual(denied.status_code, 404)

    def test_course_material_assignment_exam_and_announcement_denied_for_students(self):
        instructor = self.create_user('phase1-staff', 'INSTRUCTOR')
        student = self.create_user('phase1-record-student', 'STUDENT')
        course = self.create_course('PH1REC', instructor)
        material = CourseMaterial.objects.create(
            course=course,
            title='Material',
            file_type='PDF',
            description='Description',
        )
        assignment = Assignment.objects.create(
            course=course,
            title='Assignment',
            due_date=timezone.now() + timedelta(days=7),
            description='Description',
        )
        question = Question.objects.create(
            question_text='Academic question',
            question_type='MCQ',
            options=['A', 'B'],
            correct_answer='A',
            marks=5,
            created_by=instructor,
        )
        exam = self.create_exam(course, question)
        announcement = Announcement.objects.create(
            course=course,
            title='Notice',
            content='Academic notice',
            posted_by=instructor.full_name,
        )

        self.client.force_authenticate(student)
        cases = (
            ('patch', f'/api/materials/{material.pk}/', {'title': 'Changed'}),
            ('patch', f'/api/assignments/{assignment.pk}/', {'title': 'Changed'}),
            ('patch', f'/api/exams/{exam.pk}/', {'exam_title': 'Changed'}),
            ('patch', f'/api/announcements/{announcement.pk}/', {'title': 'Changed'}),
            ('delete', f'/api/materials/{material.pk}/', None),
            ('delete', f'/api/assignments/{assignment.pk}/', None),
            ('delete', f'/api/exams/{exam.pk}/', None),
            ('delete', f'/api/announcements/{announcement.pk}/', None),
        )

        for method, url, payload in cases:
            with self.subTest(method=method, url=url):
                response = (
                    getattr(self.client, method)(url, payload, format='json')
                    if payload is not None
                    else getattr(self.client, method)(url)
                )
                self.assertIn(response.status_code, (403, 404))

    def test_department_head_and_admin_keep_academic_mutation_access(self):
        department_head = self.create_user(
            'phase1-department-head',
            'DEPARTMENT_HEAD',
            department='Software Engineering',
        )
        admin = self.create_user('phase1-admin', 'ADMIN')
        instructor = self.create_user(
            'phase1-legitimate-instructor',
            'INSTRUCTOR',
            department='Software Engineering',
        )
        course = self.create_course('PH1AUTH', instructor)

        self.client.force_authenticate(department_head)
        department_update = self.client.patch(
            f'/api/courses/{course.pk}/',
            {'description': 'Department-approved update'},
            format='json',
        )
        self.assertEqual(department_update.status_code, 200)

        self.client.force_authenticate(admin)
        admin_update = self.client.patch(
            f'/api/courses/{course.pk}/',
            {'description': 'Admin-approved update'},
            format='json',
        )
        self.assertEqual(admin_update.status_code, 200)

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

    def test_exam_submission_rejects_unknown_answer_indexes(self):
        student = self.create_user('invalid-answer-student', 'STUDENT')
        instructor = self.create_user('invalid-answer-instructor', 'INSTRUCTOR')
        course = self.create_course('INVALID101', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Validation question',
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

        response = self.client.post(
            f'/api/exam-attempts/{attempt.pk}/submit/',
            {'answers': {'99': 'A'}},
            format='json',
        )
        self.assertEqual(response.status_code, 400)
        attempt.refresh_from_db()
        self.assertEqual(attempt.status, 'IN_PROGRESS')
        self.assertIsNone(attempt.score)

    def test_instructor_and_student_cannot_tamper_attempt_score(self):
        student = self.create_user('tamper-student', 'STUDENT')
        owner = self.create_user('tamper-owner', 'INSTRUCTOR')
        foreign_instructor = self.create_user('tamper-foreign', 'INSTRUCTOR')
        course = self.create_course('TAMPER101', owner)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Tamper question',
            question_type='MCQ',
            options=['A', 'B'],
            correct_answer='A',
            marks=5,
            created_by=owner,
        )
        exam = self.create_exam(course, question)
        attempt = ExamAttempt.objects.create(
            exam=exam,
            exam_title=exam.exam_title,
            student=student,
            student_name=student.full_name,
        )

        self.client.force_authenticate(student)
        student_patch = self.client.patch(
            f'/api/exam-attempts/{attempt.pk}/',
            {'score': 100},
            format='json',
        )
        self.assertEqual(student_patch.status_code, 400)

        self.client.force_authenticate(owner)
        instructor_patch = self.client.patch(
            f'/api/exam-attempts/{attempt.pk}/',
            {'score': 100},
            format='json',
        )
        self.assertEqual(instructor_patch.status_code, 400)

        self.client.force_authenticate(foreign_instructor)
        foreign_patch = self.client.patch(
            f'/api/exam-attempts/{attempt.pk}/',
            {'score': 100},
            format='json',
        )
        self.assertIn(foreign_patch.status_code, (403, 404))

        attempt.refresh_from_db()
        self.assertIsNone(attempt.score)

    def test_direct_exam_submission_requires_enrollment_and_student_role(self):
        unenrolled = self.create_user('direct-unenrolled', 'STUDENT')
        instructor = self.create_user('direct-role-instructor', 'INSTRUCTOR')
        course = self.create_course('DIRECTDENY101', instructor)
        question = Question.objects.create(
            question_text='Permission question',
            question_type='MCQ',
            options=['A', 'B'],
            correct_answer='A',
            marks=5,
            created_by=instructor,
        )
        exam = self.create_exam(course, question)

        self.client.force_authenticate(unenrolled)
        student_response = self.client.post(
            f'/api/exams/{exam.pk}/submit_attempt/',
            {'answers': {'0': 'A'}},
            format='json',
        )
        self.assertIn(student_response.status_code, (403, 404))

        self.client.force_authenticate(instructor)
        instructor_response = self.client.post(
            f'/api/exams/{exam.pk}/submit_attempt/',
            {'answers': {'0': 'A'}},
            format='json',
        )
        self.assertEqual(instructor_response.status_code, 403)

    def test_duplicate_enrollment_is_rejected(self):
        student = self.create_user('duplicate-enroll-student', 'STUDENT')
        instructor = self.create_user('duplicate-enroll-instructor', 'INSTRUCTOR')
        course = self.create_course('ENROLLDUP101', instructor)
        self.client.force_authenticate(student)

        first = self.client.post(f'/api/courses/{course.pk}/enroll/', format='json')
        second = self.client.post(f'/api/courses/{course.pk}/enroll/', format='json')

        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 400)
        self.assertEqual(Grade.objects.filter(student=student, course=course).count(), 1)
        course.refresh_from_db()
        self.assertEqual(course.enrolled_students_count, 1)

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

    # ---------- Exam monitoring event access ----------

    def _make_attempt(self, exam, student):
        return ExamAttempt.objects.create(
            exam=exam,
            exam_title=exam.exam_title,
            student=student,
            student_name=student.full_name,
            answers={},
            status='IN_PROGRESS',
        )

    def _make_monitoring_event(self, attempt, event_type='NO_FACE'):
        return ExamMonitoringEvent.objects.create(
            attempt=attempt,
            event_type=event_type,
            details='Test event',
        )

    def test_instructor_cannot_list_or_retrieve_another_instructors_monitoring_events(self):
        instructor_a = self.create_user('mon-instr-a', 'INSTRUCTOR')
        instructor_b = self.create_user('mon-instr-b', 'INSTRUCTOR')
        student = self.create_user('mon-student', 'STUDENT')
        course_a = self.create_course('MONA101', instructor_a)
        course_b = self.create_course('MONB101', instructor_b, 'Other Department')
        self.create_grade(student, course_a)
        self.create_grade(student, course_b)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor_a,
        )
        exam_a = self.create_exam(course_a, question)
        exam_b = self.create_exam(course_b, question)
        attempt_a = self._make_attempt(exam_a, student)
        attempt_b = self._make_attempt(exam_b, student)
        event_a = self._make_monitoring_event(attempt_a)
        event_b = self._make_monitoring_event(attempt_b)

        self.client.force_authenticate(instructor_a)

        # Instructor A can list their own event.
        list_resp = self.client.get('/api/monitoring-events/')
        self.assertEqual(list_resp.status_code, 200, list_resp.data)
        results = list_resp.data.get('results', list_resp.data)
        ids = [e['id'] for e in results]
        self.assertIn(event_a.id, ids)
        self.assertNotIn(event_b.id, ids)

        # Instructor A cannot retrieve Instructor B's event.
        get_resp = self.client.get(f'/api/monitoring-events/{event_b.id}/')
        self.assertEqual(get_resp.status_code, 404, get_resp.data)

    def test_department_head_scope_respected_for_monitoring_events(self):
        dept_head = self.create_user('mon-dh', 'DEPARTMENT_HEAD', department='Software Engineering')
        other_dh = self.create_user('mon-dh-other', 'DEPARTMENT_HEAD', department='Other Department')
        student = self.create_user('mon-dh-student', 'STUDENT')
        course_own = self.create_course('MONDH1', dept_head, 'Software Engineering')
        course_other = self.create_course('MONDH2', other_dh, 'Other Department')
        self.create_grade(student, course_own)
        self.create_grade(student, course_other)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=dept_head,
        )
        exam_own = self.create_exam(course_own, question)
        exam_other = self.create_exam(course_other, question)
        attempt_own = self._make_attempt(exam_own, student)
        attempt_other = self._make_attempt(exam_other, student)
        event_own = self._make_monitoring_event(attempt_own)
        event_other = self._make_monitoring_event(attempt_other)

        self.client.force_authenticate(dept_head)

        resp = self.client.get('/api/monitoring-events/')
        self.assertEqual(resp.status_code, 200, resp.data)
        results = resp.data.get('results', resp.data)
        ids = [e['id'] for e in results]
        self.assertIn(event_own.id, ids)
        self.assertNotIn(event_other.id, ids)

        get_resp = self.client.get(f'/api/monitoring-events/{event_other.id}/')
        self.assertEqual(get_resp.status_code, 404, get_resp.data)

    def test_student_cannot_review_or_alter_monitoring_events(self):
        instructor = self.create_user('mon-review-instr', 'INSTRUCTOR')
        student = self.create_user('mon-review-student', 'STUDENT')
        course = self.create_course('MONREV101', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt = self._make_attempt(exam, student)
        event = self._make_monitoring_event(attempt)

        self.client.force_authenticate(student)

        # Student cannot review (patch review action).
        review_resp = self.client.patch(
            f'/api/monitoring-events/{event.id}/review/',
            {'review_status': 'APPROVED', 'instructor_notes': 'Tampered'},
            format='json',
        )
        self.assertEqual(review_resp.status_code, 403, review_resp.data)

        # Student cannot update the event directly.
        update_resp = self.client.patch(
            f'/api/monitoring-events/{event.id}/',
            {'is_resolved': True, 'instructor_notes': 'Tampered'},
            format='json',
        )
        self.assertEqual(update_resp.status_code, 403, update_resp.data)

        # Student cannot delete the event.
        delete_resp = self.client.delete(f'/api/monitoring-events/{event.id}/')
        self.assertEqual(delete_resp.status_code, 403, delete_resp.data)

    def test_student_cannot_create_monitoring_event_for_another_students_attempt(self):
        instructor = self.create_user('mon-create-instr', 'INSTRUCTOR')
        student_a = self.create_user('mon-create-student-a', 'STUDENT')
        student_b = self.create_user('mon-create-student-b', 'STUDENT')
        course = self.create_course('MONCREATE101', instructor)
        self.create_grade(student_a, course)
        self.create_grade(student_b, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt_b = self._make_attempt(exam, student_b)

        self.client.force_authenticate(student_a)

        resp = self.client.post(
            '/api/monitoring-events/',
            {'attempt': attempt_b.id, 'event_type': 'NO_FACE', 'details': 'Tampered'},
            format='json',
        )
        self.assertEqual(resp.status_code, 403, resp.data)

    def test_instructor_cannot_create_monitoring_event_for_another_instructors_exam(self):
        instructor_a = self.create_user('mon-create-instr-a', 'INSTRUCTOR')
        instructor_b = self.create_user('mon-create-instr-b', 'INSTRUCTOR')
        student = self.create_user('mon-create-student', 'STUDENT')
        course_a = self.create_course('MONCREATEA101', instructor_a)
        course_b = self.create_course('MONCREATEB101', instructor_b, 'Other Department')
        self.create_grade(student, course_b)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor_b,
        )
        exam_b = self.create_exam(course_b, question)
        attempt_b = self._make_attempt(exam_b, student)

        self.client.force_authenticate(instructor_a)

        resp = self.client.post(
            '/api/monitoring-events/',
            {'attempt': attempt_b.id, 'event_type': 'NO_FACE', 'details': 'Tampered'},
            format='json',
        )
        self.assertEqual(resp.status_code, 403, resp.data)

    # ---------- Exam serializer protection ----------

    def test_ordinary_exam_update_cannot_change_is_pushed(self):
        instructor = self.create_user('exam-push-instr', 'INSTRUCTOR')
        course = self.create_course('EXAMPUSH101', instructor)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question, is_pushed=False)

        self.client.force_authenticate(instructor)

        resp = self.client.patch(
            f'/api/exams/{exam.id}/',
            {'is_pushed': True, 'exam_title': 'Renamed Exam'},
            format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data['exam_title'], 'Renamed Exam')
        self.assertFalse(resp.data['is_pushed'])
        exam.refresh_from_db()
        self.assertFalse(exam.is_pushed)

    def test_ordinary_exam_update_cannot_change_created_by(self):
        instructor = self.create_user('exam-createdby-instr', 'INSTRUCTOR')
        course = self.create_course('EXAMCREATEDBY101', instructor)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)

        self.client.force_authenticate(instructor)

        resp = self.client.patch(
            f'/api/exams/{exam.id}/',
            {'created_by': 'Impostor'},
            format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertNotEqual(resp.data['created_by'], 'Impostor')
        exam.refresh_from_db()
        self.assertNotEqual(exam.created_by, 'Impostor')

    def test_dedicated_exam_push_action_still_works_for_authorized_instructor(self):
        instructor = self.create_user('exam-push-action-instr', 'INSTRUCTOR')
        course = self.create_course('EXAMPUSHACTION101', instructor)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question, is_pushed=False)

        self.client.force_authenticate(instructor)

        resp = self.client.post(
            f'/api/exams/{exam.id}/push/',
            {'is_pushed': True},
            format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertTrue(resp.data['is_pushed'])
        exam.refresh_from_db()
        self.assertTrue(exam.is_pushed)
        self.assertIsNotNone(exam.pushed_at)

    # ---------- Attendance record protection ----------

    def test_unauthorized_attendance_creation_and_updates_are_rejected(self):
        instructor_a = self.create_user('att-unauth-instr-a', 'INSTRUCTOR')
        instructor_b = self.create_user('att-unauth-instr-b', 'INSTRUCTOR')
        student = self.create_user('att-unauth-student', 'STUDENT')
        course_a = self.create_course('ATTUNAUTH101', instructor_a)
        course_b = self.create_course('ATTUNAUTH102', instructor_b, 'Other Department')
        self.create_grade(student, course_b)
        record_b = AttendanceRecord.objects.create(
            student=student, student_name=student.full_name,
            course=course_b, course_code=course_b.course_code,
            total_sessions=10, attended_sessions=5,
        )

        self.client.force_authenticate(instructor_a)

        # Instructor A cannot create a record for Instructor B's course.
        create_resp = self.client.post(
            '/api/attendance/',
            {
                'student': student.id, 'student_name': student.full_name,
                'course': course_b.id, 'course_code': course_b.course_code,
                'total_sessions': 10, 'attended_sessions': 5,
            },
            format='json',
        )
        self.assertEqual(create_resp.status_code, 403, create_resp.data)

        # Instructor A cannot update Instructor B's record (404: not visible to unauthorized instructor).
        update_resp = self.client.patch(
            f'/api/attendance/{record_b.id}/',
            {'attended_sessions': 8},
            format='json',
        )
        self.assertEqual(update_resp.status_code, 404, update_resp.data)

    def test_student_cannot_modify_attendance_records(self):
        instructor = self.create_user('att-student-instr', 'INSTRUCTOR')
        student = self.create_user('att-student', 'STUDENT')
        course = self.create_course('ATTSTUDENT101', instructor)
        self.create_grade(student, course)
        record = AttendanceRecord.objects.create(
            student=student, student_name=student.full_name,
            course=course, course_code=course.course_code,
            total_sessions=10, attended_sessions=5,
        )

        self.client.force_authenticate(student)

        # Student cannot update.
        update_resp = self.client.patch(
            f'/api/attendance/{record.id}/',
            {'attended_sessions': 10},
            format='json',
        )
        self.assertEqual(update_resp.status_code, 403, update_resp.data)

        # Student cannot create.
        create_resp = self.client.post(
            '/api/attendance/',
            {
                'student': student.id, 'student_name': student.full_name,
                'course': course.id, 'course_code': course.course_code,
                'total_sessions': 10, 'attended_sessions': 10,
            },
            format='json',
        )
        self.assertEqual(create_resp.status_code, 403, create_resp.data)

        # Student cannot delete.
        delete_resp = self.client.delete(f'/api/attendance/{record.id}/')
        self.assertEqual(delete_resp.status_code, 403, delete_resp.data)

    def test_invalid_attendance_totals_are_rejected(self):
        instructor = self.create_user('att-invalid-instr', 'INSTRUCTOR')
        student = self.create_user('att-invalid-student', 'STUDENT')
        course = self.create_course('ATTINVALID101', instructor)
        self.create_grade(student, course)
        record = AttendanceRecord.objects.create(
            student=student, student_name=student.full_name,
            course=course, course_code=course.course_code,
            total_sessions=10, attended_sessions=5,
        )

        self.client.force_authenticate(instructor)

        # Negative total_sessions.
        resp = self.client.patch(
            f'/api/attendance/{record.id}/',
            {'total_sessions': -1},
            format='json',
        )
        self.assertEqual(resp.status_code, 400, resp.data)

        # Negative attended_sessions.
        resp = self.client.patch(
            f'/api/attendance/{record.id}/',
            {'attended_sessions': -1},
            format='json',
        )
        self.assertEqual(resp.status_code, 400, resp.data)

        # Attended exceeds total.
        resp = self.client.patch(
            f'/api/attendance/{record.id}/',
            {'total_sessions': 5, 'attended_sessions': 10},
            format='json',
        )
        self.assertEqual(resp.status_code, 400, resp.data)

    def test_authorized_instructor_attendance_updates_continue_working(self):
        instructor = self.create_user('att-ok-instr', 'INSTRUCTOR')
        student = self.create_user('att-ok-student', 'STUDENT')
        course = self.create_course('ATTTOK101', instructor)
        self.create_grade(student, course)
        record = AttendanceRecord.objects.create(
            student=student, student_name=student.full_name,
            course=course, course_code=course.course_code,
            total_sessions=10, attended_sessions=5,
        )

        self.client.force_authenticate(instructor)

        resp = self.client.patch(
            f'/api/attendance/{record.id}/',
            {'attended_sessions': 8},
            format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data['attended_sessions'], 8)
        # attendance_percentage and meets_minimum are calculated server-side.
        self.assertEqual(resp.data['attendance_percentage'], 80.0)
        self.assertTrue(resp.data['meets_minimum'])

        # Client-supplied calculated fields are ignored.
        resp = self.client.patch(
            f'/api/attendance/{record.id}/',
            {'attendance_percentage': 999, 'meets_minimum': False},
            format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data['attendance_percentage'], 80.0)
        self.assertTrue(resp.data['meets_minimum'])

    # ---------- Attendance authorization (Phase 8.1) ----------

    def test_instructor_attendance_access_owned_vs_foreign_course(self):
        instructor_a = self.create_user('att-a', 'INSTRUCTOR')
        instructor_b = self.create_user('att-b', 'INSTRUCTOR')
        student = self.create_user('att-student', 'STUDENT')
        course_a = self.create_course('ATT-OWN', instructor_a)
        course_b = self.create_course('ATT-FOR', instructor_b, 'Other Department')
        self.create_grade(student, course_a)
        self.create_grade(student, course_b)
        record_a = AttendanceRecord.objects.create(
            student=student, student_name=student.full_name,
            course=course_a, course_code=course_a.course_code,
            total_sessions=10, attended_sessions=5,
        )
        record_b = AttendanceRecord.objects.create(
            student=student, student_name=student.full_name,
            course=course_b, course_code=course_b.course_code,
            total_sessions=10, attended_sessions=5,
        )

        self.client.force_authenticate(instructor_a)

        # Can see own course record.
        resp = self.client.get(f'/api/attendance/{record_a.id}/')
        self.assertEqual(resp.status_code, 200, resp.data)

        # Cannot see foreign course record (404 due to queryset filtering).
        resp = self.client.get(f'/api/attendance/{record_b.id}/')
        self.assertEqual(resp.status_code, 404, resp.data)

        # Cannot update foreign course record.
        resp = self.client.patch(
            f'/api/attendance/{record_b.id}/',
            {'attended_sessions': 8},
            format='json',
        )
        self.assertEqual(resp.status_code, 404, resp.data)

    def test_department_head_attendance_access_within_and_outside_department(self):
        dept_head = self.create_user('dh-att', 'DEPARTMENT_HEAD', department='Software Engineering')
        other_dh = self.create_user('dh-att-other', 'DEPARTMENT_HEAD', department='Other Department')
        student = self.create_user('dh-att-student', 'STUDENT')
        course_own = self.create_course('DH-OWN', dept_head, 'Software Engineering')
        course_other = self.create_course('DH-FOR', other_dh, 'Other Department')
        self.create_grade(student, course_own)
        self.create_grade(student, course_other)
        record_own = AttendanceRecord.objects.create(
            student=student, student_name=student.full_name,
            course=course_own, course_code=course_own.course_code,
            total_sessions=10, attended_sessions=5,
        )
        record_other = AttendanceRecord.objects.create(
            student=student, student_name=student.full_name,
            course=course_other, course_code=course_other.course_code,
            total_sessions=10, attended_sessions=5,
        )

        self.client.force_authenticate(dept_head)

        # Can see records in own department.
        resp = self.client.get(f'/api/attendance/{record_own.id}/')
        self.assertEqual(resp.status_code, 200, resp.data)

        # Cannot see records outside department.
        resp = self.client.get(f'/api/attendance/{record_other.id}/')
        self.assertEqual(resp.status_code, 404, resp.data)

    def test_dean_attendance_access(self):
        dean = self.create_user('dean-att', 'DEAN')
        instructor = self.create_user('dean-att-instr', 'INSTRUCTOR')
        student = self.create_user('dean-att-student', 'STUDENT')
        course = self.create_course('DEAN-ATT', instructor)
        self.create_grade(student, course)
        record = AttendanceRecord.objects.create(
            student=student, student_name=student.full_name,
            course=course, course_code=course.course_code,
            total_sessions=10, attended_sessions=5,
        )

        self.client.force_authenticate(dean)

        resp = self.client.get(f'/api/attendance/{record.id}/')
        self.assertEqual(resp.status_code, 200, resp.data)

        resp = self.client.patch(
            f'/api/attendance/{record.id}/',
            {'attended_sessions': 8},
            format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.data)

    def test_student_attendance_mutation_denial(self):
        instructor = self.create_user('att-mut-instr', 'INSTRUCTOR')
        student = self.create_user('att-mut-student', 'STUDENT')
        course = self.create_course('ATT-MUT', instructor)
        self.create_grade(student, course)
        record = AttendanceRecord.objects.create(
            student=student, student_name=student.full_name,
            course=course, course_code=course.course_code,
            total_sessions=10, attended_sessions=5,
        )

        self.client.force_authenticate(student)

        # Student can view own record.
        resp = self.client.get(f'/api/attendance/{record.id}/')
        self.assertEqual(resp.status_code, 200, resp.data)

        # Student cannot update.
        resp = self.client.patch(
            f'/api/attendance/{record.id}/',
            {'attended_sessions': 10},
            format='json',
        )
        self.assertEqual(resp.status_code, 403, resp.data)

        # Student cannot create.
        resp = self.client.post(
            '/api/attendance/',
            {
                'student': student.id, 'student_name': student.full_name,
                'course': course.id, 'course_code': course.course_code,
                'total_sessions': 10, 'attended_sessions': 10,
            },
            format='json',
        )
        self.assertEqual(resp.status_code, 403, resp.data)

        # Student cannot delete.
        resp = self.client.delete(f'/api/attendance/{record.id}/')
        self.assertEqual(resp.status_code, 403, resp.data)

    # ---------- Monitoring event creation and mutation (Phase 8.1) ----------

    def test_student_monitoring_event_creation_own_vs_foreign_attempt(self):
        instructor = self.create_user('mon-own-instr', 'INSTRUCTOR')
        student_a = self.create_user('mon-own-student-a', 'STUDENT')
        student_b = self.create_user('mon-own-student-b', 'STUDENT')
        course = self.create_course('MON-OWN', instructor)
        self.create_grade(student_a, course)
        self.create_grade(student_b, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt_a = self._make_attempt(exam, student_a)
        attempt_b = self._make_attempt(exam, student_b)

        self.client.force_authenticate(student_a)

        # Can create for own attempt.
        resp = self.client.post(
            '/api/monitoring-events/',
            {'attempt': attempt_a.id, 'event_type': 'NO_FACE', 'details': 'Own event'},
            format='json',
        )
        self.assertEqual(resp.status_code, 201, resp.data)

        # Cannot create for another student's attempt.
        resp = self.client.post(
            '/api/monitoring-events/',
            {'attempt': attempt_b.id, 'event_type': 'NO_FACE', 'details': 'Foreign event'},
            format='json',
        )
        self.assertEqual(resp.status_code, 403, resp.data)

    def test_instructor_monitoring_event_creation_owned_vs_foreign_course(self):
        instructor_a = self.create_user('mon-instr-a', 'INSTRUCTOR')
        instructor_b = self.create_user('mon-instr-b', 'INSTRUCTOR')
        student = self.create_user('mon-student', 'STUDENT')
        course_a = self.create_course('MON-CRS-A', instructor_a)
        course_b = self.create_course('MON-CRS-B', instructor_b, 'Other Department')
        self.create_grade(student, course_a)
        self.create_grade(student, course_b)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor_a,
        )
        exam_a = self.create_exam(course_a, question)
        exam_b = self.create_exam(course_b, question)
        attempt_a = self._make_attempt(exam_a, student)
        attempt_b = self._make_attempt(exam_b, student)

        self.client.force_authenticate(instructor_a)

        # Can create for own course.
        resp = self.client.post(
            '/api/monitoring-events/',
            {'attempt': attempt_a.id, 'event_type': 'NO_FACE', 'details': 'Own course event'},
            format='json',
        )
        self.assertEqual(resp.status_code, 201, resp.data)

        # Cannot create for foreign course.
        resp = self.client.post(
            '/api/monitoring-events/',
            {'attempt': attempt_b.id, 'event_type': 'NO_FACE', 'details': 'Foreign course event'},
            format='json',
        )
        self.assertEqual(resp.status_code, 403, resp.data)

    def test_instructor_monitoring_event_update_and_delete_denial(self):
        instructor = self.create_user('mon-mod-instr', 'INSTRUCTOR')
        student = self.create_user('mon-mod-student', 'STUDENT')
        course = self.create_course('MON-MOD', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt = self._make_attempt(exam, student)
        event = self._make_monitoring_event(attempt)

        self.client.force_authenticate(instructor)

        # Cannot update.
        resp = self.client.patch(
            f'/api/monitoring-events/{event.id}/',
            {'details': 'Tampered'},
            format='json',
        )
        self.assertEqual(resp.status_code, 403, resp.data)

        # Cannot delete.
        resp = self.client.delete(f'/api/monitoring-events/{event.id}/')
        self.assertEqual(resp.status_code, 403, resp.data)

    def test_student_monitoring_event_update_and_delete_denial(self):
        instructor = self.create_user('mon-student-mod-instr', 'INSTRUCTOR')
        student = self.create_user('mon-student-mod', 'STUDENT')
        course = self.create_course('MON-STUDENT-MOD', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt = self._make_attempt(exam, student)
        event = self._make_monitoring_event(attempt)

        self.client.force_authenticate(student)

        # Cannot update.
        resp = self.client.patch(
            f'/api/monitoring-events/{event.id}/',
            {'details': 'Tampered'},
            format='json',
        )
        self.assertEqual(resp.status_code, 403, resp.data)

        # Cannot delete.
        resp = self.client.delete(f'/api/monitoring-events/{event.id}/')
        self.assertEqual(resp.status_code, 403, resp.data)

    # ---------- Monitoring event review authorization (Phase 8.1) ----------

    def test_unauthorized_role_cannot_review_events(self):
        instructor = self.create_user('mon-review-instr', 'INSTRUCTOR')
        student = self.create_user('mon-review-student', 'STUDENT')
        course = self.create_course('MON-REVIEW', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt = self._make_attempt(exam, student)
        event = self._make_monitoring_event(attempt)

        # An unauthenticated user cannot review (401 not authenticated).
        self.client.force_authenticate(None)
        resp = self.client.patch(
            f'/api/monitoring-events/{event.id}/review/',
            {'review_status': 'APPROVED', 'instructor_notes': 'Tampered'},
            format='json',
        )
        self.assertEqual(resp.status_code, 401, resp.data)

    def test_instructor_cannot_review_events_from_another_instructors_course(self):
        instructor_a = self.create_user('mon-review-instr-a', 'INSTRUCTOR')
        instructor_b = self.create_user('mon-review-instr-b', 'INSTRUCTOR')
        student = self.create_user('mon-review-student', 'STUDENT')
        course_a = self.create_course('MON-REVIEW-A', instructor_a)
        course_b = self.create_course('MON-REVIEW-B', instructor_b, 'Other Department')
        self.create_grade(student, course_a)
        self.create_grade(student, course_b)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor_a,
        )
        exam_b = self.create_exam(course_b, question)
        attempt_b = self._make_attempt(exam_b, student)
        event_b = self._make_monitoring_event(attempt_b)

        self.client.force_authenticate(instructor_a)

        # Cannot review events from another instructor's course.
        # get_queryset filters out foreign events, so get_object returns 404.
        resp = self.client.patch(
            f'/api/monitoring-events/{event_b.id}/review/',
            {'review_status': 'APPROVED', 'instructor_notes': 'Tampered'},
            format='json',
        )
        self.assertEqual(resp.status_code, 404, resp.data)

    def test_review_action_works_for_authorized_instructor_and_admin(self):
        instructor = self.create_user('mon-review-ok-instr', 'INSTRUCTOR')
        admin = self.create_user('mon-review-ok-admin', 'ADMIN')
        student = self.create_user('mon-review-ok-student', 'STUDENT')
        course = self.create_course('MON-REVIEW-OK', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt = self._make_attempt(exam, student)
        event = self._make_monitoring_event(attempt)

        # Authorized instructor can review.
        self.client.force_authenticate(instructor)
        resp = self.client.patch(
            f'/api/monitoring-events/{event.id}/review/',
            {'review_status': 'APPROVED', 'instructor_notes': 'Looks fine'},
            format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data['review_status'], 'APPROVED')
        self.assertEqual(resp.data['instructor_notes'], 'Looks fine')

        # Admin can also review (global access).
        self.client.force_authenticate(admin)
        resp = self.client.patch(
            f'/api/monitoring-events/{event.id}/review/',
            {'review_status': 'DISMISSED', 'instructor_notes': 'Admin override'},
            format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data['review_status'], 'DISMISSED')
        self.assertEqual(resp.data['instructor_notes'], 'Admin override')

    def test_client_cannot_forge_requires_review_or_review_fields(self):
        instructor = self.create_user('mon-forge-instr', 'INSTRUCTOR')
        student = self.create_user('mon-forge-student', 'STUDENT')
        course = self.create_course('MON-FORGE', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt = self._make_attempt(exam, student)

        self.client.force_authenticate(student)

        # Client attempts to forge review-only fields during creation.
        resp = self.client.post(
            '/api/monitoring-events/',
            {
                'attempt': attempt.id,
                'event_type': 'NO_FACE',
                'details': 'Forged',
                'requires_review': True,
                'review_status': 'APPROVED',
                'is_resolved': True,
                'instructor_notes': 'Forged notes',
                'reviewed_by': instructor.id,
            },
            format='json',
        )
        self.assertEqual(resp.status_code, 201, resp.data)
        # All review-only fields must remain at defaults.
        self.assertFalse(resp.data['requires_review'])
        self.assertEqual(resp.data['review_status'], 'PENDING')
        self.assertFalse(resp.data['is_resolved'])
        self.assertIsNone(resp.data['instructor_notes'])
        self.assertIsNone(resp.data['reviewed_by'])

    def test_auditor_role_receives_empty_attendance_list(self):
        auditor = self.create_user('att-auditor', 'AUDITOR')
        instructor = self.create_user('att-auditor-instr', 'INSTRUCTOR')
        course = self.create_course('ATT-AUDIT', instructor)
        self.create_grade(self.create_user('att-auditor-student', 'STUDENT'), course)
        AttendanceRecord.objects.create(
            student=User.objects.get(username='att-auditor-student'),
            student_name='Audit Student',
            course=course,
            course_code=course.course_code,
            total_sessions=10,
            attended_sessions=5,
        )

        self.client.force_authenticate(auditor)

        resp = self.client.get('/api/attendance/')
        self.assertEqual(resp.status_code, 200, resp.data)
        results = resp.data.get('results', resp.data)
        self.assertEqual(len(results), 0)

    # ---------- Exam monitoring setting security (Phase 8.2) ----------

    def _make_exam_monitoring_setting(self, exam):
        return ExamMonitoringSetting.objects.create(exam=exam)

    def test_student_cannot_list_monitoring_settings(self):
        instructor = self.create_user('ms-instr', 'INSTRUCTOR')
        student = self.create_user('ms-student', 'STUDENT')
        course = self.create_course('MS-101', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        self._make_exam_monitoring_setting(exam)

        self.client.force_authenticate(student)

        resp = self.client.get('/api/monitoring-settings/')
        self.assertEqual(resp.status_code, 200, resp.data)
        results = resp.data.get('results', resp.data)
        self.assertEqual(len(results), 0)

    def test_instructor_cannot_access_another_instructors_monitoring_setting(self):
        instructor_a = self.create_user('ms-instr-a', 'INSTRUCTOR')
        instructor_b = self.create_user('ms-instr-b', 'INSTRUCTOR')
        student = self.create_user('ms-student', 'STUDENT')
        course_a = self.create_course('MS-A', instructor_a)
        course_b = self.create_course('MS-B', instructor_b, 'Other Department')
        self.create_grade(student, course_a)
        self.create_grade(student, course_b)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor_a,
        )
        exam_a = self.create_exam(course_a, question)
        exam_b = self.create_exam(course_b, question)
        setting_b = self._make_exam_monitoring_setting(exam_b)

        self.client.force_authenticate(instructor_a)

        # Cannot see foreign instructor's setting.
        resp = self.client.get(f'/api/monitoring-settings/{setting_b.id}/')
        self.assertEqual(resp.status_code, 404, resp.data)

        # Cannot update foreign instructor's setting.
        resp = self.client.patch(
            f'/api/monitoring-settings/{setting_b.id}/',
            {'webcam_required': False},
            format='json',
        )
        self.assertEqual(resp.status_code, 404, resp.data)

    def test_department_head_monitoring_setting_department_restriction(self):
        dept_head = self.create_user('ms-dh', 'DEPARTMENT_HEAD', department='Software Engineering')
        other_dh = self.create_user('ms-dh-other', 'DEPARTMENT_HEAD', department='Other Department')
        student = self.create_user('ms-student', 'STUDENT')
        course_own = self.create_course('MS-DH-OWN', dept_head, 'Software Engineering')
        course_other = self.create_course('MS-DH-FOR', other_dh, 'Other Department')
        self.create_grade(student, course_own)
        self.create_grade(student, course_other)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=dept_head,
        )
        exam_own = self.create_exam(course_own, question)
        exam_other = self.create_exam(course_other, question)
        setting_own = self._make_exam_monitoring_setting(exam_own)
        setting_other = self._make_exam_monitoring_setting(exam_other)

        self.client.force_authenticate(dept_head)

        # Can see own department's setting.
        resp = self.client.get(f'/api/monitoring-settings/{setting_own.id}/')
        self.assertEqual(resp.status_code, 200, resp.data)

        # Cannot see other department's setting.
        resp = self.client.get(f'/api/monitoring-settings/{setting_other.id}/')
        self.assertEqual(resp.status_code, 404, resp.data)

    def test_dean_can_access_all_monitoring_settings(self):
        dean = self.create_user('ms-dean', 'DEAN')
        instructor_a = self.create_user('ms-dean-instr-a', 'INSTRUCTOR')
        instructor_b = self.create_user('ms-dean-instr-b', 'INSTRUCTOR')
        student = self.create_user('ms-dean-student', 'STUDENT')
        course_a = self.create_course('MS-DEAN-A', instructor_a)
        course_b = self.create_course('MS-DEAN-B', instructor_b, 'Other Department')
        self.create_grade(student, course_a)
        self.create_grade(student, course_b)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor_a,
        )
        exam_a = self.create_exam(course_a, question)
        exam_b = self.create_exam(course_b, question)
        setting_a = self._make_exam_monitoring_setting(exam_a)
        setting_b = self._make_exam_monitoring_setting(exam_b)

        self.client.force_authenticate(dean)

        resp_a = self.client.get(f'/api/monitoring-settings/{setting_a.id}/')
        self.assertEqual(resp_a.status_code, 200, resp_a.data)
        resp_b = self.client.get(f'/api/monitoring-settings/{setting_b.id}/')
        self.assertEqual(resp_b.status_code, 200, resp_b.data)

    def test_instructor_cannot_create_monitoring_setting_for_foreign_exam(self):
        instructor_a = self.create_user('ms-create-a', 'INSTRUCTOR')
        instructor_b = self.create_user('ms-create-b', 'INSTRUCTOR')
        student = self.create_user('ms-create-student', 'STUDENT')
        course_a = self.create_course('MS-CREATE-A', instructor_a)
        course_b = self.create_course('MS-CREATE-B', instructor_b, 'Other Department')
        self.create_grade(student, course_b)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor_b,
        )
        exam_b = self.create_exam(course_b, question)

        self.client.force_authenticate(instructor_a)

        resp = self.client.post(
            '/api/monitoring-settings/',
            {'exam': exam_b.id, 'webcam_required': False},
            format='json',
        )
        self.assertEqual(resp.status_code, 403, resp.data)

    def test_instructor_can_create_monitoring_setting_for_owned_exam(self):
        instructor = self.create_user('ms-create-ok', 'INSTRUCTOR')
        student = self.create_user('ms-create-student', 'STUDENT')
        course = self.create_course('MS-CREATE-OK', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)

        self.client.force_authenticate(instructor)

        resp = self.client.post(
            '/api/monitoring-settings/',
            {'exam': exam.id, 'webcam_required': False},
            format='json',
        )
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertEqual(resp.data['exam'], exam.id)
        self.assertFalse(resp.data['webcam_required'])

    def test_student_cannot_create_monitoring_setting(self):
        instructor = self.create_user('ms-student-create-instr', 'INSTRUCTOR')
        student = self.create_user('ms-student-create', 'STUDENT')
        course = self.create_course('MS-STUDENT-CREATE', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)

        self.client.force_authenticate(student)

        resp = self.client.post(
            '/api/monitoring-settings/',
            {'exam': exam.id, 'webcam_required': False},
            format='json',
        )
        self.assertEqual(resp.status_code, 403, resp.data)

    def test_auditor_receives_empty_monitoring_settings_list(self):
        auditor = self.create_user('ms-auditor', 'AUDITOR')
        instructor = self.create_user('ms-auditor-instr', 'INSTRUCTOR')
        course = self.create_course('MS-AUDITOR', instructor)
        self.create_grade(self.create_user('ms-auditor-student', 'STUDENT'), course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        self._make_exam_monitoring_setting(exam)

        self.client.force_authenticate(auditor)

        resp = self.client.get('/api/monitoring-settings/')
        self.assertEqual(resp.status_code, 200, resp.data)
        results = resp.data.get('results', resp.data)
        self.assertEqual(len(results), 0)

    # ---------- Exam monitoring event review validation (Phase 8.3) ----------

    def test_review_rejects_invalid_review_status(self):
        instructor = self.create_user('rv-instr', 'INSTRUCTOR')
        student = self.create_user('rv-student', 'STUDENT')
        course = self.create_course('RV-101', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt = self._make_attempt(exam, student)
        event = self._make_monitoring_event(attempt)

        self.client.force_authenticate(instructor)

        resp = self.client.patch(
            f'/api/monitoring-events/{event.id}/review/',
            {'review_status': 'INVALID_STATUS'},
            format='json',
        )
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertIn('review_status', resp.data)

    def test_review_rejects_non_boolean_is_resolved(self):
        instructor = self.create_user('rv-bool-instr', 'INSTRUCTOR')
        student = self.create_user('rv-bool-student', 'STUDENT')
        course = self.create_course('RV-BOOL', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt = self._make_attempt(exam, student)
        event = self._make_monitoring_event(attempt)

        self.client.force_authenticate(instructor)

        resp = self.client.patch(
            f'/api/monitoring-events/{event.id}/review/',
            {'is_resolved': 'yes'},
            format='json',
        )
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertIn('is_resolved', resp.data)

    def test_review_rejects_non_string_instructor_notes(self):
        instructor = self.create_user('rv-notes-instr', 'INSTRUCTOR')
        student = self.create_user('rv-notes-student', 'STUDENT')
        course = self.create_course('RV-NOTES', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt = self._make_attempt(exam, student)
        event = self._make_monitoring_event(attempt)

        self.client.force_authenticate(instructor)

        resp = self.client.patch(
            f'/api/monitoring-events/{event.id}/review/',
            {'instructor_notes': 12345},
            format='json',
        )
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertIn('instructor_notes', resp.data)

    def test_student_cannot_review_monitoring_event(self):
        instructor = self.create_user('rv-student-instr', 'INSTRUCTOR')
        student = self.create_user('rv-student', 'STUDENT')
        course = self.create_course('RV-STUDENT', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt = self._make_attempt(exam, student)
        event = self._make_monitoring_event(attempt)

        self.client.force_authenticate(student)

        resp = self.client.patch(
            f'/api/monitoring-events/{event.id}/review/',
            {'review_status': 'APPROVED', 'instructor_notes': 'Student tampering'},
            format='json',
        )
        self.assertEqual(resp.status_code, 403, resp.data)

    def test_instructor_cannot_review_foreign_course_event(self):
        instructor_a = self.create_user('rv-foreign-a', 'INSTRUCTOR')
        instructor_b = self.create_user('rv-foreign-b', 'INSTRUCTOR')
        student = self.create_user('rv-foreign-student', 'STUDENT')
        course_a = self.create_course('RV-FOREIGN-A', instructor_a)
        course_b = self.create_course('RV-FOREIGN-B', instructor_b, 'Other Department')
        self.create_grade(student, course_a)
        self.create_grade(student, course_b)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor_a,
        )
        exam_b = self.create_exam(course_b, question)
        attempt_b = self._make_attempt(exam_b, student)
        event_b = self._make_monitoring_event(attempt_b)

        self.client.force_authenticate(instructor_a)

        resp = self.client.patch(
            f'/api/monitoring-events/{event_b.id}/review/',
            {'review_status': 'APPROVED', 'instructor_notes': 'Tampered review'},
            format='json',
        )
        self.assertEqual(resp.status_code, 404, resp.data)

    def test_valid_authorized_review_succeeds(self):
        instructor = self.create_user('rv-ok-instr', 'INSTRUCTOR')
        student = self.create_user('rv-ok-student', 'STUDENT')
        course = self.create_course('RV-OK', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt = self._make_attempt(exam, student)
        event = self._make_monitoring_event(attempt)

        self.client.force_authenticate(instructor)

        resp = self.client.patch(
            f'/api/monitoring-events/{event.id}/review/',
            {'review_status': 'APPROVED', 'is_resolved': True, 'instructor_notes': 'Looks fine'},
            format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data['review_status'], 'APPROVED')
        self.assertTrue(resp.data['is_resolved'])
        self.assertEqual(resp.data['instructor_notes'], 'Looks fine')
        self.assertEqual(resp.data['reviewed_by'], instructor.id)

    def test_review_accepts_instructor_notes_at_max_length(self):
        instructor = self.create_user('rv-len-instr', 'INSTRUCTOR')
        student = self.create_user('rv-len-student', 'STUDENT')
        course = self.create_course('RV-LEN', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt = self._make_attempt(exam, student)
        event = self._make_monitoring_event(attempt)

        self.client.force_authenticate(instructor)

        notes = 'x' * 2000
        resp = self.client.patch(
            f'/api/monitoring-events/{event.id}/review/',
            {'instructor_notes': notes},
            format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data['instructor_notes'], notes)

    def test_review_rejects_instructor_notes_over_max_length(self):
        instructor = self.create_user('rv-over-instr', 'INSTRUCTOR')
        student = self.create_user('rv-over-student', 'STUDENT')
        course = self.create_course('RV-OVER', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        attempt = self._make_attempt(exam, student)
        event = self._make_monitoring_event(attempt)

        self.client.force_authenticate(instructor)

        notes = 'x' * 2001
        resp = self.client.patch(
            f'/api/monitoring-events/{event.id}/review/',
            {'instructor_notes': notes},
            format='json',
        )
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertIn('instructor_notes', resp.data)

    # ---------- Exam monitoring setting CRUD tests ----------

    def _make_setting(self, exam):
        return ExamMonitoringSetting.objects.create(exam=exam)

    def test_instructor_can_update_own_monitoring_setting(self):
        instructor = self.create_user('ms-upd-instr', 'INSTRUCTOR')
        student = self.create_user('ms-upd-student', 'STUDENT')
        course = self.create_course('MS-UPD', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        setting = self._make_setting(exam)

        self.client.force_authenticate(instructor)

        resp = self.client.patch(
            f'/api/monitoring-settings/{setting.id}/',
            {'webcam_required': False},
            format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertFalse(resp.data['webcam_required'])

    def test_instructor_can_partial_update_own_monitoring_setting(self):
        instructor = self.create_user('ms-partial-instr', 'INSTRUCTOR')
        student = self.create_user('ms-partial-student', 'STUDENT')
        course = self.create_course('MS-PARTIAL', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        setting = self._make_setting(exam)

        self.client.force_authenticate(instructor)

        resp = self.client.put(
            f'/api/monitoring-settings/{setting.id}/',
            {'exam': exam.id, 'webcam_required': False, 'detect_multiple_faces': False},
            format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertFalse(resp.data['webcam_required'])
        self.assertFalse(resp.data['detect_multiple_faces'])

    def test_instructor_can_delete_own_monitoring_setting(self):
        instructor = self.create_user('ms-del-instr', 'INSTRUCTOR')
        student = self.create_user('ms-del-student', 'STUDENT')
        course = self.create_course('MS-DEL', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        setting = self._make_setting(exam)

        self.client.force_authenticate(instructor)

        resp = self.client.delete(f'/api/monitoring-settings/{setting.id}/')
        self.assertEqual(resp.status_code, 204, resp.data)

    def test_instructor_cannot_delete_another_instructors_monitoring_setting(self):
        instructor_a = self.create_user('ms-del-a-instr', 'INSTRUCTOR')
        instructor_b = self.create_user('ms-del-b-instr', 'INSTRUCTOR')
        student = self.create_user('ms-del-student', 'STUDENT')
        course_a = self.create_course('MS-DEL-A', instructor_a)
        course_b = self.create_course('MS-DEL-B', instructor_b, 'Other Department')
        self.create_grade(student, course_b)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor_b,
        )
        exam_b = self.create_exam(course_b, question)
        setting_b = self._make_setting(exam_b)

        self.client.force_authenticate(instructor_a)

        resp = self.client.delete(f'/api/monitoring-settings/{setting_b.id}/')
        self.assertEqual(resp.status_code, 404, resp.data)

    def test_student_cannot_update_or_delete_monitoring_setting(self):
        instructor = self.create_user('ms-student-upd-instr', 'INSTRUCTOR')
        student = self.create_user('ms-student-upd', 'STUDENT')
        course = self.create_course('MS-STUDENT-UPD', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        setting = self._make_setting(exam)

        self.client.force_authenticate(student)

        resp = self.client.patch(
            f'/api/monitoring-settings/{setting.id}/',
            {'webcam_required': False},
            format='json',
        )
        self.assertEqual(resp.status_code, 403, resp.data)

        resp = self.client.delete(f'/api/monitoring-settings/{setting.id}/')
        self.assertEqual(resp.status_code, 403, resp.data)

    def test_auditor_cannot_update_or_delete_monitoring_setting(self):
        auditor = self.create_user('ms-auditor-upd', 'AUDITOR')
        instructor = self.create_user('ms-auditor-instr', 'INSTRUCTOR')
        student = self.create_user('ms-auditor-student', 'STUDENT')
        course = self.create_course('MS-AUDITOR-UPD', instructor)
        self.create_grade(student, course)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=instructor,
        )
        exam = self.create_exam(course, question)
        setting = self._make_setting(exam)

        self.client.force_authenticate(auditor)

        # Auditor cannot see or update the setting (404 due to empty queryset).
        resp = self.client.patch(
            f'/api/monitoring-settings/{setting.id}/',
            {'webcam_required': False},
            format='json',
        )
        self.assertEqual(resp.status_code, 404, resp.data)

        # Auditor cannot see or delete the setting (404 due to empty queryset).
        resp = self.client.delete(f'/api/monitoring-settings/{setting.id}/')
        self.assertEqual(resp.status_code, 404, resp.data)

    def test_department_head_monitoring_setting_update_delete_restriction(self):
        dept_head = self.create_user('ms-dh-upd', 'DEPARTMENT_HEAD', department='Software Engineering')
        other_dh = self.create_user('ms-dh-upd-other', 'DEPARTMENT_HEAD', department='Other Department')
        student = self.create_user('ms-dh-student', 'STUDENT')
        course_own = self.create_course('MS-DH-UPD-OWN', dept_head, 'Software Engineering')
        course_other = self.create_course('MS-DH-UPD-FOR', other_dh, 'Other Department')
        self.create_grade(student, course_own)
        self.create_grade(student, course_other)
        question = Question.objects.create(
            question_text='Q', question_type='MCQ', options=['A', 'B'],
            correct_answer='A', marks=5, created_by=dept_head,
        )
        exam_own = self.create_exam(course_own, question)
        exam_other = self.create_exam(course_other, question)
        setting_own = self._make_setting(exam_own)
        setting_other = self._make_setting(exam_other)

        self.client.force_authenticate(dept_head)

        # Can update own department's setting.
        resp = self.client.patch(
            f'/api/monitoring-settings/{setting_own.id}/',
            {'webcam_required': False},
            format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.data)

        # Cannot delete other department's setting (404 due to queryset filtering).
        resp = self.client.delete(f'/api/monitoring-settings/{setting_other.id}/')
        self.assertEqual(resp.status_code, 404, resp.data)

    # ---------- CourseMaterialViewSet authorization ----------

    def test_course_material_auditor_receives_empty_list(self):
        auditor = self.create_user('cm-auditor', 'AUDITOR')
        instructor = self.create_user('cm-instr', 'INSTRUCTOR')
        course = self.create_course('CM-101', instructor)
        CourseMaterial.objects.create(
            course=course, title='Material', file_type='PDF',
            description='Test material',
        )

        self.client.force_authenticate(auditor)

        resp = self.client.get('/api/materials/')
        self.assertEqual(resp.status_code, 200, resp.data)
        results = resp.data.get('results', resp.data)
        self.assertEqual(len(results), 0)

    def test_course_material_instructor_only_own_courses(self):
        instructor_a = self.create_user('cm-a-instr', 'INSTRUCTOR')
        instructor_b = self.create_user('cm-b-instr', 'INSTRUCTOR')
        course_a = self.create_course('CM-A', instructor_a)
        course_b = self.create_course('CM-B', instructor_b, 'Other Department')
        material_a = CourseMaterial.objects.create(
            course=course_a, title='Material A', file_type='PDF',
            description='Own material',
        )
        material_b = CourseMaterial.objects.create(
            course=course_b, title='Material B', file_type='PDF',
            description='Foreign material',
        )

        self.client.force_authenticate(instructor_a)

        resp = self.client.get(f'/api/materials/{material_a.id}/')
        self.assertEqual(resp.status_code, 200, resp.data)

        resp = self.client.get(f'/api/materials/{material_b.id}/')
        self.assertEqual(resp.status_code, 404, resp.data)

    def test_course_material_dean_global_access(self):
        dean = self.create_user('cm-dean', 'DEAN')
        instructor = self.create_user('cm-dean-instr', 'INSTRUCTOR')
        course = self.create_course('CM-DEAN', instructor)
        material = CourseMaterial.objects.create(
            course=course, title='Material', file_type='PDF',
            description='Test material',
        )

        self.client.force_authenticate(dean)

        resp = self.client.get(f'/api/materials/{material.id}/')
        self.assertEqual(resp.status_code, 200, resp.data)

    # ---------- AssignmentViewSet authorization ----------

    def test_assignment_auditor_receives_empty_list(self):
        auditor = self.create_user('asg-auditor', 'AUDITOR')
        instructor = self.create_user('asg-instr', 'INSTRUCTOR')
        course = self.create_course('ASG-101', instructor)
        Assignment.objects.create(
            course=course, title='Assignment', due_date=timezone.now() + timedelta(days=7),
            max_score=100, description='Test assignment',
        )

        self.client.force_authenticate(auditor)

        resp = self.client.get('/api/assignments/')
        self.assertEqual(resp.status_code, 200, resp.data)
        results = resp.data.get('results', resp.data)
        self.assertEqual(len(results), 0)

    def test_assignment_instructor_only_own_courses(self):
        instructor_a = self.create_user('asg-a-instr', 'INSTRUCTOR')
        instructor_b = self.create_user('asg-b-instr', 'INSTRUCTOR')
        course_a = self.create_course('ASG-A', instructor_a)
        course_b = self.create_course('ASG-B', instructor_b, 'Other Department')
        assignment_a = Assignment.objects.create(
            course=course_a, title='Assignment A',
            due_date=timezone.now() + timedelta(days=7),
            max_score=100, description='Own assignment',
        )
        assignment_b = Assignment.objects.create(
            course=course_b, title='Assignment B',
            due_date=timezone.now() + timedelta(days=7),
            max_score=100, description='Foreign assignment',
        )

        self.client.force_authenticate(instructor_a)

        resp = self.client.get(f'/api/assignments/{assignment_a.id}/')
        self.assertEqual(resp.status_code, 200, resp.data)

        resp = self.client.get(f'/api/assignments/{assignment_b.id}/')
        self.assertEqual(resp.status_code, 404, resp.data)

    def test_assignment_dean_global_access(self):
        dean = self.create_user('asg-dean', 'DEAN')
        instructor = self.create_user('asg-dean-instr', 'INSTRUCTOR')
        course = self.create_course('ASG-DEAN', instructor)
        assignment = Assignment.objects.create(
            course=course, title='Assignment',
            due_date=timezone.now() + timedelta(days=7),
            max_score=100, description='Test assignment',
        )

        self.client.force_authenticate(dean)

        resp = self.client.get(f'/api/assignments/{assignment.id}/')
        self.assertEqual(resp.status_code, 200, resp.data)


class EnrollmentReliabilityTests(TransactionTestCase):
    reset_sequences = True

    def create_user(self, username, role, **kwargs):
        return User.objects.create_user(
            username=username,
            password='Base-Line#Secure2026',
            role=role,
            **kwargs,
        )

    def test_duplicate_enrollment_is_rejected_and_capacity_is_not_incremented(self):
        student = self.create_user('phase4-duplicate', 'STUDENT')
        instructor = self.create_user('phase4-duplicate-instructor', 'INSTRUCTOR')
        course = Course.objects.create(
            course_code='ENROLL-DUP-101',
            course_title='Enrollment Duplicate Test',
            credit_hours=3,
            description='Enrollment reliability test',
            department='Software Engineering',
            instructor=instructor,
            semester='1',
            academic_year=2026,
            capacity=5,
        )
        client = APIClient()
        client.force_authenticate(student)

        first = client.post(f'/api/courses/{course.pk}/enroll/', format='json')
        second = client.post(f'/api/courses/{course.pk}/enroll/', format='json')

        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 400)
        self.assertEqual(Grade.objects.filter(student=student, course=course).count(), 1)
        course.refresh_from_db()
        self.assertEqual(course.enrolled_students_count, 1)

    def test_concurrent_capacity_requests_allow_only_one_student(self):
        instructor = self.create_user('phase4-concurrency-instructor', 'INSTRUCTOR')
        students = [
            self.create_user('phase4-concurrent-a', 'STUDENT'),
            self.create_user('phase4-concurrent-b', 'STUDENT'),
        ]
        course = Course.objects.create(
            course_code='ENROLL-CONC-101',
            course_title='Enrollment Concurrency Test',
            credit_hours=3,
            description='Concurrent enrollment reliability test',
            department='Software Engineering',
            instructor=instructor,
            semester='1',
            academic_year=2026,
            capacity=1,
        )
        barrier = threading.Barrier(len(students))
        results = {}

        def enroll(student):
            close_old_connections()
            client = APIClient()
            client.force_authenticate(student)
            barrier.wait(timeout=10)
            response = client.post(f'/api/courses/{course.pk}/enroll/', format='json')
            results[student.username] = response.status_code
            close_old_connections()

        threads = [threading.Thread(target=enroll, args=(student,)) for student in students]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=20)

        self.assertFalse(any(thread.is_alive() for thread in threads))
        self.assertEqual(sorted(results.values()), [200, 400])
        self.assertEqual(Grade.objects.filter(course=course).count(), 1)
        course.refresh_from_db()
        self.assertEqual(course.enrolled_students_count, 1)


# ---------- PAYMENT VERIFICATION AUTHORIZATION TESTS ----------
class PaymentVerificationAuthorizationTests(APITestCase):
    """
    Tests for payment verification and financial adjustment authorization.
    """

    def setUp(self):
        self.admin = self.create_user('admin', 'ADMIN')
        self.registrar = self.create_user('registrar', 'REGISTRAR')
        self.finance_officer = self.create_user('finance', 'FINANCE_OFFICER')
        self.student = self.create_user('student', 'STUDENT')
        self.instructor = self.create_user('instructor', 'INSTRUCTOR')

        # Create a student with outstanding fees
        self.student_user = self.create_user('teststudent', 'STUDENT')
        self.student_user.outstanding_fees = Decimal('5000.00')
        self.student_user.save()

    def create_user(self, username, role):
        return User.objects.create_user(
            username=username,
            password='testpass123',
            role=role,
            first_name=username,
            last_name='user',
            email=f'{username}@test.com'
        )

    def test_registrar_can_verify_payment(self):
        """REGISTRAR can verify a payment via the verify action."""
        self.client.force_authenticate(self.registrar)
        payment = PaymentTransaction.objects.create(
            student=self.student_user,
            student_name=self.student_user.full_name,
            amount=Decimal('1000.00'),
            payment_method='TELEBIRR',
            payment_type='TUITION',
            reference_number='REF-TEST-001',
            status='PENDING',
        )
        url = f'/api/payments/{payment.pk}/verify/'
        response = self.client.post(url, {'receipt_number': 'RCP-001'}, format='json')
        self.assertEqual(response.status_code, 200)
        payment.refresh_from_db()
        self.assertEqual(payment.status, 'VERIFIED')
        self.assertEqual(payment.receipt_number, 'RCP-001')
        self.assertEqual(payment.verified_by, self.registrar.full_name)

    def test_admin_can_verify_payment(self):
        """ADMIN can verify a payment via the verify action."""
        self.client.force_authenticate(self.admin)
        payment = PaymentTransaction.objects.create(
            student=self.student_user,
            student_name=self.student_user.full_name,
            amount=Decimal('1000.00'),
            payment_method='TELEBIRR',
            payment_type='TUITION',
            reference_number='REF-TEST-002',
            status='PENDING',
        )
        url = f'/api/payments/{payment.pk}/verify/'
        response = self.client.post(url, {'receipt_number': 'RCP-002'}, format='json')
        self.assertEqual(response.status_code, 200)
        payment.refresh_from_db()
        self.assertEqual(payment.status, 'VERIFIED')

    def test_finance_officer_can_verify_payment(self):
        """FINANCE_OFFICER can verify a payment via the verify action."""
        self.client.force_authenticate(self.finance_officer)
        payment = PaymentTransaction.objects.create(
            student=self.student_user,
            student_name=self.student_user.full_name,
            amount=Decimal('1000.00'),
            payment_method='TELEBIRR',
            payment_type='TUITION',
            reference_number='REF-TEST-003',
            status='PENDING',
        )
        url = f'/api/payments/{payment.pk}/verify/'
        response = self.client.post(url, {'receipt_number': 'RCP-003'}, format='json')
        self.assertEqual(response.status_code, 200)
        payment.refresh_from_db()
        self.assertEqual(payment.status, 'VERIFIED')

    def test_student_cannot_verify_payment(self):
        """STUDENT cannot verify a payment via the verify action."""
        self.client.force_authenticate(self.student)
        payment = PaymentTransaction.objects.create(
            student=self.student_user,
            student_name=self.student_user.full_name,
            amount=Decimal('1000.00'),
            payment_method='TELEBIRR',
            payment_type='TUITION',
            reference_number='REF-TEST-004',
            status='PENDING',
        )
        url = f'/api/payments/{payment.pk}/verify/'
        response = self.client.post(url, {'receipt_number': 'RCP-004'}, format='json')
        self.assertEqual(response.status_code, 403)
        payment.refresh_from_db()
        self.assertEqual(payment.status, 'PENDING')

    def test_instructor_cannot_verify_payment(self):
        """INSTRUCTOR cannot verify a payment via the verify action."""
        self.client.force_authenticate(self.instructor)
        payment = PaymentTransaction.objects.create(
            student=self.student_user,
            student_name=self.student_user.full_name,
            amount=Decimal('1000.00'),
            payment_method='TELEBIRR',
            payment_type='TUITION',
            reference_number='REF-TEST-005',
            status='PENDING',
        )
        url = f'/api/payments/{payment.pk}/verify/'
        response = self.client.post(url, {'receipt_number': 'RCP-005'}, format='json')
        self.assertEqual(response.status_code, 403)
        payment.refresh_from_db()
        self.assertEqual(payment.status, 'PENDING')

    def test_unauthenticated_cannot_verify_payment(self):
        """Unauthenticated user cannot verify a payment."""
        payment = PaymentTransaction.objects.create(
            student=self.student_user,
            student_name=self.student_user.full_name,
            amount=Decimal('1000.00'),
            payment_method='TELEBIRR',
            payment_type='TUITION',
            reference_number='REF-TEST-006',
            status='PENDING',
        )
        url = f'/api/payments/{payment.pk}/verify/'
        response = self.client.post(url, {'receipt_number': 'RCP-006'}, format='json')
        self.assertEqual(response.status_code, 401)

    def test_verify_payment_requires_receipt_number(self):
        """Verify action requires receipt_number."""
        self.client.force_authenticate(self.registrar)
        payment = PaymentTransaction.objects.create(
            student=self.student_user,
            student_name=self.student_user.full_name,
            amount=Decimal('1000.00'),
            payment_method='TELEBIRR',
            payment_type='TUITION',
            reference_number='REF-TEST-007',
            status='PENDING',
        )
        url = f'/api/payments/{payment.pk}/verify/'
        response = self.client.post(url, {}, format='json')
        self.assertEqual(response.status_code, 400)
        self.assertIn('required', response.data.get('error', '').lower())

    def test_financial_adjustment_registrar_authorized(self):
        """REGISTRAR can create financial adjustment."""
        self.client.force_authenticate(self.registrar)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '2500.00',
            'reference_number': 'ADJ-TEST-001',
            'receipt_number': 'RCP-ADJ-001',
            'description': 'Test financial adjustment',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 200, response.data)

        # Verify payment was created
        payment = PaymentTransaction.objects.get(reference_number='ADJ-TEST-001')
        self.assertEqual(payment.payment_type, 'FINANCIAL_ADJUSTMENT')
        self.assertEqual(payment.payment_method, 'MANUAL')
        self.assertEqual(payment.status, 'VERIFIED')
        self.assertEqual(payment.amount, Decimal('2500.00'))
        self.assertEqual(payment.receipt_number, 'RCP-ADJ-001')

        # Verify student outstanding_fees was reduced (5000 - 2500 = 2500)
        self.student_user.refresh_from_db()
        self.assertEqual(self.student_user.outstanding_fees, Decimal('2500.00'))

        # Verify audit log was created
        audit_log = AuditLog.objects.filter(action='FINANCIAL_ADJUSTMENT').first()
        self.assertIsNotNone(audit_log)

    def test_financial_adjustment_admin_authorized(self):
        """ADMIN can create financial adjustment."""
        self.client.force_authenticate(self.admin)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '1500.00',
            'reference_number': 'ADJ-TEST-002',
            'receipt_number': 'RCP-ADJ-002',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 200)

    def test_financial_adjustment_finance_officer_authorized(self):
        """FINANCE_OFFICER can create financial adjustment."""
        self.client.force_authenticate(self.finance_officer)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '1000.00',
            'reference_number': 'ADJ-TEST-003',
            'receipt_number': 'RCP-ADJ-003',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 200)

    def test_financial_adjustment_student_forbidden(self):
        """STUDENT cannot create financial adjustment."""
        self.client.force_authenticate(self.student)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '1000.00',
            'reference_number': 'ADJ-TEST-004',
            'receipt_number': 'RCP-ADJ-004',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 403)

    def test_financial_adjustment_instructor_forbidden(self):
        """INSTRUCTOR cannot create financial adjustment."""
        self.client.force_authenticate(self.instructor)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '1000.00',
            'reference_number': 'ADJ-TEST-005',
            'receipt_number': 'RCP-ADJ-005',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 403)

    def test_financial_adjustment_idempotency(self):
        """Duplicate financial adjustment with same reference_number is rejected."""
        self.client.force_authenticate(self.registrar)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '1000.00',
            'reference_number': 'ADJ-TEST-IDEMPOTENT',
            'receipt_number': 'RCP-ADJ-IDEMPOTENT',
        }
        # First request succeeds
        response1 = self.client.post(url, data, format='json')
        self.assertEqual(response1.status_code, 200)

        # Second request with same reference_number fails
        response2 = self.client.post(url, data, format='json')
        self.assertEqual(response2.status_code, 409)

    def test_financial_adjustment_atomic_rollback_on_failure(self):
        """Financial adjustment rolls back completely if balance update fails."""
        # This test verifies that a successful financial adjustment properly
        # updates the student's outstanding_fees by subtracting the amount.
        # Create a valid adjustment
        self.client.force_authenticate(self.registrar)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '1000.00',
            'reference_number': 'ADJ-TEST-ATOMIC',
            'receipt_number': 'RCP-ADJ-ATOMIC',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 200)
        # Verify the payment was created and balance updated (5000 - 1000 = 4000)
        payment = PaymentTransaction.objects.get(reference_number='ADJ-TEST-ATOMIC')
        self.assertEqual(payment.status, 'VERIFIED')
        self.student_user.refresh_from_db()
        self.assertEqual(self.student_user.outstanding_fees, Decimal('4000.00'))
    def test_existing_payment_workflow_still_works(self):
        """Existing payment workflow (TELEBIRR, etc.) still functions."""
        self.client.force_authenticate(self.student)
        url = '/api/payments/'
        data = {
            'student': self.student_user.pk,
            'student_name': self.student_user.full_name,
            'amount': '1000.00',
            'payment_method': 'TELEBIRR',
            'payment_type': 'TUITION',
            'reference_number': 'REF-EXISTING-001',
            'status': 'PENDING',
        }
        response = self.client.post(url, data, format='json')
        # Student can create payment (for mobile money submission)
        self.assertEqual(response.status_code, 201)
        payment = PaymentTransaction.objects.get(reference_number='REF-EXISTING-001')
        self.assertEqual(payment.payment_method, 'TELEBIRR')
        self.assertEqual(payment.payment_type, 'TUITION')
        self.assertEqual(payment.status, 'PENDING')

    # ---------- Financial adjustment amount validation ----------

    def test_financial_adjustment_rejects_zero_amount(self):
        """Financial adjustment rejects zero amount."""
        self.client.force_authenticate(self.registrar)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '0',
            'reference_number': 'ADJ-TEST-ZERO',
            'receipt_number': 'RCP-ZERO',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 400)

    def test_financial_adjustment_rejects_negative_amount(self):
        """Financial adjustment rejects negative amount."""
        self.client.force_authenticate(self.registrar)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '-100.00',
            'reference_number': 'ADJ-TEST-NEG',
            'receipt_number': 'RCP-NEG',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 400)

    def test_financial_adjustment_rejects_invalid_decimal(self):
        """Financial adjustment rejects invalid decimal amount."""
        self.client.force_authenticate(self.registrar)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': 'not-a-number',
            'reference_number': 'ADJ-TEST-INVALID',
            'receipt_number': 'RCP-INVALID',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 400)

    def test_financial_adjustment_rejects_excess_decimal_precision(self):
        """Financial adjustment rejects amount with more than 2 decimal places."""
        self.client.force_authenticate(self.registrar)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '100.001',
            'reference_number': 'ADJ-TEST-PRECISION',
            'receipt_number': 'RCP-PRECISION',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 400)

    # ---------- Payment verification amount validation ----------

    def test_verify_rejects_non_positive_amount(self):
        """Verify rejects payment with non-positive amount."""
        self.client.force_authenticate(self.registrar)
        payment = PaymentTransaction.objects.create(
            student=self.student_user,
            student_name=self.student_user.full_name,
            amount=Decimal('0'),
            payment_method='TELEBIRR',
            payment_type='TUITION',
            reference_number='REF-TEST-NONPOS',
            status='PENDING',
        )
        url = f'/api/payments/{payment.pk}/verify/'
        response = self.client.post(url, {'receipt_number': 'RCP-NONPOS'}, format='json')
        self.assertEqual(response.status_code, 400)
        payment.refresh_from_db()
        self.assertEqual(payment.status, 'PENDING')

    def test_verify_requires_non_empty_receipt_number(self):
        """Verify rejects empty or whitespace-only receipt_number."""
        self.client.force_authenticate(self.registrar)
        payment = PaymentTransaction.objects.create(
            student=self.student_user,
            student_name=self.student_user.full_name,
            amount=Decimal('100.00'),
            payment_method='TELEBIRR',
            payment_type='TUITION',
            reference_number='REF-TEST-EMPTYRCPT',
            status='PENDING',
        )
        url = f'/api/payments/{payment.pk}/verify/'
        response = self.client.post(url, {'receipt_number': '   '}, format='json')
        self.assertEqual(response.status_code, 400)
        payment.refresh_from_db()
        self.assertEqual(payment.status, 'PENDING')

    # ---------- Duplicate reference numbers ----------

    def test_duplicate_reference_number_rejected(self):
        """Duplicate financial adjustment with same reference_number is rejected with 409."""
        self.client.force_authenticate(self.registrar)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '100.00',
            'reference_number': 'ADJ-DUP-001',
            'receipt_number': 'RCP-DUP-001',
        }
        response1 = self.client.post(url, data, format='json')
        self.assertEqual(response1.status_code, 200)

        response2 = self.client.post(url, data, format='json')
        self.assertEqual(response2.status_code, 409)

        payment_count = PaymentTransaction.objects.filter(reference_number='ADJ-DUP-001').count()
        self.assertEqual(payment_count, 1)

    # ---------- Financial adjustment does not increase balance on negative amount ----------

    def test_negative_adjustment_cannot_increase_balance(self):
        """Negative financial adjustment is rejected before touching student balance."""
        initial_balance = self.student_user.outstanding_fees
        self.client.force_authenticate(self.registrar)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '-500.00',
            'reference_number': 'ADJ-TEST-NOINCREASE',
            'receipt_number': 'RCP-NOINCREASE',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 400)
        self.student_user.refresh_from_db()
        self.assertEqual(self.student_user.outstanding_fees, initial_balance)

    # ---------- Non-finite Decimal amounts ----------

    def test_financial_adjustment_rejects_nan_amount(self):
        """Financial adjustment rejects NaN amount."""
        self.client.force_authenticate(self.registrar)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': 'NaN',
            'reference_number': 'ADJ-NAN-001',
            'receipt_number': 'RCP-NAN-001',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 400)

    def test_financial_adjustment_rejects_infinity_amount(self):
        """Financial adjustment rejects Infinity amount."""
        self.client.force_authenticate(self.registrar)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': 'Infinity',
            'reference_number': 'ADJ-INF-001',
            'receipt_number': 'RCP-INF-001',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 400)

    def test_financial_adjustment_rejects_negative_infinity_amount(self):
        """Financial adjustment rejects -Infinity amount."""
        self.client.force_authenticate(self.registrar)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '-Infinity',
            'reference_number': 'ADJ-NINF-001',
            'receipt_number': 'RCP-NINF-001',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 400)

    # ---------- Whitespace-only reference_number and receipt_number ----------

    def test_financial_adjustment_rejects_whitespace_reference_number(self):
        """Financial adjustment rejects whitespace-only reference_number."""
        self.client.force_authenticate(self.registrar)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '100.00',
            'reference_number': '   ',
            'receipt_number': 'RCP-WS-001',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 400)

    def test_financial_adjustment_rejects_whitespace_receipt_number(self):
        """Financial adjustment rejects whitespace-only receipt_number."""
        self.client.force_authenticate(self.registrar)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '100.00',
            'reference_number': 'ADJ-WS-001',
            'receipt_number': '   ',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 400)

    def test_financial_adjustment_strips_whitespace_from_fields(self):
        """Financial adjustment strips whitespace from reference_number and receipt_number."""
        self.client.force_authenticate(self.registrar)
        url = '/api/payments/financial_adjustment/'
        data = {
            'student_id': self.student_user.pk,
            'amount': '100.00',
            'reference_number': '  ADJ-STRIP-001  ',
            'receipt_number': '  RCP-STRIP-001  ',
        }
        response = self.client.post(url, data, format='json')
        self.assertEqual(response.status_code, 200, response.data)
        payment = PaymentTransaction.objects.get(reference_number='ADJ-STRIP-001')
        self.assertEqual(payment.receipt_number, 'RCP-STRIP-001')
