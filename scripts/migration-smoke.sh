#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
bash -n install-ubuntu.sh create-migration.sh
for port in 0 65536 nope 123456 -1 '3;id'; do
  if bash install-ubuntu.sh "$port" --validate-port >/dev/null 2>&1; then
    echo "Invalid port accepted: $port" >&2; exit 1
  fi
done
for port in 1 3210 65535; do
  [[ $(bash install-ubuntu.sh "$port" --validate-port) == "$port" ]]
done
[[ $(bash install-ubuntu.sh 08080 --validate-port) == 8080 ]]
echo 'Migration shell syntax and port validation passed.'
