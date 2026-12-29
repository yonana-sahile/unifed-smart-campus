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
            cfg = d.control_config or {}
            conn = cfg.get("connection")
            if not isinstance(conn, dict) or not conn.get("type"):
                if cfg.get("protocol") or cfg.get("url"):
                    conn = {
                        "type": str(cfg.get("protocol", "http")).lower(),
                        "url": cfg.get("url", ""),
                        "method": cfg.get("method", "POST"),
                    }
            if isinstance(conn, dict) and conn.get("type"):
                result.append({
                    **conn,
                    "device_code": d.device_code,
                    "token": d.device_token,
                })
        return Response(result)
