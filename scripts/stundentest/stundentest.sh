#!/usr/bin/env bash
# Synthetischer Stundentest: bündelt scripts/stundentest/cli.ts in eine Wegwerfdatei und führt sie aus.
#   scripts/stundentest/stundentest.sh trocken
#   scripts/stundentest/stundentest.sh rechne --wahrheit <truth.json> --transkript import=<transkript.json> --aus <tabelle.md>
# Ablauf und Maße: docs/internal/messrahmen.md
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$(mktemp -d)/stundentest.mjs"
"$REPO/node_modules/.bin/esbuild" "$REPO/scripts/stundentest/cli.ts" --bundle --platform=node --format=esm --outfile="$OUT" --log-level=warning
PD_REPO="$REPO" node "$OUT" "$@"
