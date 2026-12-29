#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp compose.yaml "$tmp"
cd "$tmp"
unset COMPOSE_PROFILES WEB_PORT MEDIA_TCP_PORT MEDIA_UDP_PORT SELF_SIGNED QUIETZONE_TRUSTED_PROXIES STUN STUN_PORT
unset RNNOISE_MODEL_URL GTCRN_MODEL_URL DPDFNET_MODEL_URL QZ_TS3_TOKEN QZ_TS3_QUIETZONE_URL QZ_TS3_VOICE_PORT QZ_TS3_QUERY_PORT QZ_TS3_FILETRANSFER_PORT QZ_TS3_QUERY_PASSWORD QZ_TS3_CHANNEL QUIETZONE_TS3_TAG
export RNNOISE_MODEL_URL=https://cdn.example.com/rn.wasm GTCRN_MODEL_URL=https://cdn.example.com/gt.onnx DPDFNET_MODEL_URL=https://cdn.example.com/dp.onnx
export PUBLIC_IP=192.0.2.10 QZ_PIN=$(openssl rand -hex 8) QZ_ADMIN=$(openssl rand -hex 16) QZ_SECRET=$(openssl rand -hex 32)
render() {
 docker compose config --format json | node -e '
 const s=JSON.parse(require("fs").readFileSync(0)).services
 const assert=require("node:assert/strict")
 const withTs3=process.env.COMPOSE_PROFILES==="ts3"
 assert.deepEqual(Object.keys(s).sort(),withTs3?["lab","sfu","stun","ts3","ts3-bridge"]:["lab","sfu","stun"])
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
 if(withTs3){
 const b=s["ts3-bridge"], t=s.ts3
 assert.equal(t.image,"teamspeak:3.13.9@sha256:88335936d0969ffb7182c292f72319167db3722770a8db0c175b4e6fb8bc03ad")
 assert.equal(t.network_mode,"host")
 assert.equal(t.environment.TS3SERVER_LICENSE,"accept")
 assert.equal(t.environment.TS3SERVER_QUERY_IP,"127.0.0.1")
 assert.equal(t.environment.TS3SERVER_QUERY_PORT,process.env.QZ_TS3_QUERY_PORT||"19011")
 assert.equal(t.environment.TS3SERVER_FILETRANSFER_IP,"127.0.0.1")
 assert.equal(t.environment.TS3SERVER_FILETRANSFER_PORT,process.env.QZ_TS3_FILETRANSFER_PORT||"19033")
 assert.equal(t.environment.TS3SERVER_DEFAULT_VOICE_PORT,process.env.QZ_TS3_VOICE_PORT||"9987")
 assert.ok(t.volumes.some(v=>v.target==="/var/ts3server"))
 assert.equal(b.image,"ghcr.io/avsba001/quietzone-ts3-bridge:"+(process.env.QUIETZONE_TS3_TAG||"latest"))
 assert.equal(b.network_mode,"host")
 assert.equal(b.environment.QUIETZONE_URL,process.env.QZ_TS3_QUIETZONE_URL||"https://127.0.0.1:"+(process.env.WEB_PORT||8444))
 assert.equal(b.environment.QUIETZONE_TLS_CA_FILE,"/suite/tls/cert.pem")
 assert.equal(b.environment.QUIETZONE_BRIDGE_TOKEN,process.env.QZ_TS3_TOKEN)
 assert.equal(b.environment.QUIETZONE_BRIDGE_CHANNEL,process.env.QZ_TS3_CHANNEL||"1")
 assert.equal(b.environment.TS3_ADDR,"127.0.0.1:"+(process.env.QZ_TS3_VOICE_PORT||"9987"))
 assert.equal(b.environment.TS3_IDENTITY_FILE,"/data/ts3-identities.json")
 assert.equal(b.environment.QUIETZONE_LIVEKIT_URL,"ws://127.0.0.1:7880")
 assert.equal(b.environment.LIVEKIT_API_SECRET,process.env.QZ_SECRET)
 assert.ok(b.volumes.some(v=>v.target==="/data"))
 assert.ok(b.volumes.some(v=>v.target==="/suite/tls" && v.read_only))
 assert.equal(lab.QUIETZONE_BRIDGE_TOKEN,process.env.QZ_TS3_TOKEN)
 }else{
 assert.equal(lab.QUIETZONE_BRIDGE_TOKEN,process.env.QZ_TS3_TOKEN||"")
 }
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
export QZ_TS3_TOKEN=$(openssl rand -hex 16)
export QZ_TS3_QUERY_PASSWORD=query-secret-from-test-env
unset QZ_TS3_QUIETZONE_URL QZ_TS3_VOICE_PORT QZ_TS3_QUERY_PORT QZ_TS3_FILETRANSFER_PORT QZ_TS3_CHANNEL QUIETZONE_TS3_TAG
export COMPOSE_PROFILES=ts3
render
export QZ_TS3_QUIETZONE_URL=http://127.0.0.1:11266 QZ_TS3_VOICE_PORT=9988 QZ_TS3_QUERY_PORT=19012 QZ_TS3_FILETRANSFER_PORT=19034 QZ_TS3_CHANNEL=2 QUIETZONE_TS3_TAG=ci-tag
render
unset COMPOSE_PROFILES QZ_TS3_TOKEN QZ_TS3_QUERY_PASSWORD QZ_TS3_QUIETZONE_URL QZ_TS3_VOICE_PORT QZ_TS3_QUERY_PORT QZ_TS3_FILETRANSFER_PORT QZ_TS3_CHANNEL QUIETZONE_TS3_TAG
echo 'Standalone Compose checks passed'
