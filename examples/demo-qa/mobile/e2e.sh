#!/usr/bin/env bash
# Runs the customer app's suites on the emulator that is already up: starts an Appium server, waits
# for it, runs the suites, which start the demo API, and stops the server. CI runs it inside
# reactivecircus/android-emulator-runner; locally, start an emulator and run it the same way.
# Arguments go to Vitest: `e2e.sh basket` runs one suite.
set -euo pipefail
cd "$(dirname "$0")/.."

# The filter keeps what the suites type, passwords among it, out of the log CI uploads.
appium --port 4723 --log-level info --log-filters ../../scripts/appium-log-filters.json \
  > appium.log 2>&1 &
appium_pid=$!
trap 'kill "$appium_pid" 2>/dev/null || true' EXIT

for _ in $(seq 1 60); do
  if curl -sf http://127.0.0.1:4723/status > /dev/null; then break; fi
  sleep 1
done
curl -sf http://127.0.0.1:4723/status > /dev/null || { echo "Appium did not start"; cat appium.log; exit 1; }

pnpm run qa:mobile "$@"
