import base64

from django.contrib.auth import get_user_model
from django.urls import reverse
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APITestCase

from .models import (
    AcademicCalendarEvent, Announcement, AuditLog, Course, CourseMaterial,
    CourseSchedule, Grade, MMSDepartment, MMSItemCategory, RegistrationSlip,
)


class CourseMaterialUploadApiTests(APITestCase):
    def setUp(self):
        user_model = get_user_model()
        self.instructor = user_model.objects.create_user(
            username='material-instructor',
            password='test-password',
            role='INSTRUCTOR',
        )
        self.course = Course.objects.create(
            course_code='MAT101',
            course_title='Materials Test Course',
            credit_hours=3,
            description='Test course',
            department='Test',
            instructor=self.instructor,
            semester='1',
            academic_year=2027,
        )
        self.client.force_authenticate(self.instructor)

    def test_multipart_file_and_existing_json_file_data_are_supported(self):
        uploaded_content = b'lecture notes'
        multipart_response = self.client.post(
            reverse('coursematerial-list'),
            {
                'course': self.course.pk,
                'title': 'Multipart notes',
                'file_type': 'Document',
                'description': 'Uploaded notes',
                'file': SimpleUploadedFile(
                    'notes.txt',
                    uploaded_content,
                    content_type='text/plain',
                ),
            },
            format='multipart',
        )
        self.assertEqual(multipart_response.status_code, 201, multipart_response.data)
        multipart_material = CourseMaterial.objects.get(pk=multipart_response.data['id'])
        self.assertEqual(multipart_material.file_name, 'notes.txt')
        self.assertEqual(
            multipart_material.file_data,
            f'data:text/plain;base64,{base64.b64encode(uploaded_content).decode("ascii")}',
        )

        json_file_data = 'data:text/plain;base64,ZW5jb2RlZCBub3Rlcw=='
        json_response = self.client.post(
            reverse('coursematerial-list'),
            {
                'course': self.course.pk,
                'title': 'Existing JSON notes',
                'file_type': 'Document',
                'description': 'Existing JSON creation',
                'file_data': json_file_data,
                'file_name': 'existing.txt',
                'file_size': '13 B',
            },
            format='json',
        )
        self.assertEqual(json_response.status_code, 201, json_response.data)
        self.assertEqual(
            CourseMaterial.objects.get(pk=json_response.data['id']).file_data,
            json_file_data,
        )


class RegistrationSlipCourseMetadataApiTests(APITestCase):
    def setUp(self):
        user_model = get_user_model()
        self.department_head = user_model.objects.create_user(
            username='registration-metadata-dept-head',
            password='test-password',
            role='DEPARTMENT_HEAD',
            department='Biology',
        )
        self.student = user_model.objects.create_user(
            username='registration-metadata-student',
            password='test-password',
            role='STUDENT',
            department='Biology',
        )
        self.instructor = user_model.objects.create_user(
            username='registration-metadata-instructor',
            password='test-password',
            role='INSTRUCTOR',
            department='Biology',
        )
        self.course = Course.objects.create(
            course_code='BIO-META',
            course_title='Catalog Biology',
            credit_hours=3,
            description='Registration metadata test',
            department='Biology',
            instructor=self.instructor,
            semester='1',
            academic_year=2027,
        )
        self.client.force_authenticate(self.department_head)

    def create_slip(self, item):
        return self.client.post(
            reverse('registration-slip-list'),
            {
                'student_ids': [self.student.pk],
                'academic_year': 2027,
                'semester': 1,
                'items': [item],
            },
            format='json',
        )

    def test_optional_course_metadata_is_saved_and_legacy_payload_still_works(self):
        edited_response = self.create_slip({
            'course_id': self.course.pk,
            'course_title': 'Edited Biology Title',
            'category': 'Supporting Course',
            'credit_hours': 4,
        })
        self.assertEqual(edited_response.status_code, 201, edited_response.data)
        edited_item = edited_response.data[0]['items'][0]
        self.assertEqual(edited_item['course_title'], 'Edited Biology Title')
        self.assertEqual(edited_item['category'], 'Supporting Course')
        self.assertEqual(edited_item['credit_hours'], 4)

        legacy_response = self.create_slip({
            'course_id': self.course.pk,
            'credit_hours': 3,
        })
        self.assertEqual(legacy_response.status_code, 201, legacy_response.data)
        legacy_item = legacy_response.data[0]['items'][0]
        self.assertEqual(legacy_item['course_title'], self.course.course_title)
        self.assertNotIn('category', legacy_item)


class AcademicCalendarEventApiTests(APITestCase):
    def setUp(self):
        user_model = get_user_model()
        self.registrar = user_model.objects.create_user(
            username='calendar-registrar',
            password='test-password',
            role='REGISTRAR',
            first_name='Calendar',
            last_name='Registrar',
        )
        self.audience_users = {
            role: user_model.objects.create_user(
                username=f'calendar-{role.lower()}',
                password='test-password',
                role=role,
            )
            for role in ('STUDENT', 'INSTRUCTOR', 'DEPARTMENT_HEAD')
        }

    def event_payload(self):
        return {
            'title': 'Semester Begins',
            'event_type': 'SEMESTER',
            'start_date': '2027-09-01',
            'end_date': '2027-09-15',
            'academic_year': 2027,
            'semester': 1,
        }

    @staticmethod
    def list_results(response):
        data = response.data
        return data.get('results', []) if isinstance(data, dict) else data

    def test_registrar_broadcast_targets_roles_and_is_idempotent(self):
        self.client.force_authenticate(self.registrar)
        created = self.client.post(
            reverse('academic-calendar-event-list'),
            self.event_payload(),
            format='json',
        )
        self.assertEqual(created.status_code, 201)
        event_id = created.data['id']

        broadcast_url = reverse('academic-calendar-event-broadcast', args=[event_id])
        first_broadcast = self.client.post(broadcast_url, format='json')
        self.assertEqual(first_broadcast.status_code, 200)
        self.assertTrue(first_broadcast.data['is_published'])
        self.assertEqual(
            Announcement.objects.filter(calendar_event_id=event_id).count(),
            3,
        )
        self.assertEqual(
            AuditLog.objects.filter(
                entity_type='AcademicCalendarEvent',
                entity_id=str(event_id),
            ).count(),
            1,
        )

        for role, user in self.audience_users.items():
            self.client.force_authenticate(user)
            events = self.client.get(reverse('academic-calendar-event-list'))
            bulletins = self.client.get(reverse('announcement-list'))
            self.assertEqual(events.status_code, 200)
            self.assertEqual([event['id'] for event in self.list_results(events)], [event_id])
            matching_bulletins = [
                item for item in self.list_results(bulletins)
                if item['calendar_event'] == event_id
            ]
            self.assertEqual(len(matching_bulletins), 1)
            self.assertEqual(matching_bulletins[0]['target_role'], role)

        self.client.force_authenticate(self.registrar)
        second_broadcast = self.client.post(broadcast_url, format='json')
        self.assertEqual(second_broadcast.status_code, 200)
        self.assertEqual(Announcement.objects.filter(calendar_event_id=event_id).count(), 3)
        self.assertEqual(AuditLog.objects.filter(entity_id=str(event_id)).count(), 1)

    def test_non_registrar_cannot_write_or_view_drafts(self):
        draft = AcademicCalendarEvent.objects.create(
            title='Private draft',
            event_type='OTHER',
            start_date='2027-09-01',
            end_date='2027-09-01',
            academic_year=2027,
            semester=1,
        )
        self.client.force_authenticate(self.audience_users['STUDENT'])

        events = self.client.get(reverse('academic-calendar-event-list'))
        self.assertEqual(events.status_code, 200)
        self.assertEqual(self.list_results(events), [])

        response = self.client.patch(
            reverse('academic-calendar-event-detail', args=[draft.pk]),
            {'title': 'Unauthorized change'},
            format='json',
        )
        self.assertEqual(response.status_code, 403)


class CourseScheduleApiTests(APITestCase):
    def setUp(self):
        user_model = get_user_model()
        self.dept_head = user_model.objects.create_user(
            username='schedule-dept-head',
            password='test-password',
            role='DEPARTMENT_HEAD',
            department='Biology',
        )
        self.instructor = user_model.objects.create_user(
            username='schedule-instructor',
            password='test-password',
            role='INSTRUCTOR',
            department='Biology',
            first_name='Schedule',
            last_name='Instructor',
        )
        self.other_instructor = user_model.objects.create_user(
            username='schedule-other-instructor',
            password='test-password',
            role='INSTRUCTOR',
            department='Biology',
        )
        self.course = self.make_course('BIO101', self.instructor)
        self.other_course = self.make_course('BIO201', self.instructor)
        self.other_instructor_course = self.make_course('BIO301', self.other_instructor)

    @staticmethod
    def make_course(code, instructor):
        return Course.objects.create(
            course_code=code,
            course_title=f'{code} Course',
            credit_hours=3,
            description='Scheduled course',
            department='Biology',
            instructor=instructor,
            semester='1',
            academic_year=2027,
        )

    @staticmethod
    def schedule_payload(course, room='BIO-101', start='09:00', end='10:00'):
        return {
            'course': course.pk,
            'room': room,
            'day_of_week': 'MONDAY',
            'start_time': start,
            'end_time': end,
            'academic_year': 2027,
            'semester': 1,
        }

    def test_department_head_writes_are_audited_and_conflicts_are_rejected(self):
        self.client.force_authenticate(self.dept_head)
        url = reverse('course-schedule-list')
        created = self.client.post(url, self.schedule_payload(self.course), format='json')
        self.assertEqual(created.status_code, 201)
        self.assertEqual(
            AuditLog.objects.filter(entity_type='CourseSchedule', action='CREATE').count(),
            1,
        )

        instructor_conflict = self.client.post(
            url,
            self.schedule_payload(self.other_course, room='BIO-202', start='09:30', end='10:30'),
            format='json',
        )
        self.assertEqual(instructor_conflict.status_code, 400)

        room_conflict = self.client.post(
            url,
            self.schedule_payload(self.other_instructor_course, start='09:30', end='10:30'),
            format='json',
        )
        self.assertEqual(room_conflict.status_code, 400)
        self.assertEqual(CourseSchedule.objects.count(), 1)

    def test_reads_are_role_filtered_and_other_roles_cannot_write(self):
        schedule = CourseSchedule.objects.create(
            course=self.course,
            room='BIO-101',
            day_of_week='MONDAY',
            start_time='09:00',
            end_time='10:00',
            academic_year=2027,
            semester=1,
        )
        self.client.force_authenticate(self.instructor)
        instructor_list = self.client.get(reverse('course-schedule-list'))
        self.assertEqual(instructor_list.status_code, 200)
        self.assertEqual(
            [item['id'] for item in instructor_list.data.get('results', instructor_list.data)],
            [schedule.pk],
        )

        student = get_user_model().objects.create_user(
            username='schedule-student', password='test-password', role='STUDENT',
        )
        self.client.force_authenticate(student)
        response = self.client.post(
            reverse('course-schedule-list'),
            self.schedule_payload(self.course, room='BIO-303'),
            format='json',
        )
        self.assertEqual(response.status_code, 403)


class InstructorGradeSubmissionApiTests(APITestCase):
    def setUp(self):
        user_model = get_user_model()
        self.instructor = user_model.objects.create_user(
            username='grade-instructor',
            password='test-password',
            role='INSTRUCTOR',
        )
        self.other_instructor = user_model.objects.create_user(
            username='grade-other-instructor',
            password='test-password',
            role='INSTRUCTOR',
        )
        self.student = user_model.objects.create_user(
            username='grade-student',
            password='test-password',
            role='STUDENT',
            semester_registration_locked=True,
            locked_academic_year=2027,
            locked_semester=1,
        )
        self.registrar = user_model.objects.create_user(
            username='grade-registrar',
            password='test-password',
            role='REGISTRAR',
        )
        self.course = Course.objects.create(
            course_code='BIO-101',
            course_title='Biology',
            credit_hours=3,
            description='',
            department='Biology',
            instructor=self.instructor,
            semester='1',
            academic_year=2027,
        )
        self.grade = Grade.objects.create(
            student=self.student,
            student_name=self.student.full_name,
            course=self.course,
            course_title=self.course.course_title,
            course_code=self.course.course_code,
            credit_hours=self.course.credit_hours,
            continuous_assessment_score=40,
            mid_exam_score=18,
            final_exam_score=27,
            total_grade=85,
            semester='1',
        )

    @staticmethod
    def list_results(response):
        data = response.data
        return data.get('results', []) if isinstance(data, dict) else data

    def test_submit_publishes_to_student_and_registrar_and_audits_without_changing_lock(self):
        self.client.force_authenticate(self.instructor)
        response = self.client.post(
            reverse('grade-submit-result', args=[self.grade.pk]),
            format='json',
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data['status'], 'SUBMITTED')
        self.assertEqual(response.data['total_grade'], 85)
        self.assertEqual(
            AuditLog.objects.filter(
                action='SUBMIT_GRADE_RESULT',
                entity_type='Grade',
                entity_id=str(self.grade.pk),
            ).count(),
            1,
        )

        self.student.refresh_from_db()
        self.assertTrue(self.student.semester_registration_locked)
        self.assertEqual(self.student.locked_academic_year, 2027)
        self.assertEqual(self.student.locked_semester, 1)

        self.client.force_authenticate(self.student)
        student_grades = self.client.get(reverse('grade-list'))
        self.assertEqual(student_grades.status_code, 200)
        self.assertEqual(
            [row['id'] for row in self.list_results(student_grades)],
            [self.grade.pk],
        )

        self.client.force_authenticate(self.registrar)
        registrar_grades = self.client.get(reverse('grade-list'))
        self.assertEqual(registrar_grades.status_code, 200)
        self.assertIn(
            self.grade.pk,
            [row['id'] for row in self.list_results(registrar_grades)],
        )

    def test_submit_rejects_scores_outside_component_limits(self):
        self.grade.continuous_assessment_score = 50.1
        self.grade.save()
        self.client.force_authenticate(self.instructor)
        response = self.client.post(
            reverse('grade-submit-result', args=[self.grade.pk]),
            format='json',
        )
        self.assertEqual(response.status_code, 400)
        self.grade.refresh_from_db()
        self.assertEqual(self.grade.status, 'CALCULATED')
        self.assertFalse(AuditLog.objects.filter(action='SUBMIT_GRADE_RESULT').exists())

    def test_non_instructor_cannot_submit_and_instructor_cannot_submit_another_courses_grade(self):
        self.client.force_authenticate(self.student)
        denied = self.client.post(
            reverse('grade-submit-result', args=[self.grade.pk]),
            format='json',
        )
        self.assertEqual(denied.status_code, 403)

        self.client.force_authenticate(self.other_instructor)
        hidden = self.client.post(
            reverse('grade-submit-result', args=[self.grade.pk]),
            format='json',
        )
        self.assertEqual(hidden.status_code, 404)


class StaffRegistrationApiTests(APITestCase):
    def setUp(self):
        self.it_admin = get_user_model().objects.create_user(
            username='it-admin-test',
            password='test-password',
            role='IT_ADMIN',
        )

    @staticmethod
    def staff_payload():
        return {
            'full_name': 'Registrar Example',
            'username': 'registrar-example',
            'email': 'registrar@example.edu',
            'temporary_password': 'TempPass!2027',
            'role': 'REGISTRAR',
            'department': 'Registrar Office',
            'is_active_registrar': True,
        }

    def test_it_admin_registration_and_registrar_toggle_are_audited(self):
        self.client.force_authenticate(self.it_admin)
        created = self.client.post(
            reverse('staff-registration-list'),
            self.staff_payload(),
            format='json',
        )
        self.assertEqual(created.status_code, 201, created.data)
        staff_user = get_user_model().objects.get(username='registrar-example')
        self.assertEqual(staff_user.role, 'REGISTRAR')
        self.assertTrue(staff_user.check_password('TempPass!2027'))
        self.assertNotIn('password', created.data)
        self.assertNotIn('temporary_password', created.data)
        self.assertTrue(staff_user.is_active_registrar)
        self.assertEqual(
            AuditLog.objects.filter(entity_type='User', entity_id=str(staff_user.pk)).count(),
            1,
        )

        toggled = self.client.patch(
            reverse('staff-registration-set-registrar-status', args=[staff_user.pk]),
            {'is_active_registrar': False},
            format='json',
        )
        self.assertEqual(toggled.status_code, 200)
        staff_user.refresh_from_db()
        self.assertFalse(staff_user.is_active_registrar)
        self.assertEqual(
            AuditLog.objects.filter(entity_type='User', entity_id=str(staff_user.pk)).count(),
            2,
        )

    def test_admin_can_use_staff_registration_endpoint(self):
        admin = get_user_model().objects.create_user(
            username='staff-provisioning-admin',
            password='test-password',
            role='ADMIN',
        )
        self.client.force_authenticate(admin)

        payload = self.staff_payload()
        payload.update({
            'username': 'admin-created-storekeeper',
            'role': 'STOREKEEPER',
            'is_active_registrar': False,
        })
        created = self.client.post(
            reverse('staff-registration-list'),
            payload,
            format='json',
        )

        self.assertEqual(created.status_code, 201, created.data)
        self.assertEqual(created.data['role'], 'STOREKEEPER')
        self.assertTrue(
            get_user_model().objects.get(username='admin-created-storekeeper').check_password(
                'TempPass!2027'
            )
        )
        self.assertEqual(self.client.get(reverse('staff-registration-list')).status_code, 200)

    def test_it_admin_can_create_mms_staff_with_unit_scope_and_one_time_password(self):
        category = MMSItemCategory.objects.create(code='CLEANING', name='Cleaning supplies')
        unit = MMSDepartment.objects.create(code='CAFETERIA', name='Cafeteria')
        unit.categories.add(category)
        self.client.force_authenticate(self.it_admin)

        payload = self.staff_payload()
        payload.pop('temporary_password')
        payload.update({
            'username': 'cafeteria-storekeeper',
            'email': '',
            'full_name': '',
            'department': '',
            'role': 'STOREKEEPER',
            'is_active_registrar': False,
            'mmsUnit': unit.pk,
            'mmsAllowedCategories': [category.pk],
        })
        created = self.client.post(
            reverse('staff-registration-list'),
            payload,
            format='json',
        )

        self.assertEqual(created.status_code, 201, created.data)
        self.assertEqual(created.data['role'], 'STOREKEEPER')
        self.assertEqual(created.data['mmsUnit'], unit.pk)
        self.assertEqual(created.data['mmsAllowedCategories'], [category.pk])
        self.assertEqual(created.data['mmsUnitName'], unit.name)
        generated_password = created.data['generated_password']
        self.assertTrue(generated_password)
        self.assertNotIn('password', created.data)
        self.assertNotIn('temporary_password', created.data)

        staff_user = get_user_model().objects.get(username='cafeteria-storekeeper')
        self.assertTrue(staff_user.check_password(generated_password))
        self.assertNotEqual(staff_user.password, generated_password)

        staff_list = self.client.get(reverse('staff-registration-list'))
        self.assertEqual(staff_list.status_code, 200)
        staff_rows = staff_list.data.get('results', staff_list.data)
        listed_user = next(row for row in staff_rows if row['username'] == staff_user.username)
        self.assertNotIn('generated_password', listed_user)
        self.assertNotIn('password', listed_user)
        self.assertNotIn('temporary_password', listed_user)

        self.assertEqual(self.client.get(reverse('mms-departments-list')).status_code, 200)
        self.assertEqual(self.client.get(reverse('mms-item-categories-list')).status_code, 200)

    def test_mms_category_assignment_must_belong_to_selected_unit(self):
        other_category = MMSItemCategory.objects.create(code='TOOLS', name='Tools')
        unit = MMSDepartment.objects.create(code='CIVIL', name='Civil')
        self.client.force_authenticate(self.it_admin)
        payload = self.staff_payload()
        payload.update({
            'username': 'civil-storekeeper',
            'role': 'STOREKEEPER',
            'is_active_registrar': False,
            'mmsUnit': unit.pk,
            'mmsAllowedCategories': [other_category.pk],
        })

        response = self.client.post(
            reverse('staff-registration-list'),
            payload,
            format='json',
        )

        self.assertEqual(response.status_code, 400, response.data)
        self.assertIn('mmsAllowedCategories', response.data)
        self.assertFalse(get_user_model().objects.filter(username='civil-storekeeper').exists())

    def test_other_roles_cannot_register_staff_or_publicly_claim_it_admin(self):
        student = get_user_model().objects.create_user(
            username='it-admin-test-student',
            password='test-password',
            role='STUDENT',
        )
        self.client.force_authenticate(student)
        response = self.client.post(
            reverse('staff-registration-list'),
            self.staff_payload(),
            format='json',
        )
        self.assertEqual(response.status_code, 403)

        self.client.force_authenticate(user=None)
        public_registration = self.client.post(
            reverse('auth-register'),
            {
                'username': 'public-it-admin',
                'password': 'TempPass!2027',
                'full_name': 'Public IT Admin',
                'email': 'public@example.edu',
                'role': 'IT_ADMIN',
            },
            format='json',
        )
        self.assertEqual(public_registration.status_code, 400)


class MMSDepartmentApiTests(APITestCase):
    def setUp(self):
        self.admin = get_user_model().objects.create_user(
            username='mms-department-admin',
            password='test-password',
            role='ADMIN',
        )
        self.department = MMSDepartment.objects.create(
            code='CIVIL',
            name='Civil',
        )
        self.client.force_authenticate(self.admin)

    def test_deactivating_unassigned_unit_succeeds(self):
        response = self.client.patch(
            reverse('mms-departments-detail', args=[self.department.pk]),
            {'isActive': False},
            format='json',
        )

        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response['Content-Type'].startswith('application/json'))
        self.department.refresh_from_db()
        self.assertFalse(self.department.isActive)

    def test_deactivating_unit_with_assigned_users_returns_clear_json_error(self):
        get_user_model().objects.create_user(
            username='civil-storekeeper',
            password='test-password',
            role='STOREKEEPER',
            mmsUnit=self.department,
        )

        response = self.client.patch(
            reverse('mms-departments-detail', args=[self.department.pk]),
            {'isActive': False},
            format='json',
        )

        self.assertEqual(response.status_code, 400, response.data)
        self.assertTrue(response['Content-Type'].startswith('application/json'))
        self.assertIn('isActive', response.data)
        self.department.refresh_from_db()
        self.assertTrue(self.department.isActive)


class RegistrarAddDropApiTests(APITestCase):
    def setUp(self):
        user_model = get_user_model()
        self.registrar = user_model.objects.create_user(
            username='add-drop-registrar',
            password='test-password',
            role='REGISTRAR',
        )
        self.student = user_model.objects.create_user(
            username='add-drop-student',
            password='test-password',
            role='STUDENT',
            first_name='Ada',
            last_name='Student',
        )
        self.other_student = user_model.objects.create_user(
            username='add-drop-other-student',
            password='test-password',
            role='STUDENT',
        )
        self.instructor = user_model.objects.create_user(
            username='add-drop-instructor',
            password='test-password',
            role='INSTRUCTOR',
            department='Biology',
        )
        self.department_head = user_model.objects.create_user(
            username='add-drop-department-head',
            password='test-password',
            role='DEPARTMENT_HEAD',
            department='Biology',
        )
        self.course = Course.objects.create(
            course_code='BIO-ADD-DROP',
            course_title='Biology',
            credit_hours=3,
            description='',
            department='Biology',
            instructor=self.instructor,
            semester='1',
            academic_year=2027,
            capacity=2,
        )

    def add_payload(self):
        return {'student_id': self.student.pk, 'course_id': self.course.pk}

    def test_add_and_drop_update_enrollment_count_and_target_notifications(self):
        self.client.force_authenticate(self.registrar)
        added = self.client.post(
            reverse('registrar-enrollment-add'),
            self.add_payload(),
            format='json',
        )
        self.assertEqual(added.status_code, 201, added.data)
        self.assertTrue(
            Grade.objects.filter(student=self.student, course=self.course).exists()
        )
        self.course.refresh_from_db()
        self.assertEqual(self.course.enrolled_students_count, 1)
        self.assertEqual(
            set(Announcement.objects.values_list('recipient_id', flat=True)),
            {self.student.pk, self.instructor.pk, self.department_head.pk},
        )
        self.assertEqual(AuditLog.objects.filter(entity_type='CourseEnrollment').count(), 1)

        for recipient in (self.student, self.instructor, self.department_head):
            self.client.force_authenticate(recipient)
            feed = self.client.get(reverse('announcement-list'))
            self.assertEqual(feed.status_code, 200)
            rows = feed.data.get('results', feed.data)
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]['recipient'], recipient.pk)

        self.client.force_authenticate(self.other_student)
        other_feed = self.client.get(reverse('announcement-list'))
        self.assertEqual(other_feed.status_code, 200)
        self.assertEqual(other_feed.data.get('results', other_feed.data), [])

        self.client.force_authenticate(self.registrar)
        dropped = self.client.post(
            reverse('registrar-enrollment-drop'),
            self.add_payload(),
            format='json',
        )
        self.assertEqual(dropped.status_code, 200, dropped.data)
        self.assertFalse(
            Grade.objects.filter(student=self.student, course=self.course).exists()
        )
        self.course.refresh_from_db()
        self.assertEqual(self.course.enrolled_students_count, 0)
        self.assertEqual(Announcement.objects.count(), 6)
        self.assertEqual(AuditLog.objects.filter(entity_type='CourseEnrollment').count(), 2)

    def test_add_drop_endpoints_are_registrar_only(self):
        self.client.force_authenticate(self.student)
        response = self.client.post(
            reverse('registrar-enrollment-add'),
            self.add_payload(),
            format='json',
        )
        self.assertEqual(response.status_code, 403)
        self.assertFalse(Grade.objects.filter(student=self.student, course=self.course).exists())


class AcademicAnalyticsApiTests(APITestCase):
    def setUp(self):
        user_model = get_user_model()
        self.department_head = user_model.objects.create_user(
            username='analytics-department-head',
            password='test-password',
            role='DEPARTMENT_HEAD',
            department='Biology',
        )
        self.student = user_model.objects.create_user(
            username='analytics-student',
            password='test-password',
            role='STUDENT',
            department='Biology',
            program='Regular',
            academic_year=2027,
            semester=1,
        )
        self.other_student = user_model.objects.create_user(
            username='analytics-other-student',
            password='test-password',
            role='STUDENT',
            department='Chemistry',
            program='Regular',
            academic_year=2027,
            semester=1,
        )
        self.instructor = user_model.objects.create_user(
            username='analytics-instructor',
            password='test-password',
            role='INSTRUCTOR',
            department='Biology',
        )
        self.course = Course.objects.create(
            course_code='BIO-ANALYTICS',
            course_title='Biology Analytics',
            credit_hours=3,
            description='',
            department='Biology',
            instructor=self.instructor,
            semester='1',
            academic_year=2027,
            capacity=30,
        )
        Grade.objects.create(
            student=self.student,
            student_name='Analytics Student',
            course=self.course,
            course_title=self.course.course_title,
            course_code=self.course.course_code,
            credit_hours=3,
            total_grade=95,
            letter_grade='A',
            semester='1',
            status='APPROVED',
        )

    def test_department_head_reports_are_scoped_and_use_finalized_grades(self):
        self.client.force_authenticate(self.department_head)
        response = self.client.get(
            reverse('academic-analytics-reports'),
            {'academic_year': 2027, 'semester': 1},
        )

        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data['scope']['department'], 'Biology')
        self.assertEqual(response.data['registration']['current_enrollments'], 1)
        self.assertEqual(response.data['enrollment_by_program'][0], {
            'program': 'Regular',
            'count': 1,
        })
        self.assertEqual(response.data['grades']['finalized_count'], 1)
        self.assertEqual(response.data['grades']['pass_count'], 1)

    def test_student_cannot_access_analytics_reports(self):
        self.client.force_authenticate(self.student)
        response = self.client.get(reverse('academic-analytics-reports'))
        self.assertEqual(response.status_code, 403)


class OfficialAcademicRecordsApiTests(APITestCase):
    def setUp(self):
        user_model = get_user_model()
        self.student = user_model.objects.create_user(
            username='official-record-student',
            password='test-password',
            role='STUDENT',
            student_id='OFFICIAL-001',
            academic_year=2027,
            semester=1,
        )
        self.registrar = user_model.objects.create_user(
            username='official-record-registrar',
            password='test-password',
            role='REGISTRAR',
            first_name='Official',
            last_name='Registrar',
            is_active_registrar=True,
        )
        self.instructor = user_model.objects.create_user(
            username='official-record-instructor',
            password='test-password',
            role='INSTRUCTOR',
            first_name='Result',
            last_name='Instructor',
        )
        self.semester_one = self._course('OFF-101', '1')
        self.semester_two = self._course('OFF-201', '2')
        self.grade_one = self._grade(self.semester_one, 'SUBMITTED')

    def _course(self, code, semester):
        return Course.objects.create(
            course_code=code,
            course_title=f'Course {code}',
            credit_hours=3,
            description='',
            department='Testing',
            instructor=self.instructor,
            semester=semester,
            academic_year=2027,
        )

    def _grade(self, course, grade_status):
        return Grade.objects.create(
            student=self.student,
            student_name=self.student.full_name,
            course=course,
            course_title=course.course_title,
            course_code=course.course_code,
            credit_hours=course.credit_hours,
            total_grade=85,
            semester=course.semester,
            status=grade_status,
        )

    def test_semester_report_waits_for_every_enrolled_result_and_stamps_release(self):
        pending_grade = self._grade(self._course('OFF-102', '1'), 'CALCULATED')
        self.client.force_authenticate(self.student)
        path = reverse('grade-semester-report')

        locked = self.client.get(path, {'academic_year': 2027, 'semester': 1})
        self.assertEqual(locked.status_code, 200, locked.data)
        self.assertTrue(locked.data['locked'])
        self.assertIn(self.instructor.full_name, locked.data['reason'])
        self.assertEqual(locked.data['grades'], [])
        hidden_grade_list = self.client.get(reverse('grade-list'))
        self.assertEqual(hidden_grade_list.status_code, 200, hidden_grade_list.data)
        self.assertEqual(hidden_grade_list.data.get('results', hidden_grade_list.data), [])

        pending_grade.status = 'SUBMITTED'
        pending_grade.save(update_fields=['status'])
        released = self.client.get(path, {'academic_year': 2027, 'semester': 1})
        self.assertEqual(released.status_code, 200, released.data)
        self.assertFalse(released.data['locked'])
        self.assertEqual(released.data['signature']['registrar_name'], self.registrar.full_name)
        self.assertEqual(len(released.data['grades']), 2)
        visible_grade_list = self.client.get(reverse('grade-list'))
        self.assertEqual(len(visible_grade_list.data.get('results', visible_grade_list.data)), 2)
        export = self.client.post(
            reverse('grade-audit-export'),
            {'academic_year': 2027, 'semester': 1},
            format='json',
        )
        self.assertEqual(export.status_code, 200, export.data)
        self.assertEqual(
            AuditLog.objects.filter(action='EXPORT', entity_type='OfficialSemesterReport').count(),
            1,
        )

    def test_annual_transcript_waits_for_both_semesters(self):
        self.client.force_authenticate(self.student)
        path = reverse('transcript-official')

        first_semester_only = self.client.get(path, {'academic_year': 2027})
        self.assertEqual(first_semester_only.status_code, 200, first_semester_only.data)
        self.assertTrue(first_semester_only.data['locked'])
        self.assertIn('Semester 2', first_semester_only.data['reason'])

        self._grade(self.semester_two, 'SUBMITTED')
        released = self.client.get(path, {'academic_year': 2027})
        self.assertEqual(released.status_code, 200, released.data)
        self.assertFalse(released.data['locked'])
        self.assertEqual(released.data['signature']['registrar_name'], self.registrar.full_name)
        self.assertEqual(len(released.data['grades']), 2)
        export = self.client.post(
            reverse('transcript-audit-export'),
            {'academic_year': 2027},
            format='json',
        )
        self.assertEqual(export.status_code, 200, export.data)
        self.assertEqual(
            AuditLog.objects.filter(action='EXPORT', entity_type='OfficialTranscript').count(),
            1,
        )

    def test_registrar_registration_approval_updates_student_current_term(self):
        department_head = get_user_model().objects.create_user(
            username='official-record-dept-head',
            password='test-password',
            role='DEPARTMENT_HEAD',
        )
        slip = RegistrationSlip.objects.create(
            student=self.student,
            dept_head=department_head,
            academic_year=2028,
            semester=2,
            status='submitted_to_registrar',
        )
        self.client.force_authenticate(self.registrar)
        response = self.client.post(reverse('registration-slip-approve', args=[slip.pk]))

        self.assertEqual(response.status_code, 200, response.data)
        self.student.refresh_from_db()
        self.assertEqual(self.student.academic_year, 2028)
        self.assertEqual(self.student.semester, 2)
