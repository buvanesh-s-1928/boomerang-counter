#!/bin/bash
# Starts everything on the Raspberry Pi: the counter, the scale reader, the link for phones, and both screens.
cd "$(dirname "$0")/.."
[ -n "${BOOMERANG_GROUP:-}" ] || BOOMERANG_GROUP=1 exec setsid -w bash "$PWD/scripts/start.sh"   # its own group, so stopping it stops only this
mkdir -p data
exec 9>data/.running; flock -n 9 || { echo "Boomerang is already running."; exit 0; }
trap 'trap - EXIT; kill 0' EXIT INT TERM
PY="$PWD/.venv/bin/python"
again() { while true; do "$@" 9>&-; sleep 3; done; }      # start it again if it ever stops

again "$PY" -m boomerang >>data/counter.log 2>&1 &
until curl -fs http://127.0.0.1:8000/api/health >/dev/null; do sleep .5; done
[ -f scale/weight_config.json ] && again "$PY" scale/weight_reader.py --post >>data/scale.log 2>&1 &
again "$PY" scripts/link.py >>data/link.log 2>&1 &

BROWSER=$(command -v chromium || command -v chromium-browser)
screen() {   # name, address, left edge. X11 mode, because a Wayland window can't choose its monitor
  again "$BROWSER" --ozone-platform=x11 --user-data-dir="$HOME/.config/boomerang-$1" --kiosk --auto-accept-camera-and-microphone-capture --app="http://localhost:8000$2" \
    --window-position="$3,0" --noerrdialogs --disable-session-crashed-bubble --no-first-run --password-store=basic >/dev/null 2>&1 &
}
# The staff screen is the left monitor. The customer's is the one to its right.
RIGHT=$(wlr-randr 2>/dev/null | awk '/Position:/{split($2,p,",");if(p[1]>m)m=p[1]}END{print m+0}')
screen staff / 0
[ "$RIGHT" -gt 0 ] && screen customer /customer "$RIGHT"
wait
