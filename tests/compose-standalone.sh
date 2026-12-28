#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp compose.yaml "$tmp"
cd "$tmp"
unset COMPOSE_PROFILES WEB_PORT MEDIA_TCP_PORT MEDIA_UDP_PORT SELF_SIGNED QUIETZONE_TRUSTED_PROXIES STUN STUN_PORT
unset RNNOISE_MODEL_URL GTCRN_MODEL_URL DPDFNET_MODEL_URL
export RNNOISE_MODEL_URL=https://cdn.example.com/rn.wasm GTCRN_MODEL_URL=https://cdn.example.com/gt.onnx DPDFNET_MODEL_URL=https://cdn.example.com/dp.onnx
export PUBLIC_IP=192.0.2.10 QZ_PIN=$(openssl rand -hex 8) QZ_ADMIN=$(openssl rand -hex 16) QZ_SECRET=$(openssl rand -hex 32)
render() {
 docker compose config --format json | node -e '
 const s=JSON.parse(require("fs").readFileSync(0)).services
 const assert=require("node:assert/strict")
 assert.deepEqual(Object.keys(s).sort(),["lab","sfu","stun"])
 const lab=s.lab.environment, config=s.sfu.environment.LIVEKIT_CONFIG
 const stun=s.stun, stunCmd=[].concat(stun.command||[]).join(" ")
 assert.equal(stun.image,"coturn/coturn:4.19.2-alpine")
 assert.ok(stunCmd.includes("--stun-only") && stunCmd.includes("--listening-port="+(process.env.STUN_PORT||"3478")))
 assert.equal(lab.PIN,process.env.QZ_PIN||"")
 assert.equal(lab.STUN,process.env.STUN===undefined?"local":process.env.STUN)
 assert.equal(lab.STUN_PORT,process.env.STUN_PORT||"3478")
 const proxy=process.env.SELF_SIGNED==="false"
 assert.equal(lab.QUIETZONE_LISTEN,(proxy?"127.0.0.1":"")+":"+(process.env.WEB_PORT||8444))
 assert.equal(lab.QUIETZONE_TLS,proxy?"proxy":"auto")
 if(proxy)assert.equal(lab.QUIETZONE_TRUSTED_PROXIES,process.env.QUIETZONE_TRUSTED_PROXIES||"127.0.0.1")
 assert.equal(lab.RNNOISE_MODEL_URL,process.env.RNNOISE_MODEL_URL)
 assert.equal(lab.GTCRN_MODEL_URL,process.env.GTCRN_MODEL_URL)
 assert.equal(lab.DPDFNET_MODEL_URL,process.env.DPDFNET_MODEL_URL)
 assert.ok(config.includes("tcp_port: "+(process.env.MEDIA_TCP_PORT||7881)))
 assert.ok(config.includes("udp_port: "+(process.env.MEDIA_UDP_PORT||7882)))
 assert.ok(config.includes(lab.SECRET))
 assert.equal(lab.QZ_PUBLIC_IP,process.env.PUBLIC_IP)
 assert.equal(s.sfu.environment.QZ_PUBLIC_IP,process.env.PUBLIC_IP)
 assert.equal(lab.DOMAIN,process.env.DOMAIN||"")
 assert.ok(!config.includes("node_ip:"))
 assert.deepEqual(s.sfu.entrypoint.slice(0,2),["/bin/sh","-c"])
 const entry=s.sfu.entrypoint[2].split("$$").join("$")
 require("child_process").execFileSync("sh",["-n"],{input:entry})
 assert.ok(entry.includes("exec /livekit-server --node-ip"))
 assert.ok(s.sfu.volumes.some(v=>v.target==="/run/quietzone" && v.read_only))
 '
}
render
export WEB_PORT=11266 MEDIA_TCP_PORT=11267 MEDIA_UDP_PORT=11268
export PUBLIC_IP=auto DOMAIN=voice.example.com
SELF_SIGNED=false render
export QUIETZONE_TRUSTED_PROXIES=10.1.2.3
SELF_SIGNED=false render
unset QUIETZONE_TRUSTED_PROXIES
SELF_SIGNED=true render
export STUN_PORT=3479 STUN=stun:stun.example.test:19302
render
export STUN=
render
unset STUN STUN_PORT
if SELF_SIGNED=typo docker compose config --quiet 2>/dev/null; then exit 1; fi
export QZ_PIN=
render
unset QZ_PIN
render
echo 'Standalone Compose checks passed'
