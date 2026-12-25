#!/bin/bash
# One-time setup on the Raspberry Pi. Needs internet. Safe to run again.
#   bash scripts/setup-pi.sh
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(uname -m)" = aarch64 ] || { echo "This needs the 64-bit Raspberry Pi OS."; exit 1; }
[ -d web/dist ] || { echo "web/dist is missing. On the laptop run scripts/send-to-pi.ps1 first."; exit 1; }

echo "1/4 Tools"
sudo apt-get install -y -qq python3-venv python3-opencv python3-numpy v4l-utils curl chromium wlr-randr
echo "2/4 The counter"
[ -d .venv ] || python3 -m venv --system-site-packages .venv
.venv/bin/pip install -q -e "server[voice]"
echo "3/4 Speech (about 140 MB)"
.venv/bin/python -c "from faster_whisper import WhisperModel; from boomerang.voice import MODEL; WhisperModel(MODEL, device='cpu', compute_type='int8', download_root='models')"
echo "4/4 Link for phones"
mkdir -p bin
[ -x bin/cloudflared ] || { curl -fsSL -o bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64 && chmod +x bin/cloudflared; }

mkdir -p ~/.config/autostart
cat > ~/.config/autostart/boomerang.desktop <<D
[Desktop Entry]
Type=Application
Name=Boomerang
Exec=bash "$PWD/scripts/start.sh"
D
echo "Done. It starts by itself after a reboot, or now with:  bash scripts/start.sh"
[ -f scale/weight_config.json ] || echo "Next, show it the scale:  cd scale && ../.venv/bin/python weight_reader.py --setup"
