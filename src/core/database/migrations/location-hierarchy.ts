import type Database from "better-sqlite3";

// Additive migration: existing site names and all historical records stay intact.
export function migrateLocationHierarchy(db: Database.Database) {
  db.exec(`create table if not exists company_location_hierarchy (
    company_id text not null,
    location text not null collate nocase,
    region text not null default 'APAC',
    country text not null default '',
    area text not null default '',
    primary key (company_id, location)
  )`);
}
