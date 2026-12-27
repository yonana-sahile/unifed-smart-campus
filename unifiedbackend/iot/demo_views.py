from django.apps import apps
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

# Core telemetry & command helpers from App.universal_iot.services
try:
    from App.universal_iot.services import process_telemetry, dispatch_command
except ImportError:  # Fallback if services live under a different path
    process_telemetry = None
    dispatch_command = None


def _get_device_model():
    """Resolves the IoT device model from App without hardcoding a single name."""
    for model_name in (
        "IoTUniversalDevice",
        "SmartIoTDevice",
        "IoTDevice",
        "Device",
        "HardwareDevice",
    ):
        try:
            return apps.get_model("App", model_name)
        except LookupError:
            continue
    return None


def _extract_token(device) -> str:
    for field_name in ("device_token", "token", "api_token", "auth_token"):
        val = getattr(device, field_name, None)
        if val:
            return str(val)
    return ""


class DemoTelemetryView(APIView):
    """
    Defense / Live Demo endpoint:
    Accepts device_code, optional token (falls back to stored device token for authenticated staff),
    and sensor payload (e.g., smoke, battery, siren_on).
    """

    permission_classes = [IsAuthenticated]

    def post(self, request):
        if process_telemetry is None:
            return Response(
                {"detail": "process_telemetry service is not available in App.universal_iot.services."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        device_model = _get_device_model()
        if device_model is None:
            return Response(
                {"detail": "IoT device model not found in App."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        device_code = (request.data.get("device_code") or "").strip()
        provided_token = (request.data.get("token") or "").strip()
        telemetry = request.data.get("payload")

        if telemetry is None:
            # Flat payload support: {"device_code": "...", "smoke": 88, ...}
            telemetry = {
                k: v
                for k, v in request.data.items()
                if k not in {"device_code", "token", "payload", "trigger_siren"}
            }

        if not device_code:
            return Response(
                {"detail": "device_code is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        lookup_field = "device_code" if hasattr(device_model, "device_code") else "code"
        try:
            device = device_model.objects.get(**{lookup_field: device_code})
        except device_model.DoesNotExist:
            return Response(
                {"detail": f"Device '{device_code}' not found."},
                status=status.HTTP_404_NOT_FOUND,
            )

        token_to_use = provided_token or _extract_token(device)

        try:
            result = process_telemetry(
                device=device,
                payload=telemetry,
                token=token_to_use,
                source="demo_ui",
            )
        except TypeError as exc:
            # Only fall back if the call signature itself did not accept those kwargs
            if "unexpected keyword argument" in str(exc) or "got multiple values" in str(exc):
                result = process_telemetry(device, telemetry)
            else:
                raise

        command_info = None
        if request.data.get("trigger_siren"):
            if dispatch_command is None:
                command_info = {
                    "status": "SKIPPED",
                    "error": "dispatch_command is not available.",
                }
            else:
                try:
                    cmd_log = dispatch_command(
                        device=device,
                        command_name="SOUND_SIREN",
                        payload={"action": "siren_on", "source": "demo_ui"},
                        actor=request.user,
                    )
                    command_info = {
                        "id": getattr(cmd_log, "id", None),
                        "status": getattr(cmd_log, "status", "SENT"),
                    }
                except Exception as exc:
                    command_info = {"status": "FAILED", "error": str(exc)}

        return Response(
            {
                "ok": True,
                "device_code": getattr(device, lookup_field, device_code),
                "telemetry_result": result,
                "command": command_info,
            },
            status=status.HTTP_200_OK,
        )


class DemoDeviceListView(APIView):
    """Returns registered devices so the Demo modal can pick one easily."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        device_model = _get_device_model()
        if device_model is None:
            return Response({"devices": []}, status=status.HTTP_200_OK)

        order_field = "device_code" if hasattr(device_model, "device_code") else "id"
        qs = device_model.objects.order_by(order_field)

        devices = []
        for dev in qs:
            devices.append(
                {
                    "id": dev.pk,
                    "name": getattr(dev, "name", str(dev)),
                    "device_code": getattr(dev, "device_code", getattr(dev, "code", str(dev.pk))),
                    "protocol": getattr(dev, "protocol", None),
                    "status": getattr(dev, "status", None),
                }
            )

        return Response({"devices": devices}, status=status.HTTP_200_OK)