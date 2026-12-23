#!/bin/bash
# One-time setup. Needs internet. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/.."
for tool in uv npm curl; do command -v "$tool" >/dev/null || { echo "Please install $tool first."; exit 1; }; done
(cd backend && uv sync -q --python 3.12)
cd web
npm ci --no-audit --no-fund --silent
mkdir -p public/mediapipe/wasm
cp node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.* public/mediapipe/wasm/
[ -s public/mediapipe/detector.tflite ] || curl -fsSL -o public/mediapipe/detector.tflite https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite2/float16/1/efficientdet_lite2.tflite
npm run build
cd ..
bash scripts/models.sh
cd web
# Build tools are no longer needed; run this script again to rebuild.
[ "${KEEP_NODE_MODULES:-}" = 1 ] || rm -rf node_modules
echo "Ready. Start with: scripts/start.sh"
