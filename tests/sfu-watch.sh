#!/bin/sh
# Exercise the actual supervisor with a stand-in process and temporary IP file.
set -eu
cd "$(dirname "$0")/.."
dir=$(mktemp -d)
pid=
trap 'if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; wait "$pid" || true; fi; rm -rf "$dir"' EXIT
# Decode the SFU literal block even on hosts without Docker Compose.
awk '
  /^  sfu:$/ { sfu=1; next }
  /^  [^ ]/ { sfu=0 }
  sfu && /^      - [|]$/ { script=1; next }
  script && /[^ ]/ && !/^          / { exit }
  script { sub(/^          /,""); gsub(/[$][$]/,"$"); print }
' compose.yaml >"$dir/entrypoint"
test -s "$dir/entrypoint"
sh -n "$dir/entrypoint"
sed -e "s|/livekit-server|$dir/server|g" -e "s|/run/quietzone/public-ip|$dir/ip|g" -e 's/sleep 2/sleep 0.05/g' "$dir/entrypoint" >"$dir/watch"
cd "$dir"
cat >server <<'MOCK'
#!/bin/sh
trap 'exit 0' TERM
echo "$*" >>events
while :; do sleep 0.03; done
MOCK
chmod +x server
QZ_PUBLIC_IP=192.0.2.1 sh watch &
pid=$!
for i in $(seq 1 80); do [ -s events ] && break; sleep .05; done
grep -qx -- '--node-ip 192.0.2.1' events
kill "$pid"
wait "$pid"
pid=
rm events
QZ_PUBLIC_IP=auto sh watch &
pid=$!
sleep 0.15
test ! -f events
echo 8.8.8.8 >ip
for i in $(seq 1 80); do [ -s events ] && break; sleep .05; done
grep -qx -- '--node-ip 8.8.8.8' events
echo invalid >ip
sleep .15
echo 8.8.8.8 >ip
sleep .15
test "$(wc -l <events)" -eq 1
echo 1.1.1.1 >ip
for i in $(seq 1 80); do [ "$(wc -l <events)" -eq 2 ] && break; sleep .05; done
test "$(wc -l <events)" -eq 2
tail -1 events | grep -qx -- '--node-ip 1.1.1.1'
kill "$pid"
wait "$pid"
pid=
echo 'SFU change checks passed'
