#!/usr/bin/env bash
set -euo pipefail
image=${1:-quietzone:smoke}
dir=$(mktemp -d)
name=qz-smoke-$$
trap 'docker logs "$name" 2>/dev/null || true; docker rm -f "$name" >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
mkdir -p "$dir"/{tls,data}
docker run -d --name "$name" -p 127.0.0.1:18444:8444 -v "$dir/tls:/suite/tls" -v "$dir/data:/data" -e ADMIN="$(openssl rand -hex 16)" -e SECRET="$(openssl rand -hex 32)" "$image"
for i in {1..100}; do [ -s "$dir/tls/cert.pem" ] && break; sleep .1; done
# The container writes the pair as root, mode 0600. Read only the public leaf.
read_cert(){ docker cp "$name:/suite/tls/cert.pem" - | tar -xO > "$dir/leaf.pem"; }
read_cert
get(){ curl --cacert "$dir/leaf.pem" --retry 4 --retry-connrefused -fsS "https://127.0.0.1:18444/$1"; }
get '' | grep -q tree-ui
get api/tree | grep -q channels
for f in lab/ probe-page lab/tree-ui.mjs lab/tree-ui.css lab/model-sources.json lab/audio.js lab/engine.js lab/ort.webgpu.min.js lab/rn.wasm lab/gtcrn_simple.onnx lab/dpdfnet_baseline.onnx;do
 get "$f" > "$dir/check"; test -s "$dir/check"
done
test -s "$dir/data/channels.sqlite"
sha256sum "$dir/leaf.pem" >"$dir/sum"
docker restart "$name"
get '' | grep -q tree-ui
read_cert
sha256sum -c "$dir/sum"
