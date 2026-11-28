#!/usr/bin/env bash
# One-step local development start (Linux/macOS).
#
#   scripts/dev-local.sh          set up anything missing, then run the app over HTTPS (Ctrl+C stops it)
#   scripts/dev-local.sh stop     stop this project's dev server
#   PORT=5000 scripts/dev-local.sh   use another port (default 4310)
#
# What it does, each time:
#   1. Uses Node 24 (from nvm; installs it with nvm if missing).
#   2. Installs npm dependencies when node_modules is missing or out of date.
#   3. Creates .env.local on first run (fresh empty database in ./data, generated admin password, printed once).
#   4. Detects this machine's localhost, LAN and Tailscale addresses and allows them (ASSETS_DEV_ORIGINS).
#   5. Creates a self-signed certificate in tls/dev/ covering those addresses, renewed when they change.
#   6. Stops an older dev server of this project on the same port, then starts a new one.
# Nothing here touches Docker, production data or any database other than ./data.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
PORT="${PORT:-4310}"
ENV_FILE="$ROOT/.env.local"
CERT_DIR="$ROOT/tls/dev"

say() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!! \033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31mxx \033[0m %s\n' "$*" >&2; exit 1; }

# PIDs of processes of THIS project listening on $PORT (never anything else).
project_server_pids() {
  local pid
  for pid in $(ss -ltnpH "sport = :$PORT" 2>/dev/null | grep -oP 'pid=\K[0-9]+' | sort -u); do
    [ "$(readlink "/proc/$pid/cwd" 2>/dev/null)" = "$ROOT" ] && echo "$pid"
  done
}

stop_server() {
  local pids parents
  pids="$(project_server_pids || true)"
  [ -z "$pids" ] && return 0
  # Also stop the "next dev" parent so it does not respawn the worker.
  parents="$(for pid in $pids; do ps -o ppid= -p "$pid"; done | tr -d ' ' | sort -u)"
  say "Stopping the running dev server on port $PORT"
  kill $pids $parents 2>/dev/null || true
  for _ in $(seq 1 20); do [ -z "$(project_server_pids)" ] && return 0; sleep 0.5; done
  die "The old dev server did not stop. Stop it manually and run this again."
}

if [ "${1:-}" = "stop" ]; then
  if [ -z "$(project_server_pids || true)" ]; then say "No dev server of this project is running on port $PORT."; else stop_server; say "Stopped."; fi
  exit 0
fi

# 1. Node 24 -----------------------------------------------------------------
node_major() { node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/'; }
if [ "$(node_major)" != "24" ]; then
  NODE24="$(ls -d "$HOME"/.nvm/versions/node/v24.* 2>/dev/null | sort -V | tail -1 || true)"
  if [ -z "$NODE24" ]; then
    [ -s "$HOME/.nvm/nvm.sh" ] || die "Node 24 is required. Install nvm (https://github.com/nvm-sh/nvm) or Node 24, then run this again."
    say "Installing Node 24 with nvm"
    # shellcheck disable=SC1091
    . "$HOME/.nvm/nvm.sh" && nvm install 24 >/dev/null
    NODE24="$(ls -d "$HOME"/.nvm/versions/node/v24.* | sort -V | tail -1)"
  fi
  export PATH="$NODE24/bin:$PATH"
fi
[ "$(node_major)" = "24" ] || die "Could not switch to Node 24."
say "Node $(node -v), npm $(npm -v)"

# 2. Dependencies ------------------------------------------------------------
if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  say "Installing dependencies (npm ci)"
  npm ci --no-audit --no-fund
fi
if ! node -e "new (require('better-sqlite3'))(':memory:')" >/dev/null 2>&1; then
  say "Rebuilding the SQLite driver for this Node version"
  npm rebuild better-sqlite3
fi

# 3. Addresses this machine can be reached on ----------------------------------
# Private IPv4 addresses on real interfaces (Docker, VM bridges and Tailscale's own interface are skipped).
LAN_IPS="$( (ip -4 -o addr show scope global 2>/dev/null || true) \
  | awk '$2 !~ /^(docker|br-|veth|virbr|lxc|cni|flannel|tailscale|tun|wg)/ {split($4,a,"/"); print a[1]}' \
  | grep -E '^(10|172\.(1[6-9]|2[0-9]|3[01])|192\.168)\.' || true)"
TS_IP=""; TS_NAME=""
if command -v tailscale >/dev/null 2>&1 && tailscale status >/dev/null 2>&1; then
  TS_IP="$(tailscale ip -4 2>/dev/null | head -1 || true)"
  TS_NAME="$(tailscale status --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write((JSON.parse(s).Self.DNSName||"").replace(/\.$/,""))}catch{}})' || true)"
fi
HOSTS="localhost 127.0.0.1 $LAN_IPS $TS_IP $TS_NAME"
HOSTS="$(echo $HOSTS | tr ' ' '\n' | awk 'NF && !seen[$0]++' | tr '\n' ' ')"

# 4. .env.local ----------------------------------------------------------------
set_env() { # set_env KEY VALUE: replace the line or append it
  if grep -q "^$1=" "$ENV_FILE"; then
    local tmp; tmp="$(mktemp)"; awk -v k="$1" -v v="$2" 'BEGIN{FS=OFS="="} $1==k{print k"="v; next} {print}' "$ENV_FILE" > "$tmp" && cat "$tmp" > "$ENV_FILE" && rm -f "$tmp"
  else
    echo "$1=$2" >> "$ENV_FILE"
  fi
}
if [ ! -f "$ENV_FILE" ]; then
  ADMIN_PASSWORD="Local-$(openssl rand -hex 6)-Aa1!"
  ( umask 077; cat > "$ENV_FILE" <<EOF
# Local development only (git-ignored). Fresh empty database in ./data.
AUTH_SECRET=$(openssl rand -hex 32)
ASSETS_ADMIN_EMAIL=admin@example.com
ASSETS_ADMIN_PASSWORD=$ADMIN_PASSWORD
ASSETS_ORGANISATION_NAME=Local Dev
ASSETS_BREAK_GLASS_EMAIL=admin@example.com
EOF
  )
  say "Created .env.local. First sign-in: admin@example.com / $ADMIN_PASSWORD"
fi
PUBLIC_HOST="${TS_NAME:-$(echo $LAN_IPS | awk '{print $1}')}"
set_env NEXT_PUBLIC_APP_URL "https://${PUBLIC_HOST:-localhost}:$PORT"
set_env ASSETS_DEV_ORIGINS "$(echo $HOSTS | tr ' ' '\n' | grep -v '^localhost$' | paste -sd, -)"

# 5. HTTPS certificate -------------------------------------------------------
CERT="$CERT_DIR/dev.crt"; KEY="$CERT_DIR/dev.key"
cert_ok() {
  [ -f "$CERT" ] && [ -f "$KEY" ] || return 1
  openssl x509 -in "$CERT" -noout -checkend 604800 >/dev/null || return 1
  local sans h; sans="$(openssl x509 -in "$CERT" -noout -ext subjectAltName 2>/dev/null)"
  for h in $HOSTS; do echo "$sans" | grep -qE "(DNS:|IP Address:)$h(,|$)" || return 1; done
}
if ! cert_ok; then
  say "Creating the local HTTPS certificate for: $HOSTS"
  SAN="$(for h in $HOSTS; do if [[ "$h" =~ ^[0-9.]+$ ]]; then echo "IP:$h"; else echo "DNS:$h"; fi; done | paste -sd, -)"
  mkdir -p "$CERT_DIR"
  ( umask 077; openssl req -x509 -newkey rsa:2048 -sha256 -days 365 -nodes -keyout "$KEY" -out "$CERT" \
      -subj "/CN=Asset Management local dev" -addext "subjectAltName=$SAN" >/dev/null 2>&1 )
fi

# 6. Start --------------------------------------------------------------------
stop_server
if ss -ltnH "sport = :$PORT" | grep -q .; then
  die "Port $PORT is used by another application. Run again with another port, for example: PORT=4320 $0"
fi

echo
say "Starting Asset Management. Open one of:"
for h in $HOSTS; do [ "$h" = "127.0.0.1" ] || echo "     https://$h:$PORT"; done
echo "     Sign in as admin@example.com (first-run password is ASSETS_ADMIN_PASSWORD in .env.local)."
echo "     The certificate is self-signed: accept the browser warning once per device. Ctrl+C stops the app."
echo
exec npx next dev -p "$PORT" --experimental-https --experimental-https-key "$KEY" --experimental-https-cert "$CERT"
