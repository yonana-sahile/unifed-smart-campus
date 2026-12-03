from django.test import SimpleTestCase
from django.urls import resolve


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
