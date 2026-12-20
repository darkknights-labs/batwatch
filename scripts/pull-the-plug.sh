#!/usr/bin/env bash
set -euo pipefail

echo "Starting redblue-night-shift..."
npm start &
PID=$!
sleep 2

echo "Pulling the plug (SIGKILL PID $PID)..."
kill -9 "$PID" || true
wait "$PID" 2>/dev/null || true

echo "Restarting redblue-night-shift to verify resume from ledger..."
npm start
