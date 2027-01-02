#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export GATEWAY_HOST="${GATEWAY_HOST:-0.0.0.0}"
export GATEWAY_PORT="${GATEWAY_PORT:-5000}"

IP=$(ip -4 addr show | grep -oE 'inet (192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)[0-9]+' | awk '{print $2}' | head -n 1 || true)
echo "=================================================="
echo "Open on Tecno Spark Go 2020 (Chrome):"
echo "  http://${IP:-<PC_IP>}:${GATEWAY_PORT}/siren-phone"
echo "=================================================="
exec python3 gateway_server.py
