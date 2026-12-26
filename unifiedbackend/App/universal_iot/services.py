import json
import logging
import math
import uuid
from datetime import timedelta

import paho.mqtt.client as mqtt
import requests
from django.conf import settings
from django.utils import timezone

from ..models import (
    IoTUniversalDevice as IoTDevice,
    IoTTelemetry,
    IoTUniversalAlert as IoTHardwareAlert,
    IoTAutomationRule,
    IoTCommandLog,
)

logger = logging.getLogger(__name__)
OPERATORS = {
    '>': lambda a, b: a > b,
    '<': lambda a, b: a < b,
    '==': lambda a, b: a == b,
    '>=': lambda a, b: a >= b,
}


def get_nested_value(data, path):
    for key in str(path).split('.'):
        if isinstance(data, dict):
            data = data.get(key)
        elif isinstance(data, list) and key.isdigit() and int(key) < len(data):
            data = data[int(key)]
        else:
            return None
    return data


def _safe_float(value):
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return number if math.isfinite(number) else None


def _safe_get_user_name(user):
    if user is None:
        return "SYSTEM"
    return getattr(user, 'full_name', None) or user.get_full_name() or user.get_username()


def _normalize_mappings(config):
    if isinstance(config, dict):
        config = config.get('mappings', [config]) if config else []
    return [m for m in config or [] if isinstance(m, dict)]


def _auto_mappings(data, path=""):
    if isinstance(data, (dict, list)):
        pairs = data.items() if isinstance(data, dict) else enumerate(data)
        return [m for k, v in pairs for m in _auto_mappings(v, f"{path}.{k}" if path else str(k))][:20]
    if path and isinstance(data, (int, float)):
        return [{"value_path": path, "metric_name": path[:100]}]
    return []


def process_telemetry(device_code, token, raw_payload, simulated=False):
    device = IoTDevice.objects.filter(device_code=device_code, device_token=token, is_active=True).first()
    if not device:
        raise ValueError("Invalid device code or token")

    ids, events = [], 0
    mappings = _normalize_mappings(device.mapping_config) or _auto_mappings(raw_payload)
    for m in mappings:
        raw = get_nested_value(raw_payload, m.get('value_path', 'value'))
        if m.get('kind') == 'event':
            if raw not in (None, "") and not simulated:
                wait = _safe_float(m.get('cooldown_seconds'))
                _alert_once(
                    device,
                    "INFO",
                    f"{m.get('metric_name') or m.get('value_path')}: {raw}",
                    f"{device.name} reported {raw}",
                    5 if wait is None else wait,
                )
                events += 1
            continue
        value_map = m.get('value_map') or {}
        value = _safe_float(value_map.get(str(raw).lower(), raw))
        if value is None:
            continue
        metric = m.get('metric_name') or m.get('value_path', 'value')
        low, high, critical = (_safe_float(m.get(k)) for k in ('threshold_min', 'threshold_max', 'critical_max'))
        status = "NORMAL"
        critical_min = _safe_float(m.get('critical_min'))
        if (critical is not None and value >= critical) or (critical_min is not None and value <= critical_min):
            status = "CRITICAL"
        elif (high is not None and value >= high) or (low is not None and value <= low):
            status = "WARNING"
        ids.append(IoTTelemetry.objects.create(
            device=device,
            metric_name=metric,
            value=value,
            unit=m.get('unit', ''),
            status=status,
        ).id)
        if status != "NORMAL":
            cooldown = _safe_float(m.get('cooldown_seconds'))
            _alert_once(
                device,
                status,
                f"{'[SIM] ' if simulated else ''}{metric} {status}",
                f"{device.name} reported {value:g}{m.get('unit', '')}.",
                300 if cooldown is None else cooldown,
            )
        if not simulated:
            _evaluate_automation_rules(device, metric, value)
    if not ids and not events:
        raise ValueError("No values matched this device's mapping_config")
    if not simulated:
        IoTDevice.objects.filter(pk=device.pk).update(last_seen=timezone.now())
    return {"status": "success", "telemetry_ids": ids}


def _alert_once(device, severity, title, message, cooldown):
    since = timezone.now() - timedelta(seconds=cooldown)
    if not IoTHardwareAlert.objects.filter(device=device, title=title[:255], timestamp__gte=since).exists():
        IoTHardwareAlert.objects.create(device=device, severity=severity, title=title[:255], message=message)


def _evaluate_automation_rules(device, metric, value):
    now = timezone.now()
    for rule in IoTAutomationRule.objects.filter(is_active=True, condition_device=device, condition_metric=metric):
        check = OPERATORS.get(rule.condition_operator)
        if not check or not check(value, rule.condition_value):
            continue
        if rule.last_triggered and (now - rule.last_triggered).total_seconds() < rule.cooldown_seconds:
            continue
        if not IoTAutomationRule.objects.filter(pk=rule.pk, last_triggered=rule.last_triggered).update(last_triggered=now):
            continue
        try:
            if rule.action_type == 'CREATE_ALERT':
                _alert_once(
                    device,
                    "CRITICAL",
                    f"Automation: {rule.name}",
                    f"{metric} is {value:g}",
                    rule.cooldown_seconds,
                )
            elif rule.action_target_device and rule.action_target_device.is_active:
                dispatch_command(
                    rule.action_target_device,
                    "AUTO_TRIGGER",
                    rule.action_payload or {},
                    "AUTOMATION_RULE",
                )
        except Exception:
            logger.exception("Automation rule %s failed", rule.pk)


def new_mqtt_client():
    client_id = f"mau-iot-{uuid.uuid4().hex[:8]}"
    if hasattr(mqtt, "CallbackAPIVersion"):
        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=client_id)
    else:
        client = mqtt.Client(client_id=client_id)
    if getattr(settings, 'MQTT_BROKER_USERNAME', None):
        client.username_pw_set(settings.MQTT_BROKER_USERNAME, getattr(settings, 'MQTT_BROKER_PASSWORD', None))
    if getattr(settings, 'MQTT_USE_TLS', False):
        client.tls_set(ca_certs=getattr(settings, 'MQTT_CA_CERT', None))
    return client


def _send(control, payload):
    protocol = str(control.get('protocol', '')).upper()
    if protocol == 'MQTT':
        client = new_mqtt_client()
        client.connect(settings.MQTT_BROKER_HOST, int(settings.MQTT_BROKER_PORT))
        client.loop_start()
        try:
            info = client.publish(control['topic'], json.dumps(payload), qos=1)
            info.wait_for_publish(timeout=5)
            if not info.is_published():
                raise TimeoutError("Broker did not confirm the message")
        finally:
            client.disconnect()
            client.loop_stop()
    elif protocol in ('HTTP', 'HTTP_WEBHOOK'):
        resp = requests.post(
            control['url'],
            json=payload,
            headers=control.get('headers') or {},
            timeout=10,
            allow_redirects=False,
        )
        resp.raise_for_status()
        if resp.status_code >= 300:
            raise ValueError("Redirect refused")
    else:
        raise ValueError(f"Unsupported control protocol: {protocol}")


def dispatch_command(device, command, payload, initiated_by):
    log = IoTCommandLog.objects.create(
        device=device,
        command=command,
        payload_sent=payload,
        initiated_by=initiated_by,
        status="PENDING",
    )
    try:
        _send(device.control_config or {}, payload)
        log.status, log.response_details = "SUCCESS", "Accepted by broker or endpoint"
    except Exception as exc:
        log.status, log.response_details = "FAILED", f"{type(exc).__name__}: {exc}"
        logger.exception("Command failed for %s", device.device_code)
    log.save()
    return log.status == "SUCCESS"