import ipaddress
import requests
from requests.auth import HTTPDigestAuth, HTTPBasicAuth
from cryptography.fernet import Fernet
from django.conf import settings


# ---------------------------------------------------------------------------
# Credential encryption helpers
# ---------------------------------------------------------------------------

def _fernet():
    return Fernet(settings.CAMERA_CRED_KEY.encode())


def encrypt(value: str) -> str:
    return _fernet().encrypt(value.encode()).decode()


def decrypt(value: str) -> str:
    return _fernet().decrypt(value.encode()).decode()


# ---------------------------------------------------------------------------
# Network safety
# ---------------------------------------------------------------------------

def is_private_ip(ip: str) -> bool:
    """Only allow LAN addresses so the server can't be abused to reach random hosts."""
    try:
        addr = ipaddress.ip_address(ip)
        return addr.is_private and not addr.is_loopback
    except ValueError:
        return False


# ---------------------------------------------------------------------------
# One-shot GET (snapshots, config, health checks)
# ---------------------------------------------------------------------------

def camera_get(ip, username, password, path, timeout=5):
    """Dahua uses Digest auth. Fall back to Basic for old firmware."""
    url = f"http://{ip}{path}"
    r = requests.get(url, auth=HTTPDigestAuth(username, password), timeout=timeout)
    if r.status_code == 401:
        r.close()  # don't leak the first socket before retrying
        r = requests.get(url, auth=HTTPBasicAuth(username, password), timeout=timeout)
    return r


# ---------------------------------------------------------------------------
# Live MJPEG stream (used by the video_stream DRF action)
# ---------------------------------------------------------------------------

# Dahua MJPEG endpoints. subtype 0 = main (1080p, heavy), 1 = sub (VGA, light).
_MJPEG_PATH = "/cgi-bin/mjpg/video.cgi?channel={channel}&subtype={subtype}"


def camera_stream(ip, username, password, channel=1, subtype=1, connect_timeout=10):
    """
    Open a live MJPEG stream from a Dahua camera.

    Returns the raw ``requests.Response`` (opened with ``stream=True``) so the
    DRF view can wrap it in a ``StreamingHttpResponse`` and iterate
    ``iter_content()``. The caller MUST ``close()`` the response when done —
    otherwise the camera's TCP socket stays open until GC.

    Args:
        ip:              camera LAN IP (caller must have run ``is_private_ip``).
        username:        camera username.
        password:        camera password (decrypted plaintext).
        channel:         camera channel, usually ``1``.
        subtype:         ``0`` = main stream (1080p, ~4-8 Mbps),
                         ``1`` = sub-stream (~VGA, ~0.5-1 Mbps). Defaults to 1.
        connect_timeout: TCP connect timeout in seconds.

    Returns:
        ``requests.Response``. ``.status_code`` will be 200 on success, 401 if
        both Digest and Basic auth were rejected, or 5xx from the camera.

    Raises:
        ``requests.exceptions.RequestException`` if the camera is unreachable
        (connection refused / timeout / DNS failure).
    """
    url = f"http://{ip}" + _MJPEG_PATH.format(channel=channel, subtype=subtype)

    # IMPORTANT: read timeout MUST be None. An MJPEG stream stays open forever;
    # any finite read timeout will kill it mid-play. Only the *connect* phase
    # gets a deadline.
    timeout = (connect_timeout, None)

    r = requests.get(
        url,
        auth=HTTPDigestAuth(username, password),
        stream=True,
        timeout=timeout,
    )

    if r.status_code == 401:
        # Close before retrying — otherwise the first socket is leaked.
        r.close()
        r = requests.get(
            url,
            auth=HTTPBasicAuth(username, password),
            stream=True,
            timeout=timeout,
        )

    return r