// Read-only diagnostics. Never print account identifiers, passwords, or hashes.
const fs = require('node:fs');
const Database = require('/app/node_modules/better-sqlite3');
const bcrypt = require('/app/node_modules/bcryptjs');
const db = new Database('/app/data/assets.sqlite', { readonly: true, fileMustExist: true });
function readSettings(filename) {
  const settings = {};
  for (const line of fs.readFileSync(filename, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z_]+)=(.*)$/);
    if (match) settings[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return settings;
}
for (const [label, settings] of [['Current configured administrator', readSettings('/workspace/.env.docker')], ['Migrated configured administrator', readSettings('/workspace/.env.production')]]) {
  const email = settings.ASSETS_ADMIN_EMAIL?.trim().toLowerCase();
  const password = settings.ASSETS_ADMIN_PASSWORD;
  const user = email ? db.prepare('select password_hash,status from users where email=?').get(email) : undefined;
  console.log(`${label}: account present=${!!user}, configured password matches=${!!(user?.password_hash && password && bcrypt.compareSync(password, user.password_hash))}, account active=${user?.status === 'active'}`);
}
db.close();
