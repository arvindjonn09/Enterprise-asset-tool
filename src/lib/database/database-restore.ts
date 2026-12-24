import "server-only";

import crypto from "node:crypto";
import { chmod, copyFile, link, mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import { ASSET_SCHEMA_VERSION } from "@/lib/assets/asset-management";
import { schemaV11IsCompatible } from "@/lib/database/schema-v11-compatibility";
import { getDb } from "@/lib/database/assets-db";
import { resolveWritableDataDir } from "@/lib/database/db-path";
import { helpFilesDirectory, snapshotHelpFiles, validateHelpFiles } from "./help-files-backup.mjs";
import { PublicError } from "@/lib/http/http-errors";
import { hasAssetModelDuplicates, modelCollisionMessage } from "@/core/database/migrations/asset-model-uniqueness";

export const MAX_DATABASE_BACKUP_BYTES = 100 * 1024 * 1024;

type Administrator = { id: string; companyId: string | null };

function backupDirectory() {
  return process.env.ASSETS_ADMIN_BACKUP_DIR || path.join(resolveWritableDataDir(), "backup", "manual");
}

function stamp() {
  return new Date().toISOString().replaceAll(":", "-").replace(/\.\d{3}Z$/, "Z");
}

function validateBackup(filePath: string, actor?: Administrator) {
  let backup: Database.Database | undefined;
  try {
    backup = new Database(filePath, { readonly: true, fileMustExist: true });
    const integrity = backup.pragma("integrity_check", { simple: true });
    if (integrity !== "ok") throw new PublicError(`Backup integrity check failed: ${integrity}`);
    const tables = new Set(
      (backup.prepare("select name from sqlite_master where type='table'").all() as Array<{ name: string }>).map(
        (row) => row.name,
      ),
    );
    for (const required of ["companies", "users", "sessions", "assets", "schema_migrations"]) {
      if (!tables.has(required)) throw new PublicError("Choose a complete Asset Management SQLite backup.");
    }
    const schema = backup
      .prepare("select version from schema_migrations where name='asset-management'")
      .get() as { version: number } | undefined;
    if (!schema || (schema.version > ASSET_SCHEMA_VERSION &&
      !(schema.version === 11 && schemaV11IsCompatible(backup)))) {
      throw new PublicError("This backup was created by an unsupported application version.");
    }
    if (actor && !backup.prepare(`select 1 from users join companies on companies.id=users.company_id
      where users.id=? and users.company_id=? and users.role='company_admin'`).get(actor.id, actor.companyId)) {
      throw new PublicError("This backup does not contain your current administrator account and organisation.");
    }
    if (hasAssetModelDuplicates(backup)) throw new PublicError(modelCollisionMessage);
  } catch (error) {
    if (error instanceof PublicError) throw error;
    throw new PublicError("Choose a valid, complete Asset Management SQLite backup.");
  } finally {
    backup?.close();
  }
}

function setStandaloneJournal(filePath: string) {
  const backup = new Database(filePath, { fileMustExist: true });
  try {
    backup.pragma("journal_mode = DELETE");
  } finally {
    backup.close();
  }
}

async function removeDatabaseFile(filePath: string) {
  await Promise.all([
    rm(filePath, { force: true }),
    rm(`${filePath}-shm`, { force: true }),
    rm(`${filePath}-wal`, { force: true }),
  ]);
}

export async function stageDatabaseRestore(file: File, actor: Administrator) {
  if (!actor.companyId) throw new PublicError("Organisation context is required.");
  if (!file.size) throw new PublicError("Choose a non-empty SQLite backup.");
  if (file.size > MAX_DATABASE_BACKUP_BYTES) throw new PublicError("The backup must be 100 MB or smaller.", 413);

  const directory = backupDirectory();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const restorePending = path.join(directory, "restore-pending.sqlite");
  const uploadPartial = path.join(directory, `.restore-upload-${crypto.randomUUID()}.partial`);
  const uploaded = path.join(directory, `uploaded-${stamp()}-${crypto.randomUUID()}.sqlite`);
  const safetyPartial = path.join(directory, `.safety-${crypto.randomUUID()}.partial`);
  const safety = path.join(directory, `assets-before-restore-${stamp()}-${crypto.randomUUID()}.sqlite`);
  const pendingPartial = `${restorePending}.${crypto.randomUUID()}.partial`;

  await rm(uploadPartial, { force: true });
  try {
    await writeFile(uploadPartial, Buffer.from(await file.arrayBuffer()), { mode: 0o600 });
    await chmod(uploadPartial, 0o600);
    validateBackup(uploadPartial, actor);

    const live = getDb();
    const fileCheck = new Database(uploadPartial, { readonly: true, fileMustExist: true });
    try {
      await validateHelpFiles(fileCheck, helpFilesDirectory(live.name));
    } catch {
      throw new PublicError("This backup references documentation files missing from this installation. Restore the SQLite backup with its .help-resources folder using the offline restore command.");
    } finally { fileCheck.close(); }
    const administrator = live.prepare(`select id,company_id,first_name,last_name,email,role,status,password_hash,
      must_change_password,email_verified_at,created_at,updated_at,version from users where id=? and company_id=?`)
      .get(actor.id, actor.companyId) as Record<string, unknown> | undefined;
    if (!administrator) throw new PublicError("Administrator account not found.");
    const sessions = live.prepare(`select id,company_id,user_id,session_hash,expires_at,ip_address,user_agent,created_at
      from sessions where user_id=? and company_id=? and expires_at>?`).all(actor.id, actor.companyId, new Date().toISOString()) as Array<Record<string, unknown>>;

    const staged = new Database(uploadPartial);
    try {
      staged.pragma("foreign_keys = ON");
      staged.transaction(() => {
        staged.prepare(`update users set first_name=?,last_name=?,email=?,role=?,status=?,password_hash=?,
          must_change_password=?,email_verified_at=?,created_at=?,updated_at=?,version=? where id=? and company_id=?`).run(
          administrator.first_name, administrator.last_name, administrator.email, administrator.role,
          administrator.status, administrator.password_hash, administrator.must_change_password,
          administrator.email_verified_at, administrator.created_at, administrator.updated_at,
          administrator.version, actor.id, actor.companyId,
        );
        staged.prepare("delete from sessions").run();
        staged.prepare("delete from email_verifications").run();
        staged.prepare("delete from login_attempts").run();
        const insertSession = staged.prepare(`insert into sessions
          (id,company_id,user_id,session_hash,expires_at,ip_address,user_agent,created_at) values (?,?,?,?,?,?,?,?)`);
        for (const session of sessions) insertSession.run(
          session.id, session.company_id, session.user_id, session.session_hash, session.expires_at,
          session.ip_address, session.user_agent, session.created_at,
        );
        staged.prepare(`insert into audit_logs
          (id,company_id,actor_user_id,action,target_type,target_id,metadata,created_at)
          values (?,?,?,'database_restore_staged','database',?,?,?)`).run(
          `audit_${crypto.randomBytes(16).toString("hex")}`, actor.companyId, actor.id,
          actor.companyId, JSON.stringify({ uploadedFile: file.name, size: file.size }), new Date().toISOString(),
        );
      })();
      staged.pragma("journal_mode = DELETE");
    } finally {
      staged.close();
    }
    validateBackup(uploadPartial, actor);
    await rename(uploadPartial, uploaded);

    await live.backup(safetyPartial);
    setStandaloneJournal(safetyPartial);
    validateBackup(safetyPartial);
    await chmod(safetyPartial, 0o600);
    const safetyDatabase = new Database(safetyPartial, { readonly: true, fileMustExist: true });
    try { await snapshotHelpFiles(safetyDatabase, helpFilesDirectory(live.name), safety); }
    finally { safetyDatabase.close(); }
    await rename(safetyPartial, safety);

    await rm(pendingPartial, { force: true });
    await copyFile(uploaded, pendingPartial);
    await chmod(pendingPartial, 0o600);
    try { await link(pendingPartial, restorePending); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new PublicError("A restore is already pending. Restart to apply it before staging another backup.");
      throw error;
    }
    await rm(pendingPartial);
    return { uploaded: path.basename(uploaded), safetyBackup: path.basename(safety) };
  } catch (error) {
    await removeDatabaseFile(uploadPartial);
    await removeDatabaseFile(safetyPartial);
    await removeDatabaseFile(pendingPartial);
    throw error;
  }
}

