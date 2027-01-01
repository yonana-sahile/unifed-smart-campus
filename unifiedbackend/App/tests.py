from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework.test import APITestCase

from .models import AcademicCalendarEvent, Announcement, AuditLog, Course, CourseSchedule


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
