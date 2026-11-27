import type Database from 'better-sqlite3';
import { migrateHelpResources as migrate } from '@/lib/help-resources/core.mjs';

export function migrateHelpResources(db: Database.Database) { migrate(db); }
