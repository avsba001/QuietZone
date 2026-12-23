#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for script in prepare.sh tests/container.sh; do bash -n "$script"; done
for script in tests/sfu-watch.sh tests/compose-standalone.sh; do sh -n "$script"; done
sh tests/sfu-watch.sh
if docker compose version >/dev/null 2>&1; then sh tests/compose-standalone.sh; fi
for f in lab/{audio,engine,ui,voice-gate}.js; do node --check "$f"; done
test -s lab/tree-ui.mjs && test -s lab/tree-ui.css || { echo "Run npm run build first"; exit 1; }
if grep -q 'process\.env\.NODE_ENV' lab/tree-ui.mjs; then echo 'Browser bundle references Node process.env.NODE_ENV' >&2; exit 1; fi
tmp=$(mktemp -d)
trap 'if [[ -n ${pid:-} ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"' EXIT
go build -o "$tmp/quietzone" ./cmd/quietzone
mkdir "$tmp/lab"
printf model-a > "$tmp/lab/gtcrn_simple.onnx"
printf model-b > "$tmp/lab/dpdfnet_baseline.onnx"
printf model-c > "$tmp/lab/rn.wasm"
cp lab/{voice-gate.js,engine.js,tree-ui.mjs,tree-ui.css,page.html} "$tmp/lab/"
mkdir "$tmp/frontend"
cp frontend/tree.html "$tmp/frontend/"
cp voice-lab-03.html "$tmp/"
export SECRET=$(openssl rand -hex 32) ADMIN=$(openssl rand -hex 16)
export RNNOISE_MODEL_URL=https://rn.example.test/rn.wasm GTCRN_MODEL_URL=https://gt.example.test/model.onnx DPDFNET_MODEL_URL=
(cd "$tmp"; exec ./quietzone -container -db state/db/channels.sqlite -listen 127.0.0.1:8444) &
pid=$!
for i in {1..100}; do [ -s "$tmp/tls/cert.pem" ] && break; sleep 0.1; done
get(){ curl --retry 5 --retry-connrefused --cacert "$tmp/tls/cert.pem" -fsS "https://127.0.0.1:8444/$1" -o "$tmp/body"; }
get ''; cmp frontend/tree.html "$tmp/body"
test -s "$tmp/state/db/channels.sqlite"
test ! -e "$tmp/private"
get probe-page; cmp voice-lab-03.html "$tmp/body"
get lab/; cmp lab/page.html "$tmp/body"
for asset in voice-gate.js tree-ui.mjs tree-ui.css; do get "lab/$asset"; cmp "lab/$asset" "$tmp/body"; done
node tests/model-sources.cjs "$tmp"
node tests/cache.cjs "$tmp"
