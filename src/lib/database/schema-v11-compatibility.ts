import type Database from "better-sqlite3";
import contract from "./schema-v11-contract.json";

// Version 11 retains the version 10 schema and adds disposal vendor tables.
// Validate the schema used by this build without running older migrations or
// changing the imported database's migration ledger.
export function schemaV11IsCompatible(database: Database.Database) {
  // Older backups predate the feature. If any knowledge table exists, validate the full set.
  const hasKnowledgeBase = Boolean(database.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name IN ('kb_entries', 'kb_entry_events', 'kb_pins')"
  ).get());
  for (const [table, requiredColumns] of Object.entries(contract)) {
    if (!hasKnowledgeBase && table.startsWith("kb_")) continue;
    const columns = database.prepare(`pragma table_info("${table}")`).all() as
      Array<{ name: string; type: string }>;
    if (!requiredColumns.every(required => columns.some(column =>
      column.name === required.name && column.type.toLowerCase() === required.type.toLowerCase()
    ))) return false;
  }
  return true;
}
