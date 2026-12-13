#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
mkdir -p private tls data
if [ ! -f private/lab.env ];then
 ip="${1:-}"
 echo "$ip"|grep -Eq '^([0-9]{1,3}\.){3}[0-9]{1,3}$' || { echo '请提供服务器 IPv4 地址'; exit 1; }
 echo "$ip" | awk -F. '{for(i=1;i<=4;i++)if($i>255)exit 1}' || { echo "IPv4 超出范围"; exit 1; }
 secret=$(openssl rand -hex 32)
 cat >private/livekit.yaml <<CFG
port: 7880
bind_addresses: ["127.0.0.1"]
rtc:
  node_ip: "$ip"
  use_external_ip: false
  tcp_port: 7881
  udp_port: 7882
keys:
  voicekey: $secret
room:
  max_participants: 10
CFG
 cat >private/lab.env <<CFG
HOSTS=$ip
SECRET=$secret
PIN=
ADMIN=$(openssl rand -hex 16)
STUN=stun:stun.l.google.com:19302
CFG
fi
if [ ! -s private/livekit.yaml ]; then echo "缺少 private/livekit.yaml，请恢复与 lab.env 匹配的配置" >&2; exit 1; fi
if [ -f private/channels.sqlite ] && [ ! -f data/channels.sqlite ]; then echo "检测到旧频道库，请停服并按 README 迁移后再启动" >&2; exit 1; fi
docker compose pull
docker compose up -d --no-build
grep -E '^(PIN|ADMIN)=' private/lab.env
