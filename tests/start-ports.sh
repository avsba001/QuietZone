#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cp start.sh "$dir/"
cd "$dir"
cat >docker <<'MOCK'
#!/bin/sh
echo "$*" >> calls
if [ "$2" = up ] && [ -f interrupt ]; then exit 1; fi
MOCK
chmod +x docker
export PATH="$dir:$PATH"
unset PUBLIC_IP DOMAIN SELF_SIGNED WEB_PORT MEDIA_TCP_PORT MEDIA_UDP_PORT
start() { sh start.sh "$@" >/dev/null; }
reject() { if start "$@" 2>/dev/null; then echo 'unexpected success' >&2; exit 1; fi; }
ports() {
 grep -qxF "QUIETZONE_LISTEN=$1" private/lab.env
 grep -qxF "  tcp_port: $2" private/livekit.yaml
 grep -qxF "  udp_port: $3" private/livekit.yaml
}
WEB_PORT=7881 reject 192.0.2.10
test ! -e private/lab.env
start 192.0.2.10
ports :8444 7881 7882
grep -qx STUN=local private/lab.env
sed -i '/^QUIETZONE_LISTEN=/d;s/^PIN=$/PIN=existing/' private/lab.env
grep -v '^QUIETZONE_LISTEN=' private/lab.env > values
WEB_PORT=11266 start
ports :11266 7881 7882
! grep -q force-recreate calls || exit 1
sed -i 's/^QUIETZONE_LISTEN=:/QUIETZONE_LISTEN=127.0.0.1:/' private/lab.env
touch interrupt
MEDIA_TCP_PORT=11267 MEDIA_UDP_PORT=11268 reject
test -f private/.recreate-sfu
rm interrupt
start
tail -1 calls | grep -q force-recreate
test ! -e private/.recreate-sfu
ports 127.0.0.1:11266 11267 11268
WEB_PORT=443 start
ports 127.0.0.1:443 11267 11268
grep -v '^QUIETZONE_LISTEN=' private/lab.env | cmp - values
cp private/lab.env before
cp private/livekit.yaml yaml
for bad in '' 0 01 65536 -1 '8 9' x 7880 11267; do WEB_PORT="$bad" reject; done
MEDIA_UDP_PORT=65536 reject
MEDIA_TCP_PORT=443 reject
cmp before private/lab.env
cmp yaml private/livekit.yaml
mv private old
WEB_PORT=11266 MEDIA_TCP_PORT=11267 MEDIA_UDP_PORT=11268 start 192.0.2.10
ports :11266 11267 11268
start
ports :11266 11267 11268
grep -qx QUIETZONE_TLS=auto private/lab.env
cp private/livekit.yaml media
grep -E '^(ADMIN|PIN|SECRET)=' private/lab.env > credentials
SELF_SIGNED=false start
ports 127.0.0.1:11266 11267 11268
grep -qxF QUIETZONE_TRUSTED_PROXIES=127.0.0.1 private/lab.env
start
grep -qx QUIETZONE_TLS=proxy private/lab.env
WEB_PORT=19000 start
ports 127.0.0.1:19000 11267 11268
SELF_SIGNED=1 start
ports :19000 11267 11268
grep -qx QUIETZONE_TLS=auto private/lab.env
if grep -q '^QUIETZONE_TRUSTED_PROXIES=' private/lab.env; then exit 1; fi
cmp media private/livekit.yaml
grep -E '^(ADMIN|PIN|SECRET)=' private/lab.env | cmp - credentials
sed -i 's/^QUIETZONE_TLS=auto$/QUIETZONE_TLS=custom/' private/lab.env
WEB_PORT=19001 start
grep -qx QUIETZONE_TLS=custom private/lab.env
cp private/lab.env saved
SELF_SIGNED=typo reject
SELF_SIGNED='' reject
cmp saved private/lab.env
mv private previous
SELF_SIGNED=0 WEB_PORT=11266 start 192.0.2.10
ports 127.0.0.1:11266 7881 7882
grep -qx QUIETZONE_TLS=proxy private/lab.env
echo 'Startup port and TLS checks passed'
PUBLIC_IP=auto DOMAIN=voice.example.com start
grep -qx '  # quietzone:auto' private/livekit.yaml
grep -qx QZ_PUBLIC_IP=auto private/lab.env
grep -qx DOMAIN=voice.example.com private/lab.env
start
grep -qx QZ_PUBLIC_IP=auto private/lab.env
PUBLIC_IP=192.0.2.52 MEDIA_TCP_PORT=15001 start
grep -qx '  node_ip: "192.0.2.52"' private/livekit.yaml
grep -qx 'HOSTS=192.0.2.52,voice.example.com' private/lab.env
ports 127.0.0.1:11266 15001 7882
PUBLIC_IP=invalid reject
DOMAIN=bad:443 reject
mv private fixed
PUBLIC_IP=auto start
grep -qx '  # quietzone:auto' private/livekit.yaml
echo 'Address selection checks passed'
