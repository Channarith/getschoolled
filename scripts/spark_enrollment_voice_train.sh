#!/usr/bin/env bash
# Pull consented enrollment recordings from Vultr onto this machine and, with
# --start, run the Spark voice job from them. See spark_enrollment_voice_train.py.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PYTHONPATH="$ROOT:$ROOT/packages/shared/src${PYTHONPATH:+:$PYTHONPATH}"
exec python3 "$ROOT/scripts/spark_enrollment_voice_train.py" "$@"
