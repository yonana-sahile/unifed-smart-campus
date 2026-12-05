# unifiedbackend/settings.py

import os
from pathlib import Path
from datetime import timedelta
import dj_database_url
from dotenv import load_dotenv
from django.core.exceptions import ImproperlyConfigured
from django.core.management.utils import get_random_secret_key
from corsheaders.defaults import default_headers  # ✅ ADDED

load_dotenv()
import cloudinary

cloudinary.config(
    cloud_name=os.getenv('CLOUDINARY_CLOUD_NAME'),
    api_key=os.getenv('CLOUDINARY_API_KEY'),
    api_secret=os.getenv('CLOUDINARY_API_SECRET'),
    secure=True,
)

BASE_DIR = Path(__file__).resolve().parent.parent

DEBUG = os.getenv('DEBUG', 'False').lower() == 'true'
SECRET_KEY = os.getenv('SECRET_KEY')
if not SECRET_KEY:
    if not DEBUG:
        raise ImproperlyConfigured('SECRET_KEY must be configured when DEBUG is disabled.')
    SECRET_KEY = get_random_secret_key()
# ==============================================================================
# JAAS (JITSI AS A SERVICE) CONFIGURATION
# ==============================================================================

JAAS_APP_ID = os.getenv(
    'JAAS_APP_ID',
    'vpaas-magic-cookie-ef8460b035634e9eb0faebf872b10662'
)

JAAS_API_KEY_ID = os.getenv(
    'JAAS_API_KEY_ID',
    'vpaas-magic-cookie-ef8460b035634e9eb0faebf872b10662/41f52d'
)

JAAS_PRIVATE_KEY_PATH = os.getenv(
    'JAAS_PRIVATE_KEY_PATH',
    r'C:\Users\A\jaas-keys\jaas_private.pk'
)

JAAS_TOKEN_TTL_SECONDS = 3600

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
TRUSTED_PROXY_IPS = os.getenv('TRUSTED_PROXY_IPS', '')

REDIS_URL = os.getenv('REDIS_URL', '').strip()
if not DEBUG and not REDIS_URL:
    raise ImproperlyConfigured(
        'REDIS_URL must be configured for shared OTP throttling when DEBUG is disabled.'
    )

CACHES = {
    'default': (
        {
            'BACKEND': 'django_redis.cache.RedisCache',
            'LOCATION': REDIS_URL,
            'OPTIONS': {'CLIENT_CLASS': 'django_redis.client.DefaultClient'},
        }
        if REDIS_URL
        else {
            'BACKEND': 'django.core.cache.backends.locmem.LocMemCache',
            'LOCATION': 'unified-smart-campus-local',
        }
    )
}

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

local_database_url = (
    f"postgresql://{os.getenv('DB_USER', 'postgres')}:"
    f"{os.getenv('DB_PASSWORD', '')}@"
    f"{os.getenv('DB_HOST', '127.0.0.1')}:"
    f"{db_port}/"
    f"{os.getenv('DB_NAME', 'smartcampus_db')}"
)

DATABASES = {
    'default': dj_database_url.config(
        default=local_database_url,
        conn_max_age=0,
        conn_health_checks=True,
        ssl_require=False,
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

# ✅ ADDED: Allow custom headers (X-API-Key) for external integrations
CORS_ALLOW_HEADERS = list(default_headers) + [
    'x-api-key',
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
# EMAIL CONFIGURATION
# ==============================================================================
EMAIL_HOST = os.getenv('EMAIL_HOST', 'smtp.gmail.com')
EMAIL_PORT = int(os.getenv('EMAIL_PORT', '465'))
EMAIL_USE_TLS = os.getenv('EMAIL_USE_TLS', 'False').lower() == 'true'
EMAIL_USE_SSL = os.getenv('EMAIL_USE_SSL', 'True').lower() == 'true'
EMAIL_HOST_USER = os.getenv('EMAIL_HOST_USER', '')
EMAIL_HOST_PASSWORD = os.getenv('EMAIL_HOST_PASSWORD', '')
_EMAIL_CREDENTIALS_CONFIGURED = bool(EMAIL_HOST_USER and EMAIL_HOST_PASSWORD)

if not DEBUG and not _EMAIL_CREDENTIALS_CONFIGURED:
    raise ImproperlyConfigured(
        'EMAIL_HOST_USER and EMAIL_HOST_PASSWORD must be configured when DEBUG is disabled.'
    )

EMAIL_BACKEND = os.getenv(
    'EMAIL_BACKEND',
    'django.core.mail.backends.smtp.EmailBackend'
    if _EMAIL_CREDENTIALS_CONFIGURED
    else 'django.core.mail.backends.locmem.EmailBackend',
)
DEFAULT_FROM_EMAIL = os.getenv(
    'DEFAULT_FROM_EMAIL',
    f'Unified Smart Campus <{EMAIL_HOST_USER}>' if EMAIL_HOST_USER else 'noreply@localhost',
)
ADMINS = [
    ('Campus Admin', email.strip())
    for email in os.getenv('DJANGO_ADMIN_EMAILS', '').split(',')
    if email.strip()
]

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