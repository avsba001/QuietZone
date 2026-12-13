#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'if [[ -n ${pid:-} ]]; then kill "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"' EXIT
go build -o "$tmp/quietzone" ./cmd/quietzone
mkdir "$tmp/lab"
printf model-a > "$tmp/lab/gtcrn_simple.onnx"
printf model-b > "$tmp/lab/dpdfnet_baseline.onnx"
printf model-c > "$tmp/lab/rn.wasm"
cp lab/engine.js "$tmp/lab/"
export SECRET=$(openssl rand -hex 32) ADMIN=$(openssl rand -hex 16)
export RNNOISE_MODEL_URL=https://rn.example.test/rn.wasm GTCRN_MODEL_URL=https://gt.example.test/model.onnx DPDFNET_MODEL_URL=
(cd "$tmp"; exec ./quietzone -container -listen 127.0.0.1:8444) &
pid=$!
for i in {1..100}; do [ -s "$tmp/tls/cert.pem" ] && break; sleep 0.1; done
node tests/model-sources.cjs "$tmp"
node tests/cache.cjs "$tmp"
