#!/bin/bash
# Starts Boomerang on this computer. Press Ctrl+C to stop. Set SCOOPOS_DEMO=1 for sample data (pitch only).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f web/dist/index.html ] && [ -x backend/.venv/bin/python ] || { echo "Run scripts/setup.sh first."; exit 1; }
if curl -fs -m 2 http://localhost:8000/api/health >/dev/null; then echo "Already running: http://localhost:8000"; exit 0; fi
echo "Boomerang: http://localhost:8000"
cd backend
exec .venv/bin/python -m uvicorn scoopos.main:create_app --factory --host 127.0.0.1 --port 8000 --log-level warning
