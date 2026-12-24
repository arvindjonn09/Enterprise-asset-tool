const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { stripTypeScriptTypes } = require('node:module');
const Database = require('/app/node_modules/better-sqlite3');
const root = '/workspace';
const sourcePaths = {
  "asset-management.ts": "src/lib/assets/asset-management.ts",
  "offboarding-core.mjs": "src/lib/offboarding/offboarding-core.mjs",
  "financial-schema.ts": "src/lib/finance/financial-schema.ts",
  "mailbox-settings.mjs": "src/lib/microsoft/mailbox-settings.mjs",
  "assets-db.ts": "src/lib/database/assets-db.ts",
  "asset-model-uniqueness.ts": "src/core/database/migrations/asset-model-uniqueness.ts",
  "schema-v11-compatibility.ts": "src/lib/database/schema-v11-compatibility.ts",
  "schema-v11-contract.json": "src/lib/database/schema-v11-contract.json"
};
const source = name => fs.readFileSync(`${root}/${sourcePaths[name]}`, 'utf8');
const between = (text, start, end) => text.slice(text.indexOf(start), text.indexOf(end));
const context = vm.createContext({ Database, resolveWritableDbPath: () => ':memory:' });
function load(text) {
  vm.runInContext(stripTypeScriptTypes(text.replace(/\bexport /g, '')), context);
}
load(source('asset-model-uniqueness.ts').slice(source('asset-model-uniqueness.ts').indexOf('const legacyUnique')));
load('let db; ' + between(source('assets-db.ts'), 'export function getDb()', 'export function randomId'));
const financial = source('financial-schema.ts');
load(`const migrateFinancialSchema = (() => { ${financial.slice(financial.indexOf('function ensureColumn'))} return migrateFinancialSchema; })();`);
load(between(source('offboarding-core.mjs'), 'export function migrateOffboarding', 'export function parseEndDate'));
load(between(source('mailbox-settings.mjs'), 'export function migrateMailboxSettings', 'export function mailboxConfig'));
const assetSource = source('asset-management.ts');
context.contract = JSON.parse(source('schema-v11-contract.json'));
load(source('schema-v11-compatibility.ts').slice(source('schema-v11-compatibility.ts').indexOf('export function')));
load(between(assetSource, 'function ensureColumn', 'export function assetLifecycleIsConsistent'));
vm.runInContext('migrateAssetManagementSchema()', context);
const generated = vm.runInContext('getDb()', context);
const actual = new Database('/app/data/assets.sqlite', { readonly: true, fileMustExist: true });
const tables = generated.prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%' order by name").all();
const missing = [];
// Startup owns these additive tables, outside migrateAssetManagementSchema.
const manifest = Object.fromEntries(Object.entries(context.contract).filter(([name]) => name.startsWith('kb_')));
for (const { name } of tables) {
  const columns = generated.prepare(`pragma table_info("${name}")`).all();
  manifest[name] = columns.map(c => ({ name: c.name, type: c.type }));
  const actualColumns = actual.prepare(`pragma table_info("${name}")`).all();
  for (const column of columns) {
    const found = actualColumns.find(c => c.name === column.name);
    if (!found) missing.push(`${name}.${column.name}`);
    else if (found.type.toLowerCase() !== column.type.toLowerCase()) missing.push(`${name}.${column.name}: type mismatch`);
  }
}
console.log('Missing required schema:', JSON.stringify(missing));
for (const { name, type, sql } of generated.prepare("select name,type,sql from sqlite_master where type in ('trigger','index') and sql is not null order by name").all()) {
  const found = actual.prepare('select sql from sqlite_master where name=? and type=?').get(name, type);
  const normalize = text => text.toLowerCase().replace(/\s+/g, ' ').replace(/create (trigger|index|unique index) if not exists/g, 'create $1').trim();
  if (!found) console.log('Missing schema object:', name);
  else if (normalize(sql) !== normalize(found.sql)) console.log('Different schema object:', name);
}
console.log('Extra tables:', JSON.stringify(actual.prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%'").all().map(r => r.name).filter(n => !(n in manifest))));
fs.writeFileSync(`${root}/src/lib/database/schema-v11-contract.json`, JSON.stringify(manifest, null, 2) + '\n');
context.actualDatabase = actual;
const originalLedger = actual.prepare('select * from schema_migrations order by name').all();
vm.runInContext('db = actualDatabase; schemaReady = false; migrateAssetManagementSchema()', context);
assert.equal(vm.runInContext('assetSchemaIsCurrent()', context), true);
assert.deepEqual(actual.prepare('select * from schema_migrations order by name').all(), originalLedger);
assert.equal(actual.prepare('select total_changes() as changes').get().changes, 0);
console.log('Imported version 11 accepted through a read-only connection; migration ledger unchanged.');
context.testDatabase = generated;
vm.runInContext('db = testDatabase; schemaReady = false', context);
generated.prepare("update schema_migrations set version=12 where name='asset-management'").run();
assert.throws(() => vm.runInContext('migrateAssetManagementSchema()', context), /newer than/);
assert.equal(vm.runInContext('assetSchemaIsCurrent()', context), false);
generated.prepare("update schema_migrations set version=11 where name='asset-management'").run();
generated.exec('alter table asset_notifications drop column details_json');
assert.throws(() => vm.runInContext('migrateAssetManagementSchema()', context), /newer than/);
assert.equal(vm.runInContext('assetSchemaIsCurrent()', context), false);
console.log('Unsupported newer schemas and incomplete version 11 schemas rejected.');
actual.close();
generated.close();
if (missing.length) process.exit(1);
