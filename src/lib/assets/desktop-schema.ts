import type Database from "better-sqlite3";

/** Additive extension; leave the imported v11 asset-management ledger intact. */
export function migrateDesktopSchema(database: Database.Database) {
  const columns = new Set((database.prepare('pragma table_info(assets)').all() as Array<{ name: string }>).map(c => c.name));
  database.transaction(() => {
    for (const [name, definition] of Object.entries({ asset_owner: "text", place: "text", storage_disks: "text", storage_known: "integer", import_source: "text", review_warnings: "text" })) {
      if (!columns.has(name)) database.exec(`alter table assets add column ${name} ${definition}`);
    }
    database.exec(`create table if not exists asset_import_records (
      id text primary key, company_id text not null, asset_id text not null,
      source_fingerprint text not null, source_json text not null, created_by text not null, created_at text not null,
      unique(company_id,source_fingerprint), foreign key(asset_id) references assets(id)
    )`);
    database.prepare(`insert into schema_migrations(name,version,applied_at) values ('desktop-register',1,?)
      on conflict(name) do nothing`).run(new Date().toISOString());
  })();
}
