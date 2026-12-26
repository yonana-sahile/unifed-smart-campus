import logging
import random

from django.utils import timezone
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.filters import SearchFilter
from rest_framework.permissions import SAFE_METHODS, AllowAny, BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from ..models import (
    IoTUniversalDevice,
    IoTUniversalAlert,
    IoTAutomationRule,
    IoTCommandLog,
)
from .serializers import (
    IoTUniversalDeviceSerializer,
    IoTUniversalAlertSerializer,
    IoTAutomationRuleSerializer,
    IoTCommandLogSerializer,
    TelemetryIngestionSerializer,
)
from .services import (
    process_telemetry,
    dispatch_command,
    _normalize_mappings,
    _safe_get_user_name,
)

logger = logging.getLogger(__name__)
ROLES_CAN_MANAGE = ("ADMIN", "MATERIAL_MANAGER")


class IoTStaffWrites(BasePermission):
    def has_permission(self, request, view):
        u = request.user
        if not (u and u.is_authenticated):
            return False
        if request.method in SAFE_METHODS:
            return True
        return getattr(u, 'role', None) in ROLES_CAN_MANAGE


class IsIoTAdmin(BasePermission):
    def has_permission(self, request, view):
        u = request.user
        return bool(u and u.is_authenticated and getattr(u, 'role', None) in ROLES_CAN_MANAGE)


class IoTUniversalDeviceViewSet(viewsets.ModelViewSet):
    queryset = IoTUniversalDevice.objects.all().order_by('-id')
    serializer_class = IoTUniversalDeviceSerializer
    permission_classes = [IoTStaffWrites]
    filter_backends = [SearchFilter]
    search_fields = ['name', 'device_code', 'device_type', 'protocol', 'campus', 'location']

    @action(detail=True, methods=['get'], permission_classes=[IsIoTAdmin])
    def credentials(self, request, pk=None):
        return Response({"device_token": self.get_object().device_token})

    @action(detail=True, methods=['post'], permission_classes=[IsIoTAdmin])
    def command(self, request, pk=None):
        device = self.get_object()
        name = str(request.data.get('command', ''))
        cfg = device.control_config or {}
        commands = cfg.get('commands') or {
            key: {"payload": cfg[field]}
            for key, field in (
                ("ACTIVATE", "activate_payload"),
                ("DEACTIVATE", "deactivate_payload"),
            )
            if field in cfg
        }
        if not device.is_active or name not in commands:
            return Response({"error": "Command is not configured or device is disabled."}, status=400)
        if dispatch_command(device, name, commands[name].get('payload', {}), _safe_get_user_name(request.user)):
            return Response({"status": "Sent"})
        return Response({"error": "Dispatch failed. See command logs."}, status=502)


class TelemetryIngestionView(APIView):
    permission_classes = [AllowAny]
    authentication_classes = []

    def post(self, request):
        s = TelemetryIngestionSerializer(data=request.data, context={'request': request})
        s.is_valid(raise_exception=True)
        raw = {k: v for k, v in request.data.items() if k not in ('device_code', 'token')}
        try:
            return Response(process_telemetry(s.validated_data['device_code'], s.validated_data['token'], raw))
        except ValueError as exc:
            return Response({"error": str(exc)}, status=400)


class IoTUniversalAlertViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = IoTUniversalAlert.objects.select_related('device')
    serializer_class = IoTUniversalAlertSerializer
    permission_classes = [IsAuthenticated]

    @action(detail=True, methods=['post'])
    def acknowledge(self, request, pk=None):
        alert = self.get_object()
        if not alert.is_acknowledged:
            alert.is_acknowledged = True
            alert.acknowledged_by = _safe_get_user_name(request.user)
            alert.acknowledged_at = timezone.now()
            alert.save()
        return Response({"status": "Acknowledged"})


class IoTAutomationRuleViewSet(viewsets.ModelViewSet):
    queryset = IoTAutomationRule.objects.all()
    serializer_class = IoTAutomationRuleSerializer
    permission_classes = [IoTStaffWrites]


class IoTCommandLogViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = IoTCommandLog.objects.all()
    serializer_class = IoTCommandLogSerializer
    permission_classes = [IsIoTAdmin]


class SimulationToggleView(APIView):
    permission_classes = [IsIoTAdmin]

    def post(self, request):
        results = []
        for device in IoTUniversalDevice.objects.filter(is_active=True):
            try:
                payload = {}
                for m in _normalize_mappings(device.mapping_config):
                    *parents, leaf = m.get('value_path', 'value').split('.')
                    node = payload
                    for key in parents:
                        node = node.setdefault(key, {})
                    high = m.get('threshold_max')
                    mapped = list((m.get('value_map') or {}).values())
                    node[leaf] = random.choice(mapped) if mapped else round(
                        (20 if high is None else float(high)) + random.uniform(-3, 3), 2
                    )
                if payload:
                    process_telemetry(device.device_code, device.device_token, payload, simulated=True)
                    results.append(device.device_code)
            except Exception:
                logger.exception("Simulation failed for %s", device.device_code)
        return Response({"message": f"Simulated {len(results)} devices"})