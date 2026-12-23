#!/bin/bash
# Downloads the regional-language voices (about 70 MB each). Safe to run again. Pass language codes to pick some, e.g. ta te.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p assets/piper
BASE=https://huggingface.co/rhasspy/piper-voices/resolve/main
path() {
  case "$1" in
    ta) echo ta/ta_IN/google/medium/ta_IN-google-medium;; te) echo te/te_IN/padmavathi/medium/te_IN-padmavathi-medium;;
    kn) echo kn/kn_IN/google/medium/kn_IN-google-medium;; ml) echo ml/ml_IN/meera/medium/ml_IN-meera-medium;;
    mr) echo mr/mr_IN/google/medium/mr_IN-google-medium;; bn) echo bn/bn_BD/google/medium/bn_BD-google-medium;;
    gu) echo gu/gu_IN/google/medium/gu_IN-google-medium;; *) echo "Unknown language $1" >&2; return 1;;
  esac
}
for l in ${@:-ta te kn ml}; do
  p="$(path "$l")"; n="$(basename "$p")"
  for ext in onnx onnx.json; do
    [ -s "assets/piper/$n.$ext" ] || { curl -fL --retry 3 --silent --show-error -o "assets/piper/$n.$ext.part" "$BASE/$p.$ext" && mv "assets/piper/$n.$ext.part" "assets/piper/$n.$ext"; }
  done
  echo "voice ready: $l"
done
