#!/usr/bin/env sh
set -eu

project_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
config_path="$project_root/.env.docker"

if [ -e "$config_path" ]; then
  echo 'A private .env.docker already exists. This installer only creates a fresh installation and will not reuse or overwrite it.' >&2
  exit 1
fi
command -v docker >/dev/null 2>&1 || { echo 'Docker is not installed. Install Docker Engine with Compose v2, then run this installer again.' >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo 'Docker is not running. Start Docker, then run this installer again.' >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo 'Docker Compose v2 is required.' >&2; exit 1; }

docker run --rm -it --user "$(id -u):$(id -g)" -v "$project_root:/workspace" -w /workspace node:24-bookworm-slim node scripts/setup-production.mjs
docker compose -f docker-compose.fresh.yml --env-file .env.docker --profile bootstrap run --rm --build assets-tls-init
docker compose -f docker-compose.fresh.yml --env-file .env.docker up -d --build --wait --wait-timeout 300
echo 'Fresh installation is ready. Open the Local URL shown above; administrator credentials are stored in .env.docker.'
echo 'The local HTTPS certificate is self-signed, so your browser will show a certificate warning.'
