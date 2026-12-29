#!/bin/sh
set -eu

mkdir -p /data

# QuietZone's default HTTPS certificate is generated after the lab starts.
# Wait for it before Node reads NODE_EXTRA_CA_CERTS, so the bridge can verify
# the loopback certificate without disabling TLS verification.
if [ -n "${QUIETZONE_TLS_CA_FILE:-}" ]; then
  case "${QUIETZONE_URL:-}" in
    https://*)
      waited=0
      while [ ! -r "$QUIETZONE_TLS_CA_FILE" ] && [ "$waited" -lt 60 ]; do
        sleep 1
        waited=$((waited + 1))
      done
      ;;
  esac
  if [ -r "$QUIETZONE_TLS_CA_FILE" ]; then
    export NODE_EXTRA_CA_CERTS="$QUIETZONE_TLS_CA_FILE"
  fi
fi

exec "$@"
