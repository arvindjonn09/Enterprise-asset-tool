# Test an R&D build on a second device

Use a fresh disposable Linux x64 VM with Node 24.22.3 and a browser inside it. Transfer the R&D archive through the approved staging process. Before starting the app, disconnect the VM's network adapters and disable host folders, shared volumes, sockets, clipboard and drive redirection. Use an unprivileged VM account and a clean test environment. Verify the archive SHA-256 against the value supplied with the candidate.

In a terminal inside the verified VM, set the archive path and check the custody candidate digest. Replace the example path with your staged file.

```sh
archive=/path/to/enterprise-asset-tool-custody-r1-linux-x64.tar.gz
printf '%s  %s\n' '36ce82ce9845a5ac4ada70b8b22ab920403b5df3cac05f1259cde15e4d4265c5' "$archive" | sha256sum --check
```

Continue only if the check prints OK. Run these commands in the same shell. The application and SQLite file will be in a new temporary directory.

```sh
set -eu
test -f "$archive"
test "$(id -u)" != 0
test "$(ls /sys/class/net)" = lo
umask 077
work=$(mktemp -d)
mkdir "$work/app" "$work/home" "$work/tmp" "$work/state" "$work/backups"
tar --no-same-owner -xzf "$archive" -C "$work/app"
cd "$work/app"
auth_secret=$(node -e "process.stdout.write(require('node:crypto').randomBytes(48).toString('hex'))")
env -i PATH=/usr/local/bin:/usr/bin:/bin HOME="$work/home" TMPDIR="$work/tmp" \
  AUTH_SECRET="$auth_secret" \
  HOSTNAME=127.0.0.1 PORT=3800 NEXT_TELEMETRY_DISABLED=1 \
  ASSETS_DB_PATH="$work/state/assets.sqlite" ASSETS_ADMIN_BACKUP_DIR="$work/backups" \
  ASSETS_ADMIN_EMAIL=rd-admin@example.invalid ASSETS_ADMIN_PASSWORD='Rd-Fixture-Only!4827' \
  node server.js
```

From the VM's browser open `http://127.0.0.1:3800/login`. The email and password above are public synthetic fixtures, valid for this fresh local setup only. Keep the terminal open while testing. Record the candidate digest, browser, steps, expected result and observed result. Use invented asset and employee details. Stop the server with Ctrl+C and discard the disposable VM after saving sanitised evidence. Re-running the commands intentionally creates a new empty test database.
