from django.urls import path, include
from rest_framework.routers import DefaultRouter

from . import views
from .gateway_api import GatewayConfigView
from .adapters import AdapterStatusView

router = DefaultRouter()
router.register(r'devices', views.IoTUniversalDeviceViewSet, basename='universal-iot-devices')
router.register(r'alerts', views.IoTUniversalAlertViewSet, basename='universal-iot-alerts')
router.register(r'rules', views.IoTAutomationRuleViewSet, basename='universal-iot-rules')
router.register(r'command-logs', views.IoTCommandLogViewSet, basename='universal-iot-command-logs')

urlpatterns = [
    path('', include(router.urls)),
    path('gateway/config/', GatewayConfigView.as_view(), name='universal-iot-gateway-config'),
    path('adapters/', AdapterStatusView.as_view(), name='universal-iot-adapters'),
    path('telemetry/', views.TelemetryIngestionView.as_view(), name='universal-iot-telemetry'),
    path('simulation/toggle/', views.SimulationToggleView.as_view(), name='universal-iot-simulation-toggle'),
]