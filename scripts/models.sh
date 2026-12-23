#!/bin/bash
# Downloads the voice models once, so the shop never needs the internet to talk. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p assets/tts assets/vad assets/ort/vad assets/stt
for f in kokoro-v1.0.int8.onnx voices-v1.0.bin; do
  [ -s "assets/tts/$f" ] || curl -fL --retry 3 --silent --show-error -o "assets/tts/$f.part" "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/$f" && mv -f "assets/tts/$f.part" "assets/tts/$f" 2>/dev/null || true
done
# Silence detector used in the browser, and its runtime
cp web/node_modules/@ricky0123/vad-web/dist/silero_vad_v5.onnx web/node_modules/@ricky0123/vad-web/dist/vad.worklet.bundle.min.js assets/vad/
cp web/node_modules/@ricky0123/vad-web/node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.{mjs,wasm} assets/ort/vad/
# Speech recognition model (about 140 MB)
(cd backend && uv run python -c "from scoopos.speech import download; download()")
[ "${SCOOPOS_REGIONAL:-1}" = "1" ] && bash scripts/voices_regional.sh ta te kn ml
echo "Voice models ready."
