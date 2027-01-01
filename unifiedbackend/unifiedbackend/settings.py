# unifiedbackend/settings.py

import os
from pathlib import Path
from datetime import timedelta
import dj_database_url
from dotenv import load_dotenv
from corsheaders.defaults import default_headers  # ✅ ADDED

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.getenv('SECRET_KEY', 'django-insecure-change-me')
DEBUG = os.getenv('DEBUG', 'False').lower() == 'true'

ALLOWED_HOSTS = [
    'unifed-smart-campus.onrender.com',
    '.onrender.com',
    'localhost',
    '127.0.0.1',
    '*',
]

EXTRA_ALLOWED_HOSTS = os.getenv('DJANGO_ALLOWED_HOSTS', '')
if EXTRA_ALLOWED_HOSTS:
    ALLOWED_HOSTS.extend([host.strip() for host in EXTRA_ALLOWED_HOSTS.split(',') if host.strip()])

SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'rest_framework',
    'rest_framework_simplejwt',
    'corsheaders',
    'django_filters',
    'drf_yasg',
    'App',
]

MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'unifiedbackend.diagnostic_middleware.AdminErrorDiagnosticMiddleware',
    'corsheaders.middleware.CorsMiddleware',
    'whitenoise.middleware.WhiteNoiseMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'unifiedbackend.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'unifiedbackend.wsgi.application'

# Database configuration
db_port = os.getenv('DB_PORT', '5432')

if db_port == '3306':
    db_port = '5432'

local_database_url = os.getenv(
    'DATABASE_URL',
    f"postgresql://{os.getenv('DB_USER', 'postgres')}:"
    f"{os.getenv('DB_PASSWORD', 'tadesse')}@"
    f"{os.getenv('DB_HOST', '127.0.0.1')}:"
    f"{db_port}/"
    f"{os.getenv('DB_NAME', 'smartcampus_db')}"
)

DATABASES = {
    'default': dj_database_url.config(
        default=local_database_url,
        conn_max_age=0,            # ✅ Close after each request
        conn_health_checks=True,
        ssl_require=bool(os.getenv('DATABASE_URL'))
    )
}

if not os.getenv('DATABASE_URL'):
    DATABASES['default']['OPTIONS'] = {'sslmode': 'disable'}


AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator'},
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator'},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]

LANGUAGE_CODE = 'en-us'
TIME_ZONE = 'Africa/Addis_Ababa'
USE_I18N = True
USE_TZ = True

STATIC_URL = 'static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'
STATICFILES_STORAGE = 'django.contrib.staticfiles.storage.StaticFilesStorage'

MEDIA_URL = '/media/'
MEDIA_ROOT = BASE_DIR / 'media'

DATA_UPLOAD_MAX_MEMORY_SIZE = 50 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 50 * 1024 * 1024

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

CORS_ALLOW_ALL_ORIGINS = False
CORS_ALLOW_CREDENTIALS = True
CORS_ALLOWED_ORIGINS = [
    "http://localhost:5173",
    "http://localhost:3000",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:3000",
    "http://frontend:5173",
    "https://unifed-smart-campus.onrender.com",
    "https://unifed-smart-campus-2.onrender.com",
    "https://unifed-smart-campus.vercel.app",
    "https://unified-smart-campus.vercel.app",
    "https://unified-smart-campus-frontend.vercel.app",
]

EXTRA_CORS_ORIGINS = os.getenv('CORS_ALLOWED_ORIGINS', '')
if EXTRA_CORS_ORIGINS:
    CORS_ALLOWED_ORIGINS.extend([origin.strip() for origin in EXTRA_CORS_ORIGINS.split(',') if origin.strip()])

# ✅ ADDED: Allow custom headers (X-API-Key, gateway/device headers) for external integrations
CORS_ALLOW_HEADERS = list(default_headers) + [
    'x-api-key',
    'x-gateway-key',
    'x-device-token',
]

CSRF_TRUSTED_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://frontend:5173",
    "https://unifed-smart-campus.onrender.com",
    "https://unifed-smart-campus-2.onrender.com",
    "https://*.onrender.com",
    "https://*.vercel.app",
]

REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': (
        'rest_framework_simplejwt.authentication.JWTAuthentication',
    ),
    'DEFAULT_PERMISSION_CLASSES': [
        'rest_framework.permissions.AllowAny',
    ],
    'DEFAULT_FILTER_BACKENDS': [
        'django_filters.rest_framework.DjangoFilterBackend',
    ],
    'DEFAULT_PAGINATION_CLASS': 'rest_framework.pagination.PageNumberPagination',
    'PAGE_SIZE': 100,
    'DATETIME_FORMAT': '%Y-%m-%dT%H:%M:%S.%fZ',
}

SIMPLE_JWT = {
    'ACCESS_TOKEN_LIFETIME': timedelta(days=1),
    'REFRESH_TOKEN_LIFETIME': timedelta(days=7),
    'ROTATE_REFRESH_TOKENS': True,
    'BLACKLIST_AFTER_ROTATION': True,
    'ALGORITHM': 'HS256',
    'SIGNING_KEY': SECRET_KEY,
    'VERIFYING_KEY': None,
    'AUTH_HEADER_TYPES': ('Bearer',),
    'USER_ID_FIELD': 'id',
    'USER_ID_CLAIM': 'user_id',
    'AUTH_TOKEN_CLASSES': ('rest_framework_simplejwt.tokens.AccessToken',),
    'TOKEN_TYPE_CLAIM': 'token_type',
}

AUTH_USER_MODEL = 'App.User'

# ==============================================================================
# EMAIL CONFIGURATION (Real Gmail SMTP)
# ==============================================================================
EMAIL_BACKEND = 'django.core.mail.backends.smtp.EmailBackend'
EMAIL_HOST = 'smtp.gmail.com'
EMAIL_PORT = 465               # 👈 Changed from 587 to 465
EMAIL_USE_TLS = False          # 👈 Must be False
EMAIL_USE_SSL = True           # 👈 Must be True for port 465

# 👇 CHANGE THIS to your real Gmail address
EMAIL_HOST_USER = 'tadessemersha2025@gmail.com'

# 👇 CHANGE THIS to the 16-letter App Password (remove spaces)
EMAIL_HOST_PASSWORD = 'ndqwmouekpymgchv'

DEFAULT_FROM_EMAIL = f'Unified Smart Campus <{EMAIL_HOST_USER}>'
ADMINS = [('Tadesse', 'tadessemersha2025@gmail.com')]

LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'handlers': {
        'console': {
            'class': 'logging.StreamHandler',
        },
        'mail_admins': {
            'class': 'django.utils.log.AdminEmailHandler',
            'level': 'ERROR',
        },
    },
    'loggers': {
        'django.request': {
            'handlers': ['console', 'mail_admins'],
            'level': 'ERROR',
            'propagate': False,
        },
        'django.security': {
            'handlers': ['console'],
            'level': 'WARNING',
            'propagate': False,
        },
    },
}

CAMERA_CRED_KEY = os.environ["CAMERA_CRED_KEY"]

IOT_GATEWAY_KEY = os.getenv('IOT_GATEWAY_KEY', '')

MQTT_BROKER_HOST = os.getenv('MQTT_BROKER_HOST', '127.0.0.1')
MQTT_BROKER_PORT = int(os.getenv('MQTT_BROKER_PORT', '1883'))
MQTT_BROKER_USERNAME = os.getenv('MQTT_BROKER_USERNAME', '')
MQTT_BROKER_PASSWORD = os.getenv('MQTT_BROKER_PASSWORD', '')
MQTT_TOPIC_PREFIX = os.getenv('MQTT_TOPIC_PREFIX', 'mau/campus/')
MQTT_USE_TLS = os.getenv('MQTT_USE_TLS', 'false').lower() == 'true'
MQTT_CA_CERT = os.getenv('MQTT_CA_CERT') or None

# Optional RTSP relay URL used by the adapters health check
RTSP_RELAY_URL = os.getenv('RTSP_RELAY_URL') or None