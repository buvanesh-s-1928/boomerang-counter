#!/bin/bash
# Opens the customer kiosk full-screen in Chrome with the microphone pre-allowed. Needs Boomerang running.
URL="${1:-http://localhost:8000/kiosk}"
curl -fs -m 3 http://localhost:8000/api/health >/dev/null || { echo "Start Boomerang first: scripts/start.sh"; exit 1; }
if [ "$(uname)" = Darwin ]; then CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; else CHROME="$(command -v google-chrome || command -v chromium || true)"; fi
[ -x "$CHROME" ] || { echo "Install Google Chrome first."; exit 1; }
exec "$CHROME" --user-data-dir="$HOME/.boomerang-kiosk" --kiosk --autoplay-policy=no-user-gesture-required --use-fake-ui-for-media-stream --no-first-run "$URL"
