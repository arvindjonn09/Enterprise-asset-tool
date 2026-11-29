// Instance-side admin CLI (ADR-002 control plane).
//
// One instance holds one organisation (ADR-001). These commands are run on the
// instance, normally inside the container:
//   docker compose exec assets-web node scripts/instance-admin.mjs <command>
//
// Commands (ADR-002 "Instance-side admin commands"):
//   suspend            Set the organisation status to 'suspended'.
//   resume             Set the organisation status back to 'active'.
//   usage [--json]     Print { managedAssets, activeUsers, dbBytes } for billing.
//   status             Print the organisation's current status and identity.
//
// Not yet available (require unbuilt work; the CLI reports this honestly):
//   create-token / revoke-token  -> needs the api_tokens store (ADR-004).
//   export                       -> needs the encrypted snapshot format (ADR-005).

import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';

const DB_PATH = process.env.ASSETS_DB_PATH || 'data/assets.sqlite';
// Managed-asset exclusion mirrors generateWarrantyAlerts in notification-worker.mjs
// and ADR-001 (PRD-033): decommissioned/disposed assets are not "managed".
const UNMANAGED_STATUSES = ['Disposed', 'Decommissioned'];

function openDb() {
  if (!fs.existsSync(DB_PATH)) {
    fail(`Database not found at ${DB_PATH}. Set ASSETS_DB_PATH or run from the instance root.`);
  }
  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  return db;
}

function fail(message) {
  process.stderr.write(`instance-admin: ${message}\n`);
  process.exit(1);
}

function nowIso() {
  return new Date().toISOString();
}

// Resolve the single organisation this instance serves (ADR-001: one per instance).
function resolveCompany(db) {
  const companies = db.prepare('select id, name, slug, status from companies').all();
  if (companies.length === 0) fail('No organisation exists in this instance database.');
  if (companies.length === 1) return companies[0];
  const preferred = process.env.ASSETS_COMPANY_SLUG || 'organisation';
  const match = companies.find((c) => c.slug === preferred);
  if (match) return match;
  fail(
    `Multiple organisations found; set ASSETS_COMPANY_SLUG to one of: ${companies
      .map((c) => c.slug)
      .join(', ')}`,
  );
}

function recordAudit(db, company, action, metadata) {
  db.prepare(
    `insert into audit_logs
       (id, company_id, actor_user_id, action, target_type, target_id, ip_address, metadata, created_at)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `audit_${crypto.randomBytes(16).toString('hex')}`,
    company.id,
    null, // CLI operator, not an application user
    action,
    'company',
    company.id,
    null,
    JSON.stringify({ via: 'instance-admin', ...metadata }),
    nowIso(),
  );
}

function setStatus(targetStatus, action) {
  const db = openDb();
  try {
    const company = resolveCompany(db);
    if (company.status === targetStatus) {
      process.stdout.write(`Organisation "${company.name}" is already ${targetStatus}.\n`);
      return;
    }
    const previous = company.status;
    db.transaction(() => {
      db.prepare('update companies set status = ?, updated_at = ? where id = ?').run(
        targetStatus,
        nowIso(),
        company.id,
      );
      recordAudit(db, company, action, { from: previous, to: targetStatus });
    })();
    process.stdout.write(
      `Organisation "${company.name}" (${company.slug}): ${previous} -> ${targetStatus}.\n`,
    );
  } finally {
    db.close();
  }
}

function computeUsage(db, company) {
  const managedAssets = db
    .prepare(
      `select count(*) as n from assets
       where company_id = ?
         and status not in (${UNMANAGED_STATUSES.map(() => '?').join(', ')})`,
    )
    .get(company.id, ...UNMANAGED_STATUSES).n;
  const activeUsers = db
    .prepare("select count(*) as n from users where company_id = ? and status = 'active'")
    .get(company.id).n;
  const pageCount = db.pragma('page_count', { simple: true });
  const pageSize = db.pragma('page_size', { simple: true });
  const dbBytes = Number(pageCount) * Number(pageSize);
  return { managedAssets, activeUsers, dbBytes };
}

function usage(args) {
  const db = openDb();
  try {
    const company = resolveCompany(db);
    const result = computeUsage(db, company);
    if (args.includes('--json') || args.includes('--quiet')) {
      process.stdout.write(`${JSON.stringify(result)}\n`);
    } else {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    }
  } finally {
    db.close();
  }
}

function status() {
  const db = openDb();
  try {
    const company = resolveCompany(db);
    process.stdout.write(
      `${JSON.stringify(
        {
          organisationName: company.name,
          slug: company.slug,
          status: company.status,
          instanceId: process.env.ASSETS_INSTANCE_ID || null,
          region: process.env.ASSETS_REGION || null,
          plan: process.env.ASSETS_PLAN || null,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    db.close();
  }
}

function notYet(command, adr) {
  fail(
    `"${command}" is not implemented yet: it requires ${adr}. ` +
      'Run "usage", "status", "suspend" or "resume" for now.',
  );
}

function help() {
  process.stdout.write(
    [
      'instance-admin — per-instance operations (ADR-002)',
      '',
      'Usage: node scripts/instance-admin.mjs <command> [options]',
      '',
      'Commands:',
      '  suspend            Set the organisation status to "suspended".',
      '  resume             Set the organisation status back to "active".',
      '  usage [--json]     Print { managedAssets, activeUsers, dbBytes }.',
      '  status             Print the organisation status and instance identity.',
      '  create-token       Not yet available (needs api_tokens — ADR-004).',
      '  revoke-token       Not yet available (needs api_tokens — ADR-004).',
      '  export             Not yet available (needs encrypted snapshots — ADR-005).',
      '',
    ].join('\n'),
  );
}

function main() {
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case 'suspend':
      return setStatus('suspended', 'ops_suspend');
    case 'resume':
      return setStatus('active', 'ops_resume');
    case 'usage':
      return usage(args);
    case 'status':
      return status();
    case 'create-token':
    case 'revoke-token':
      return notYet(command, 'the api_tokens store (ADR-004)');
    case 'export':
      return notYet(command, 'the encrypted snapshot format (ADR-005)');
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      return help();
    default:
      fail(`Unknown command "${command}". Run "help" to list commands.`);
  }
}

main();
