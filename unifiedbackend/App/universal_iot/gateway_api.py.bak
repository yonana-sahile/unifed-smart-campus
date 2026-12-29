import hmac

from django.conf import settings
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from ..models import IoTUniversalDevice


class GatewayConfigView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def get(self, request):
        key = getattr(settings, "IOT_GATEWAY_KEY", "")
        sent = request.headers.get("X-Gateway-Key", "")
        if not key or not hmac.compare_digest(sent.encode(), key.encode()):
            return Response({"error": "Invalid gateway key"}, status=403)
        result = []
        for d in IoTUniversalDevice.objects.filter(is_active=True):
            conn = (d.control_config or {}).get("connection")
            if isinstance(conn, dict) and conn.get("type"):
                result.append({
                    **conn,
                    "device_code": d.device_code,
                    "token": d.device_token,
                })
        return Response(result)