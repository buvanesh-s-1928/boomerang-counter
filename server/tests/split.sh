#!/bin/bash
# Runs the tests in three parts at the same time.   bash server/tests/split.sh [python]
cd "$(dirname "$0")/.."; PY=${1:-python}; mapfile -t T < <("$PY" -m pytest --collect-only -q tests | grep '::' | tr -d '\r' | sed 's/\[.*//' | sort -u)
bad=0; for k in 0 1 2; do L=(); for i in "${!T[@]}"; do (( i % 3 == k )) && L+=("${T[$i]}"); done; "$PY" -m pytest -q -p no:cacheprovider "${L[@]}" 2>&1 | grep -v Warning | tail -${LINES_OUT:-14} & P[$k]=$!; done
for p in "${P[@]}"; do wait $p || bad=1; done; exit $bad
