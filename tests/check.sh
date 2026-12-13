#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash -n prepare.sh
sh -n start.sh
for f in lab-server.cjs lab/{audio,ui,engine,room}.js; do node --check "$f"; done
tmp=$(mktemp -d)
trap 'if [[ -n ${pid:-} ]];then kill "$pid" || true; wait "$pid" || true; fi; rm -rf "$tmp"' EXIT
cp -r ws lab-server.cjs index.html voice-lab-03.html "$tmp/"
mkdir "$tmp/lab"
printf 'model-a' > "$tmp/lab/gtcrn_simple.onnx"
printf 'model-b' > "$tmp/lab/dpdfnet_baseline.onnx"
printf 'model-c' > "$tmp/lab/rn.wasm"
cp lab/{engine.js,room.js,room-ui.mjs,room-ui.css} "$tmp/lab/"
if grep -q 'process\.env\.NODE_ENV' lab/room-ui.mjs; then echo 'Browser bundle references Node process.env.NODE_ENV' >&2; exit 1; fi
export SECRET=$(openssl rand -hex 32) PIN=$(openssl rand -hex 8) ADMIN=$(openssl rand -hex 16)
export RNNOISE_MODEL_URL=https://rn.example.test/rn.wasm GTCRN_MODEL_URL=https://gt.example.test/model.onnx DPDFNET_MODEL_URL=
node "$tmp/lab-server.cjs" &
pid=$!
for i in {1..100}; do [[ -s "$tmp/tls/cert.pem" ]] && break; sleep 0.1; done
curl -fsS --retry 5 --retry-connrefused --cacert "$tmp/tls/cert.pem" https://127.0.0.1:8444/ -o "$tmp/check.html"
cmp index.html "$tmp/check.html"
for asset in room-ui.mjs room-ui.css room.js; do
 curl -fsS --cacert "$tmp/tls/cert.pem" "https://127.0.0.1:8444/lab/$asset" -o "$tmp/check-asset"
 cmp "lab/$asset" "$tmp/check-asset"
done
node tests/control.cjs "$tmp/tls/cert.pem"
node tests/cache.cjs "$tmp"
node tests/model-sources.cjs "$tmp"
