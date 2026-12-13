#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
get(){ curl --retry 4 -fLsS "$1" -o "$tmp/$2"; }
package(){
 get "https://registry.npmjs.org/$1/-/$1-$2.tgz" "$1.tgz"
 test "$(openssl dgst -sha512 -binary "$tmp/$1.tgz" | openssl base64 -A)" = "$3"
 mkdir "$tmp/$1"
 tar xzf "$tmp/$1.tgz" --strip-components=1 -C "$tmp/$1"
}
package livekit-client 2.26.3 'KCSbg8+TLPjTMmGRs2orkpnqigpRheJO6l/gBmhjYDfUj6owe2uRi8T9eRUdKpen4uQ5u/Qb+9sZ8ckEvtJ39g=='
cp "$tmp/livekit-client/dist/livekit-client.umd.js" lab/livekit.js
package onnxruntime-web 1.31.1 '5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw=='
cp "$tmp/onnxruntime-web/dist/"{ort.wasm.min.js,ort.webgpu.min.js,ort-wasm-simd-threaded.{mjs,wasm,asyncify.mjs,asyncify.wasm}} lab/
for name in gtcrn_simple dpdfnet_baseline; do
 get "https://github.com/k2-fsa/sherpa-onnx/releases/download/speech-enhancement-models/$name.onnx" model
 mv "$tmp/model" "lab/$name.onnx"
done
get https://codeload.github.com/xiph/rnnoise/zip/refs/tags/v0.2 rn.zip
get https://media.xiph.org/rnnoise/models/rnnoise_data-0b50c45.tar.gz rn.tar.gz
(
 cd "$tmp"
 echo '4ab6117f45e1101c4044c6d301f600afb15ebaa9a3819d81c1eccd20de95d5da  rn.zip' | sha256sum -c -
 echo '4ac81c5c0884ec4bd5907026aaae16209b7b76cd9d7f71af582094a2f98f4b43  rn.tar.gz' | sha256sum -c -
 unzip -q rn.zip
 tar xzf rn.tar.gz -C rnnoise-0.2 src/rnnoise_data.c src/rnnoise_data.h
)
cp build-rn/{build.sh,wrap.c} "$tmp/rnnoise-0.2/"
cp build-rn/os_support.h "$tmp/rnnoise-0.2/src/"
(cd "$tmp/rnnoise-0.2"; bash build.sh)
cp "$tmp/rnnoise-0.2/rn.wasm" lab/
sha256sum -c SHA256SUMS
