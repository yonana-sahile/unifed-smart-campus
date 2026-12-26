from django.core.management.base import BaseCommand

from App.universal_iot.mqtt_bridge import run


class Command(BaseCommand):
    help = "Run the MQTT telemetry bridge."

    def handle(self, *args, **options):
        try:
            run()
        except KeyboardInterrupt:
            self.stdout.write("Bridge stopped.")