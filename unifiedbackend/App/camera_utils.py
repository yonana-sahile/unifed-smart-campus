import ipaddress
import requests
from requests.auth import HTTPDigestAuth, HTTPBasicAuth
from cryptography.fernet import Fernet
from django.conf import settings


def _fernet():
    return Fernet(settings.CAMERA_CRED_KEY.encode())


def encrypt(value: str) -> str:
    return _fernet().encrypt(value.encode()).decode()


def decrypt(value: str) -> str:
    return _fernet().decrypt(value.encode()).decode()


def is_private_ip(ip: str) -> bool:
    """Only allow LAN addresses so the server can't be abused to reach random hosts."""
    try:
        addr = ipaddress.ip_address(ip)
        return addr.is_private and not addr.is_loopback
    except ValueError:
        return False


def camera_get(ip, username, password, path, timeout=5):
    """Dahua uses Digest auth. Fall back to Basic for old firmware."""
    url = f"http://{ip}{path}"
    r = requests.get(url, auth=HTTPDigestAuth(username, password), timeout=timeout)
    if r.status_code == 401:
        r = requests.get(url, auth=HTTPBasicAuth(username, password), timeout=timeout)
    return r