import json
import os
import shutil
import subprocess
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse

BASE_API = os.getenv("IOT_API_BASE", "http://127.0.0.1:8000")
CONFIG_URL = os.getenv("IOT_GATEWAY_CONFIG_URL", f"{BASE_API}/api/iot/universal/gateway/config/")
TELEMETRY_URL = os.getenv("IOT_TELEMETRY_URL", f"{BASE_API}/api/iot/universal/telemetry/")
GATEWAY_KEY = os.getenv("IOT_GATEWAY_KEY", "")

SYNC_INTERVAL = int(os.getenv("IOT_SYNC_INTERVAL", "20"))
DEFAULT_TELEMETRY_INTERVAL = int(os.getenv("IOT_TELEMETRY_INTERVAL", "10"))

LISTEN_HOST = os.getenv("IOT_GATEWAY_HOST", "127.0.0.1")
LISTEN_PORT = int(os.getenv("IOT_GATEWAY_PORT", "5000"))

SOUND_ENABLED = os.getenv("IOT_SOUND_ENABLED", "1").strip().lower() not in ("0", "false", "no", "off")
SOUND_COOLDOWN = float(os.getenv("IOT_SOUND_COOLDOWN", "2.0"))

LOCK = threading.Lock()
SOUND_LOCK = threading.Lock()
LAST_SOUND_TS = 0.0
DEVICES = {}
PATH_TO_DEVICE = {}
WORKERS_STARTED = set()


def _stop_audio_async():
    def _runner():
        for cmd in ("pkill", "killall"):
            if shutil.which(cmd):
                args = [cmd, "-f", "espeak"] if cmd == "pkill" else ["-q", "espeak"]
                try:
                    subprocess.run(
                        args,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        timeout=3,
                        check=False,
                    )
                    break
                except Exception:
                    pass

    threading.Thread(target=_runner, daemon=True).start()


def _play_audio_async(message: str, alarm_tone: bool = False):
    if not SOUND_ENABLED:
        return

    global LAST_SOUND_TS
    now = time.monotonic()
    with SOUND_LOCK:
        if now - LAST_SOUND_TS < SOUND_COOLDOWN:
            return
        LAST_SOUND_TS = now

    def _runner():
        try:
            if shutil.which("espeak"):
                subprocess.run(
                    ["espeak", "-s", "165", "-a", "200", message],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    timeout=10,
                    check=False,
                )
            elif shutil.which("spd-say"):
                subprocess.run(
                    ["spd-say", message],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    timeout=10,
                    check=False,
                )

            if alarm_tone and shutil.which("aplay"):
                sample_wav = "/usr/share/sounds/alsa/Front_Center.wav"
                if os.path.exists(sample_wav):
                    subprocess.run(
                        ["aplay", "-q", sample_wav],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        timeout=5,
                        check=False,
                    )
        except Exception as exc:
            print(f"[AUDIO] Playback error: {exc}")

    threading.Thread(target=_runner, daemon=True).start()


def _http_json(method: str, url: str, headers: dict, payload: dict | None = None, timeout: int = 5):
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req_headers = {"Content-Type": "application/json", **headers}
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8")
        return resp.status, (json.loads(raw) if raw else {})


def _extract_control_path(item: dict) -> str:
    for key in ("control_path", "path"):
        val = item.get(key)
        if isinstance(val, str) and val.strip():
            return val if val.startswith("/") else f"/{val}"
    url = item.get("control_url") or item.get("webhook_url") or ""
    if url:
        parsed = urlparse(url)
        if parsed.path:
            return parsed.path
    code = item.get("device_code", "device").lower()
    return f"/{code}"


def sync_devices_from_backend():
    if not GATEWAY_KEY:
        print("[SYNC] Missing IOT_GATEWAY_KEY env var; skipping sync.")
        return

    try:
        _, items = _http_json("GET", CONFIG_URL, {"X-Gateway-Key": GATEWAY_KEY})
    except Exception as exc:
        print(f"[SYNC] Failed to fetch config: {exc}")
        return

    if not isinstance(items, list):
        print(f"[SYNC] Unexpected config response: {type(items)}")
        return

    new_path_map = {}
    with LOCK:
        active_codes = set()
        for item in items:
            code = item.get("device_code")
            token = item.get("token")
            if not code or not token:
                continue

            active_codes.add(code)
            ctrl_path = _extract_control_path(item)
            new_path_map[ctrl_path] = code

            prev = DEVICES.get(code, {})
            state = dict(prev.get("state") or item.get("default_state") or {})
            if not state:
                state = {
                    "status": "online",
                    "smoke_ppm": 12.0,
                    "temp_c": 26.0,
                    "battery": 95,
                    "siren_on": 0,
                }

            DEVICES[code] = {
                "device_code": code,
                "token": token,
                "type": item.get("type", "http_json"),
                "control_path": ctrl_path,
                "interval": int(item.get("interval", DEFAULT_TELEMETRY_INTERVAL)),
                "state": state,
            }

        for stale in [c for c in DEVICES if c not in active_codes]:
            del DEVICES[stale]

        PATH_TO_DEVICE.clear()
        PATH_TO_DEVICE.update(new_path_map)

    print(f"[SYNC] Active devices ({len(DEVICES)}): {list(DEVICES.keys())} | routes={list(PATH_TO_DEVICE.keys())}")


def apply_command(device_code: str, data: dict) -> tuple[dict, str | None, bool, bool]:
    state = DEVICES[device_code]["state"]
    cmd = str(data.get("command", "")).strip().lower()
    audio_msg = None
    alarm_tone = False
    stop_audio = False

    if cmd in ("1", "on", "sound_siren", "siren_on"):
        state["siren_on"] = 1
        audio_msg = f"Warning! Fire siren activated on {device_code}"
        alarm_tone = True
    elif cmd in ("0", "off", "stop_siren", "siren_off"):
        state["siren_on"] = 0
        stop_audio = True
    elif cmd in ("lock", "lock_door"):
        state["door_locked"] = 1
        audio_msg = f"Door locked on {device_code}"
    elif cmd in ("unlock", "unlock_door"):
        state["door_locked"] = 0
        audio_msg = f"Door unlocked on {device_code}"
    elif cmd in ("pump_on", "turn_on"):
        state["pump_on"] = 1
        audio_msg = f"Pump turned on for {device_code}"
    elif cmd in ("pump_off", "turn_off"):
        state["pump_on"] = 0
        audio_msg = f"Pump turned off for {device_code}"

    for k, v in data.items():
        if k != "command":
            state[k] = v

    if audio_msg is None and not stop_audio and state.get("siren_on") == 1 and "siren_on" in data:
        audio_msg = f"Warning! Fire siren activated on {device_code}"
        alarm_tone = True
    elif "siren_on" in data and data.get("siren_on") in (0, False, "0", "false"):
        stop_audio = True

    return dict(state), audio_msg, alarm_tone, stop_audio


class GatewayControlHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        with LOCK:
            device_code = PATH_TO_DEVICE.get(self.path)

        if not device_code:
            self.send_response(404)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"error": "unknown device route"}).encode("utf-8"))
            return

        length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(length).decode("utf-8") if length else "{}"
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            data = {}

        with LOCK:
            updated, audio_msg, alarm_tone, stop_audio = apply_command(device_code, data)

        if stop_audio:
            _stop_audio_async()
        elif audio_msg:
            _play_audio_async(audio_msg, alarm_tone=alarm_tone)

        print(f"[CONTROL] {device_code} ({self.path}) <- {data} => {updated}")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"status": "ok", "device_code": device_code, "state": updated}).encode("utf-8"))

    def log_message(self, format, *args):
        return


def telemetry_loop(device_code: str):
    while True:
        with LOCK:
            cfg = DEVICES.get(device_code)
            if not cfg:
                return
            token = cfg["token"]
            interval = cfg["interval"]
            payload = {"device_code": device_code, **cfg["state"]}

        try:
            status, body = _http_json("POST", TELEMETRY_URL, {"X-Device-Token": token}, payload)
            print(f"[TELEMETRY] {device_code} -> HTTP {status} {body}")
        except Exception as exc:
            print(f"[TELEMETRY] {device_code} -> Error: {exc}")

        time.sleep(interval)


def sync_loop():
    while True:
        sync_devices_from_backend()
        with LOCK:
            codes = list(DEVICES.keys())
        for code in codes:
            if code not in WORKERS_STARTED:
                WORKERS_STARTED.add(code)
                threading.Thread(target=telemetry_loop, args=(code,), daemon=True).start()
        time.sleep(SYNC_INTERVAL)


def run_control_server():
    server = HTTPServer((LISTEN_HOST, LISTEN_PORT), GatewayControlHandler)
    print(f"[GATEWAY] Control server listening on http://{LISTEN_HOST}:{LISTEN_PORT}")
    server.serve_forever()


if __name__ == "__main__":
    threading.Thread(target=run_control_server, daemon=True).start()
    sync_loop()