import type Database from "better-sqlite3";
import contract from "./schema-v11-contract.json";

// Version 11 retains the version 10 schema and adds disposal vendor tables.
// Validate the schema used by this build without running older migrations or
// changing the imported database's migration ledger.
export function schemaV11IsCompatible(database: Database.Database) {
  for (const [table, requiredColumns] of Object.entries(contract)) {
    const columns = database.prepare(`pragma table_info("${table}")`).all() as
      Array<{ name: string; type: string }>;
    if (!requiredColumns.every(required => columns.some(column =>
      column.name === required.name && column.type.toLowerCase() === required.type.toLowerCase()
    ))) return false;
  }
  return true;
}
