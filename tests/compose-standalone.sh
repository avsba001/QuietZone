#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp deploy/sfu-entrypoint.sh deploy/compose.yaml "$tmp"
cd "$tmp"
unset COMPOSE_PROFILES WEB_PORT MEDIA_TCP_PORT MEDIA_UDP_PORT SELF_SIGNED
export PUBLIC_IP=192.0.2.10 QZ_PIN=$(openssl rand -hex 8) QZ_ADMIN=$(openssl rand -hex 16) QZ_SECRET=$(openssl rand -hex 32)
render() {
 docker compose config --format json | node -e '
 const s=JSON.parse(require("fs").readFileSync(0)).services
 const assert=require("node:assert/strict")
 assert.deepEqual(Object.keys(s).sort(),["lab","sfu"])
 const lab=s.lab.environment, config=s.sfu.environment.LIVEKIT_CONFIG
 const proxy=process.env.SELF_SIGNED==="false"
 assert.equal(lab.QUIETZONE_LISTEN,(proxy?"127.0.0.1":"")+":"+(process.env.WEB_PORT||8444))
 assert.equal(lab.QUIETZONE_TLS,proxy?"proxy":"auto")
 if(proxy)assert.equal(lab.QUIETZONE_TRUSTED_PROXIES,"127.0.0.1")
 assert.ok(config.includes("tcp_port: "+(process.env.MEDIA_TCP_PORT||7881)))
 assert.ok(config.includes("udp_port: "+(process.env.MEDIA_UDP_PORT||7882)))
 assert.ok(config.includes(lab.SECRET))
 assert.equal(lab.QZ_PUBLIC_IP,process.env.PUBLIC_IP)
 assert.equal(s.sfu.environment.QZ_PUBLIC_IP,process.env.PUBLIC_IP)
 assert.equal(lab.DOMAIN,process.env.DOMAIN||"")
 assert.ok(!config.includes("node_ip:"))
 const wrapper=require("fs").readFileSync("sfu-entrypoint.sh","utf8")
 const entry=s.sfu.entrypoint[2]
 assert.ok(entry===wrapper || entry.split("$$").join("$")===wrapper)
 assert.ok(s.sfu.volumes.some(v=>v.target==="/run/quietzone" && v.read_only))
 '
}
render
export WEB_PORT=11266 MEDIA_TCP_PORT=11267 MEDIA_UDP_PORT=11268
export PUBLIC_IP=auto DOMAIN=voice.example.com
SELF_SIGNED=false render
SELF_SIGNED=true render
if SELF_SIGNED=typo docker compose config --quiet 2>/dev/null; then exit 1; fi
echo 'Standalone Compose checks passed'
