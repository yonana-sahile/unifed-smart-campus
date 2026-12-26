import json
import logging

from django.conf import settings
from django.db import close_old_connections

from .services import new_mqtt_client, process_telemetry

logger = logging.getLogger(__name__)


def run():
    prefix = getattr(settings, 'MQTT_TOPIC_PREFIX', 'mau/campus/').rstrip('/') + '/'
    topic = prefix + '+/telemetry'

    def on_connect(client, userdata, flags, reason_code, properties=None):
        if reason_code != 0:
            logger.error("MQTT refused: %s", reason_code)
            return
        client.subscribe(topic, qos=1)
        logger.info("Subscribed to %s", topic)

    def on_message(client, userdata, msg):
        close_old_connections()
        try:
            data = json.loads(msg.payload)
            token = data.pop('token')
            data.pop('device_code', None)
            code = msg.topic[len(prefix):].split('/')[0]
            process_telemetry(code, token, data)
        except Exception as exc:
            logger.warning("Rejected message on %s: %s: %s", msg.topic, type(exc).__name__, exc)

    client = new_mqtt_client()
    client.on_connect, client.on_message = on_connect, on_message
    client.reconnect_delay_set(min_delay=1, max_delay=60)
    client.connect_async(settings.MQTT_BROKER_HOST, int(settings.MQTT_BROKER_PORT))
    client.loop_forever(retry_first_connection=True)