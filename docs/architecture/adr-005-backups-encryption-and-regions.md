# ADR-005: Encrypted, off-host, region-pinned backups with restore evidence

- Status: PROPOSED
- Date: 2026-11-17. Author: `saas-architect`.
- Scope: PRD-020, PRD-021; roadmap item 5; RPO/RTO inputs to PRD-050.
- Route: FULL (Docker, secrets, backup/restore). Gate: `security-compliance-engineer`; implementer `backend-data-engineer`; evidence `security-compliance-engineer`; customer statement `technical-writer`.

## Context (`CONFIRMED`)

- `scripts/backup.mjs`: opens `ASSETS_DB_PATH` read-only, uses the SQLite online backup API into `latest.sqlite.partial`, forces `journal_mode=DELETE`, runs `integrity_check`, snapshots Help & resources blobs into a `.help-resources` sidecar directory (`src/lib/database/help-files-backup.mjs`), reads `schema_migrations` version, renames to `latest.sqlite`, hard-links (or copies) into `hourly/assets-<YYYY-MM-DDTHH>-00-00Z.sqlite` and `daily/assets-<YYYY-MM-DD>.sqlite`, retains `ASSETS_BACKUP_HOURLY_COUNT` (48) and `ASSETS_BACKUP_DAILY_COUNT` (30), writes `manifest.json` with SHA-256, size, `schemaVersion`. Files are `0600`, directories `0700`. No encryption.
- `scripts/worker-loop.mjs` runs `backup.mjs` every 60 s under `assets-backup`, so `latest.sqlite` is refreshed every minute; `scripts/check-backup.mjs` (Docker healthcheck, every minute) fails when `latest.sqlite` is older than `ASSETS_BACKUP_MAX_AGE_MINUTES` (3), fails integrity, or disagrees with the manifest's schema version.
- `scripts/restore.mjs <backup> <new-db>` refuses to overwrite, checks integrity, restores sidecar blobs, copies via the backup API. `scripts/apply-pending-restore.mjs` applies `manual/restore-pending.sqlite` at container start, preserving the previous file as `assets.sqlite.restore-previous-<ts>-<uuid>`. `src/lib/database/database-restore.ts` (`stageDatabaseRestore`) validates an uploaded backup (≤ 100 MB), keeps the current administrator and sessions, writes an audit row, and stages it; nginx allows 101 MB on that route (`deploy/nginx.conf`).
- Volumes: `assets-data` (`/app/data`) and `assets-backups` (`/app/backup`) are Docker named volumes on the same host as the instance (`docker-compose.yml`). Nothing leaves the host.
- `companies.timezone` exists; no region field exists anywhere.
- Health & resources sidecar: "CLI restore copies missing blobs only; online database restoration requires all referenced blobs already present" (CODEMAP).

Reference (accessed 2026-11-17): rclone maintains the official `rclone/rclone` Docker image (https://rclone.org/install/) and supports `sync`/`copy` from a local path to S3-compatible and Azure Blob remotes (https://rclone.org/docs/).

## Options compared

### A. Encryption

| Criterion | 1. Encrypt the volume (provider disk encryption only) | 2. Application-level envelope encryption: per-instance data key (DEK) wrapped by a key-encryption key (KEK) from env/vault; AES-256-GCM per file | 3. SQLite encryption extension (SEE/SQLCipher) |
| --- | --- | --- | --- |
| Failure prevented | Stolen physical disk only; a copied volume or bucket object is plaintext | Lost/leaked backup file or bucket is ciphertext; Sovereign customers can hold the KEK | Encrypts the live DB too |
| Simplicity | Nothing to build; fails PRD-020 | ~80 lines around existing streams with `node:crypto`; no dependency | Replaces `better-sqlite3` build; every script changes; licence cost |
| Operability | — | Key rotation re-wraps DEK only (PRD-020 criterion 3); restore tooling decrypts transparently | Key handling in every process |
| Compliance | Weak questionnaire answer | "Per-customer key, customer-held for Sovereign" | Strong but costly |

Decision: **2** (plus provider disk encryption where available, which costs nothing).

### B. Off-host, region-pinned copy

| Criterion | 1. None (today) | 2. `rclone/rclone` sidecar syncing the encrypted backup directory to a region-pinned bucket | 3. Hand-written S3 SigV4 uploader in `backup.mjs` | 4. Continuous replication (Litestream) |
| --- | --- | --- | --- | --- |
| Failure prevented | — | Host/volume loss; ransomware on host (bucket versioning/object lock) | Same | Same with seconds RPO |
| Simplicity | — | Zero code; one official image; config via env | ~150 lines of signing code to maintain | New binary in the image; plaintext WAL shipping unless wrapped |
| Isolation | — | Sidecar sees ciphertext only | Same | Sees plaintext pages |
| Cost | — | Object storage per GB; negligible at SQLite sizes | Same | Same |

Decision: **2.** Litestream is the upgrade path if a customer's RPO must drop below minutes (ADR-008 trigger list).

## Decision

### Envelope encryption (`PROPOSED`)

- KEK: `ASSETS_BACKUP_KEK` (base64, 32 bytes). Hosted: generated per instance by provisioning and stored in the vendor vault; Sovereign: supplied by the customer and never seen by the vendor. Optional `ASSETS_BACKUP_KEK_PREVIOUS` for rotation windows.
- DEK: 32 random bytes generated on first run, stored only wrapped at `/app/backup/keys/dek-<id>.json` = `{ id, alg: "A256GCM", iv, wrapped, tag, createdAt }`. `backup.mjs` loads it, unwraps with the KEK (tries `_PREVIOUS` and, on success, re-wraps with the current KEK — rotation is automatic and history is untouched).
- File format: every snapshot becomes `<name>.sqlite.enc` = 32-byte header (`AMB1`, DEK id, 12-byte IV) + AES-256-GCM ciphertext + 16-byte tag, streamed with `crypto.createCipheriv('aes-256-gcm')`. Help & resources sidecar blobs are encrypted individually with the same DEK into `<name>.help-resources/<uuid>.enc`; the sidecar manifest keeps SHA-256 of plaintext (existing validation continues on decrypted content).
- `backup.mjs` flow change: backup API → `partial` plaintext → integrity + sidecar snapshot (as today) → encrypt to `latest.sqlite.enc` → `rm` plaintext partial. Hourly/daily snapshots hard-link the `.enc` file (same `snapshotOnce`). `manifest.json` adds `encryption: { dekId, alg }` and keeps `sha256` (of the ciphertext file now).
- `check-backup.mjs`: decrypts `latest.sqlite.enc` to `/tmp` (tmpfs in Compose), runs the existing integrity/schema/sidecar checks, deletes it. This also proves the KEK is usable every minute — the failure prevented is "backups exist but the key is wrong".
- `restore.mjs`, `apply-pending-restore.mjs`, `database-restore.ts`: accept `.sqlite.enc` (decrypt to a `0600` partial first) and plain `.sqlite` (older snapshots; PRD-020 criterion 5 — existing unencrypted snapshots are never deleted and age out through retention).
- Admin restore upload accepts `.sqlite.enc` too; nginx limit unchanged (ciphertext size ≈ plaintext + 48 bytes).
- `ASSETS_BACKUP_ENCRYPTION=off` is permitted only for local development (refused when `NODE_ENV=production`).

### Off-host copy (`PROPOSED`)

New Compose service `assets-offsite` (image `rclone/rclone:<pinned>`, `profiles: ["hosted"]`, read-only mount of `assets-backups`), command `rclone sync /backup ${ASSETS_OFFSITE_REMOTE} --exclude '*.partial' --exclude 'keys/**'` on a 5-minute loop; remote credentials via rclone's `RCLONE_CONFIG_<NAME>_*` env variables in `.env.docker`; bucket per region with versioning and a 35-day lifecycle; DEK wrap files are excluded from the bucket and backed up separately with the registry (they are useless without the KEK, but keeping them apart is cheap). Self-host: optional; the profile is off by default.

### Region pinning (PRD-021)

`ASSETS_REGION` (ADR-001) is shown read-only in Organisation settings with the text "Instance, backups and logs are stored in <region>". Provisioning enforces: host in region, bucket in region, log retention on the host (ADR-007). The sub-processor list names provider and region (PRD-040).

### RPO / RTO

- RPO: `latest.sqlite.enc` every minute on host; offsite every 5 minutes → host loss RPO ≤ 6 minutes; stated to customers as ≤ 1 hour (PRD-050), leaving margin.
- RTO: `scripts/restore-test.mjs` (new) = download latest from the bucket → decrypt → `restore.mjs` into a `mkdtemp` path → start a throwaway `server.js` on a random port with that `ASSETS_DB_PATH` → `GET /api/health/ready` must be 200 → record `{ instanceId, snapshot, dekId, startedAt, durationMs, outcome }` as JSON lines to `restore-evidence/` in the ops repository. Run at onboarding, after every KEK rotation, and monthly (above the annual minimum in PRD-021). Target RTO ≤ 8 h for Professional; expected minutes (`ASSUMED` until timed in Phase 5).

## Consequences

- No new application dependency; one new container image in the hosted profile (`rclone`).
- `scripts/backup-smoke.mjs` (`test:backup`) grows cases: encrypt → decrypt round trip, KEK rotation via `_PREVIOUS`, plain-snapshot restore still works, `check-backup` with wrong KEK fails. All in `mkdtemp`.
- Losing both KEK and vault = unrecoverable backups by design; the runbook makes the KEK's vault entry a dual-control item (SOC 2 evidence).
- Sovereign customers sign that they hold the KEK; exit hand-over (ADR-002) gives hosted customers their DEK unwrapped under a key they supply (or a one-time passphrase over a separate channel).

## Interface contracts

Env (new): `ASSETS_BACKUP_KEK` (required in production), `ASSETS_BACKUP_KEK_PREVIOUS` (optional, rotation), `ASSETS_BACKUP_ENCRYPTION` (`on` default; `off` only outside production), `ASSETS_OFFSITE_REMOTE` (rclone `remote:bucket/prefix`; sidecar only), `RCLONE_CONFIG_*` (sidecar only). Existing `ASSETS_BACKUP_DIR`, `ASSETS_BACKUP_HOURLY_COUNT`, `ASSETS_BACKUP_DAILY_COUNT`, `ASSETS_BACKUP_MAX_AGE_MINUTES`, `ASSETS_ADMIN_BACKUP_DIR` unchanged.

Files: `backup/keys/dek-<id>.json`, `backup/latest.sqlite.enc`, `backup/hourly/*.sqlite.enc`, `backup/daily/*.sqlite.enc`, `backup/manual/*.sqlite(.enc)`, `backup/manifest.json` (+`encryption`). Evidence record schema as above.

No schema migration. `schema-v11-contract.json` unchanged.

## Rollback

Set `ASSETS_BACKUP_ENCRYPTION=off` is not allowed in production; rollback is the previous image, which keeps writing plaintext `latest.sqlite` beside the `.enc` history (different filenames, nothing overwritten). Encrypted snapshots remain restorable with `restore.mjs` from the new image at any time.

## Gate and owner

Owner `backend-data-engineer` (scripts), `saas-architect` (runbook, evidence format). Gate: `security-compliance-engineer` reviews the key hierarchy, rotation and the restore evidence; the Enterprise 1.0 gate requires one timed restore in each committed region recorded in `restore-evidence/`.
