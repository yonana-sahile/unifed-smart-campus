from rest_framework import serializers

from ..models import (
    IoTUniversalDevice,
    IoTTelemetry,
    IoTUniversalAlert,
    IoTAutomationRule,
    IoTCommandLog,
)

MASK = "********"
ROLES_CAN_MANAGE = ("ADMIN", "MATERIAL_MANAGER")


class IoTTelemetrySerializer(serializers.ModelSerializer):
    class Meta:
        model = IoTTelemetry
        fields = ['id', 'metric_name', 'value', 'unit', 'status', 'timestamp']


class IoTUniversalDeviceSerializer(serializers.ModelSerializer):
    readings = serializers.SerializerMethodField()
    unacknowledged_alert_count = serializers.SerializerMethodField()

    class Meta:
        model = IoTUniversalDevice
        fields = '__all__'
        read_only_fields = ['id', 'device_token', 'last_seen', 'created_at']

    def validate_mapping_config(self, value):
        items = value.get('mappings', [value] if value else []) if isinstance(value, dict) else value
        if not isinstance(items, list) or not all(isinstance(m, dict) and m.get('value_path') for m in items):
            raise serializers.ValidationError("Every mapping needs a value_path.")
        if not all(isinstance(m.get('value_map', {}), dict) for m in items):
            raise serializers.ValidationError("value_map must be an object.")
        return value

    def validate_control_config(self, value):
        if not isinstance(value, dict) or not isinstance(value.get('commands', {}), dict) \
                or not all(isinstance(c, dict) for c in value.get('commands', {}).values()):
            raise serializers.ValidationError("Must be an object; each command is an object.")
        return value

    def validate_stream_config(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError("Must be an object.")
        if value.get('password') == MASK:
            old = (self.instance.stream_config or {}) if self.instance else {}
            value = {**value, 'password': old.get('password', '')}
        return value

    def get_readings(self, obj):
        rows = {}
        for row in obj.telemetry.all()[:50]:
            rows.setdefault(row.metric_name, row)
        return IoTTelemetrySerializer(rows.values(), many=True).data

    def get_unacknowledged_alert_count(self, obj):
        return obj.alerts.filter(is_acknowledged=False).count()

    def to_representation(self, obj):
        data = super().to_representation(obj)
        request = self.context.get('request')
        if not (request and request.user.is_authenticated and request.user.role in ROLES_CAN_MANAGE):
            data.pop('control_config', None)
            data.pop('stream_config', None)
        return data


class IoTUniversalAlertSerializer(serializers.ModelSerializer):
    device_name = serializers.CharField(source='device.name', read_only=True)
    device_code = serializers.CharField(source='device.device_code', read_only=True)

    class Meta:
        model = IoTUniversalAlert
        fields = '__all__'


class IoTAutomationRuleSerializer(serializers.ModelSerializer):
    condition_device_name = serializers.CharField(source='condition_device.name', read_only=True)
    action_target_device_name = serializers.CharField(
        source='action_target_device.name', read_only=True, default=None)

    class Meta:
        model = IoTAutomationRule
        fields = '__all__'
        read_only_fields = ['last_triggered']


class IoTCommandLogSerializer(serializers.ModelSerializer):
    device_name = serializers.CharField(source='device.name', read_only=True)

    class Meta:
        model = IoTCommandLog
        fields = '__all__'


class TelemetryIngestionSerializer(serializers.Serializer):
    device_code = serializers.CharField()
    token = serializers.CharField(required=False)

    def validate(self, attrs):
        attrs['token'] = attrs.get('token') or self.context['request'].headers.get('X-Device-Token')
        if not attrs['token']:
            raise serializers.ValidationError("token or X-Device-Token is required")
        return attrs 