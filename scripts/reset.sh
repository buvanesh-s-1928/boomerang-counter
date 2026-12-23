#!/bin/bash
# Puts the running demo back to its starting state. Deletes demo photos and alerts.
curl -fsS -X POST http://localhost:8000/api/demo/reset >/dev/null && echo "Demo reset." || { echo "ScoopOS is not running. Start it with scripts/start.sh"; exit 1; }
