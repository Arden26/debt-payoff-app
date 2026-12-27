#!/bin/bash
# Tests the "On this iPhone" AI on this Mac with made-up data (scripts/apple-ai/trial.mjs).
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT="${TMPDIR:-/tmp}/financeos-apple-ai"
mkdir -p "$OUT"
nice -n 10 swiftc -O ios/App/App/AppleAIEngine.swift scripts/apple-ai/main.swift -o "$OUT/engine"
nice -n 10 npx vite-node scripts/apple-ai/trial.mjs "$OUT/engine" "$@"
