import 'server-only';

import fs from 'node:fs';
import path from 'node:path';

export function resolveWritableDbPath() {
  const databasePath = process.env.ASSETS_DB_PATH || path.join(process.cwd(), 'data', 'assets.sqlite');
  // Next.js evaluates server modules in parallel build workers. They must not
  // migrate or change journal mode on the same temporary SQLite database.
  const configuredPath = process.env.npm_lifecycle_event === 'build'
    ? `${databasePath}.${process.pid}`
    : databasePath;

  try {
    fs.mkdirSync(path.dirname(configuredPath), { recursive: true });
    return configuredPath;
  } catch (error) {
    const isPermissionError = error instanceof Error && 'code' in error && error.code === 'EACCES';
    if (process.env.npm_lifecycle_event !== 'build' || !isPermissionError) throw error;

    const fallbackPath = path.join(process.cwd(), '.next', `assets-build.sqlite.${process.pid}`);
    fs.mkdirSync(path.dirname(fallbackPath), { recursive: true });
    return fallbackPath;
  }
}

export function resolveWritableDataDir() {
  return path.dirname(resolveWritableDbPath());
}
