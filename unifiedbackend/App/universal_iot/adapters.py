"""Catalog and health checks for universal IoT adapters."""
import socket

import requests
from django.conf import settings
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

ADAPTERS = {}
ROLES_CAN_MANAGE = ("ADMIN", "MATERIAL_MANAGER")


def register(key):
    def wrap(check):
        ADAPTERS[key] = check
        return check
    return wrap


@register("http_json")
def http_json():
    return "ready"


@register("mqtt")
def mqtt_broker():
    try:
        socket.create_connection(
            (settings.MQTT_BROKER_HOST, int(settings.MQTT_BROKER_PORT)), 2
        ).close()
        return "broker port open (bridge worker not checked)"
    except (OSError, AttributeError):
        return "broker offline or not configured"


@register("mjpeg_proxy")
def mjpeg_proxy():
    return "checked when a camera is opened"


@register("rtsp_relay")
def rtsp_relay():
    url = getattr(settings, "RTSP_RELAY_URL", None)
    if not url:
        return "not configured"
    try:
        requests.get(url, timeout=2).raise_for_status()
        return "relay reachable"
    except requests.RequestException:
        return "relay offline"


@register("gateway_bridge")
def gateway_bridge():
    return "external: check each device's last seen time"


class AdapterStatusView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        can_manage = request.user.role in ROLES_CAN_MANAGE
        return Response({
            "is_staff": can_manage,
            "adapters": {k: f() for k, f in ADAPTERS.items()} if can_manage else {},
        })