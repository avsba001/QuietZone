#!/bin/sh
set -eu
# The standalone file passes the mode directly. Legacy installs supply a YAML file.
if [ "${1:-}" = --config ]; then
  if ! grep -qx '  # quietzone:auto' "$2"; then exec /livekit-server "$@"; fi
elif [ "${QZ_PUBLIC_IP:-}" != auto ]; then
  exec /livekit-server "$@" --node-ip "${QZ_PUBLIC_IP:?missing PUBLIC_IP}"
fi
read_ip() {
  awk -F. 'NR==1 && NF==4 {
    for(i=1;i<=4;i++) if($i!~/^[0-9]+$/ || length($i)>3 || $i>255) exit
    print
  }' /run/quietzone/public-ip 2>/dev/null || true
}
child=
stop() {
  if [ -n "$child" ]; then
    kill -TERM "$child" 2>/dev/null || true
    wait "$child" || true
  fi
}
trap 'stop; exit 0' TERM INT
while :; do
  ip=$(read_ip)
  if [ -z "$ip" ]; then sleep 2; continue; fi
  /livekit-server "$@" --node-ip "$ip" &
  child=$!
  while kill -0 "$child" 2>/dev/null; do
    sleep 2
    next=$(read_ip)
    if [ -n "$next" ] && [ "$next" != "$ip" ]; then
      echo 'Public IPv4 changed; restarting LiveKit'
      stop
      child=
      break
    fi
  done
  if [ -n "$child" ]; then wait "$child"; exit 1; fi
done
