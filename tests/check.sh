#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash -n prepare.sh
sh -n start.sh
for f in lab-server.cjs lab/{audio,ui,engine,room}.js; do node --check "$f"; done
tmp=$(mktemp -d)
trap 'if [[ -n ${pid:-} ]];then kill "$pid" || true; fi; rm -rf "$tmp"' EXIT
cp -r ws lab-server.cjs index.html voice-lab-03.html "$tmp/"
export SECRET=$(openssl rand -hex 32) PIN=$(openssl rand -hex 8) ADMIN=$(openssl rand -hex 16)
node "$tmp/lab-server.cjs" &
pid=$!
for i in {1..100}; do [[ -s "$tmp/tls/cert.pem" ]] && break; sleep 0.1; done
curl -fsS --retry 5 --retry-connrefused --cacert "$tmp/tls/cert.pem" https://127.0.0.1:8444/ -o "$tmp/check.html"
cmp index.html "$tmp/check.html"
node tests/control.cjs "$tmp/tls/cert.pem"
