import type Database from 'better-sqlite3';
import { migrateKnowledgeBase as migrate } from '@/lib/knowledge-base/core.mjs';

export function migrateKnowledgeBase(db: Database.Database) {
  migrate(db);
}
