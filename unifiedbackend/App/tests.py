from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework.test import APITestCase

from .models import AcademicCalendarEvent, Announcement, AuditLog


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
