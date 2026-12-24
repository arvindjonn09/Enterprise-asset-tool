import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { hasAssetModelDuplicates, migrateAssetModelUniqueness, modelCollisionMessage } from '../src/core/database/migrations/asset-model-uniqueness.ts';
import { migrateAssetModelCategory } from '../src/core/database/migrations/asset-model-category.ts';
import { assetModelIsReferenced, listAssetModelCatalogue } from '../src/lib/assets/asset-model-catalogue.ts';
import { repairConcatenatedModels } from './repair-concatenated-asset-models.mjs';

const categoryDb = new Database(':memory:');
try {
  categoryDb.exec(`
    create table company_reference_items (id text primary key, company_id text, type text, name text, parent_name text);
    create table assets (id text primary key, company_id text, brand text, model text, type text);
    insert into company_reference_items values
      ('monitor', 'a', 'model', 'DELL-E2222HS', 'Dell'),
      ('server', 'a', 'model', 'PowerEdge T430', 'Dell'),
      ('in_use', 'a', 'model', 'Dell-Fixture Model', 'Dell'),
      ('ambiguous', 'a', 'model', 'Latitude Fixture', 'Dell'),
      ('unbranded', 'a', 'model', 'Fixture Model', null);
    insert into assets values
      ('one', 'a', 'DELL ', ' fixture  model ', 'Dock'),
      ('two', 'b', 'Dell', 'Fixture Model', 'Desktop'),
      ('three', 'a', 'Dell', 'Latitude Fixture', 'Laptop'),
      ('four', 'a', 'Dell', 'Latitude Fixture', 'Desktop');
  `);
  migrateAssetModelCategory(categoryDb);
  const rows = Object.fromEntries(listAssetModelCatalogue(categoryDb, 'a').map(row => [row.id, row]));
  assert.equal(rows.monitor.category, 'Monitor');
  assert.equal(rows.server.category, 'Server');
  assert.equal(rows.in_use.category, 'Peripheral');
  assert.equal(rows.ambiguous.category, '');
  assert.equal(rows.in_use.assetsInUse, 1);
  assert.equal(rows.unbranded.assetsInUse, 1);
  assert.equal(assetModelIsReferenced(categoryDb, 'b', 'in_use'), false);
  assert.equal(assetModelIsReferenced(categoryDb, 'a', 'in_use'), true);
  categoryDb.prepare("update company_reference_items set model_category='Peripheral' where id='monitor'").run();
  migrateAssetModelCategory(categoryDb);
  assert.equal(listAssetModelCatalogue(categoryDb, 'a').find(row => row.id === 'monitor').category, 'Peripheral');
} finally {
  categoryDb.close();
}

const legacyCategoryDb = new Database(':memory:');
try {
  legacyCategoryDb.exec(`
    create table company_reference_items (id text primary key, company_id text, type text, name text, parent_name text,
      model_category text check (model_category in ('Laptop', 'Desktop', 'Monitor', 'Server', 'Peripheral')));
    create table assets (id text primary key, company_id text, brand text, model text, type text);
    insert into company_reference_items values ('legacy', 'a', 'model', 'Fixture Dock', 'Dell', 'Peripheral');
  `);
  migrateAssetModelCategory(legacyCategoryDb);
  assert.equal(listAssetModelCatalogue(legacyCategoryDb, 'a')[0].category, 'Peripheral');
  legacyCategoryDb.prepare("update company_reference_items set model_device_type='Dock' where id='legacy'").run();
  migrateAssetModelCategory(legacyCategoryDb);
  assert.equal(listAssetModelCatalogue(legacyCategoryDb, 'a')[0].category, 'Dock');
  assert.equal(legacyCategoryDb.prepare('select model_category from company_reference_items').pluck().get(), 'Peripheral');
  assert.throws(() => legacyCategoryDb.exec("update company_reference_items set model_device_type='Invalid'"), /CHECK constraint failed/);
  legacyCategoryDb.exec(`
    update company_reference_items set model_category='Monitor' where id='legacy';
    update company_reference_items set model_category='Peripheral' where id='legacy';
  `);
  assert.equal(listAssetModelCatalogue(legacyCategoryDb, 'a')[0].category, 'Peripheral');
} finally {
  legacyCategoryDb.close();
}

const db = new Database(':memory:');
try {
  db.exec(`
    create table company_reference_items (
      id text primary key, company_id text not null,
      type text not null check(type in ('brand','model','vendor','vendor_employee')),
      name text not null, parent_name text, version integer not null default 1,
      unique(company_id, type, name)
    );
    create table purchases (id text primary key, vendor_id text references company_reference_items(id));
    create table assets (
      id text primary key, company_id text, brand text, model text, version integer, updated_at text
    );
    create table reference_events (id text);
    create trigger reference_inserted after insert on company_reference_items
    begin insert into reference_events values(new.id); end;
    insert into company_reference_items values ('vendor', 'org', 'vendor', 'Vendor', null, 7);
    insert into purchases values ('purchase', 'vendor');
  `);
  const model = db.prepare("insert into company_reference_items values (?, ?, 'model', ?, ?, 1)");
  const known = 'Dell Latitude 7400Dell Latitude 7400 Touch';
  model.run('bad', 'org', known, 'Dell');
  model.run('latitude', 'org', 'Dell Latitude 7400', 'Dell');
  model.run('touch', 'org', 'Dell Latitude 7400 Touch', 'Dell');
  model.run('generic', 'org', 'Dell Latitude 7400 TouchDell Latitude 7400', 'Dell');
  model.run('no-target', 'org', 'Dell Latitude 7430Dell Precision 5750', 'Dell');
  model.run('duplicate-bad', 'org', known.toLowerCase(), 'dell');
  assert.deepEqual(repairConcatenatedModels(db).find(row => row.id === 'bad').conflictingSourceIds, ['duplicate-bad']);
  assert.throws(() => repairConcatenatedModels(db, { mode: 'apply', decisions: { bad: {} } }), /competing catalogue rows/);
  db.prepare("delete from company_reference_items where id = 'duplicate-bad'").run();
  model.run('old-duplicate', 'org', ' dell latitude 7400 ', 'DELL ');
  assert.equal(hasAssetModelDuplicates(db), true);
  assert.throws(() => migrateAssetModelUniqueness(db), { message: modelCollisionMessage });
  assert.equal(db.prepare("select count(*) as count from company_reference_items").get().count, 7);
  db.prepare("delete from company_reference_items where id = 'old-duplicate'").run();
  migrateAssetModelUniqueness(db);
  migrateAssetModelUniqueness(db);
  assert.equal(hasAssetModelDuplicates(db), false);
  assert.equal(db.prepare("select version from company_reference_items where id='vendor'").get().version, 7);
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
  assert.throws(() => model.run('duplicate', 'org', ' dell latitude 7400 ', 'DELL '), /idx_reference_model_brand_name/);
  model.run('same-other-brand', 'org', 'Dell Latitude 7400', 'Different Brand');
  assert.equal(db.prepare("select count(*) as count from reference_events where id = 'same-other-brand'").get().count, 1);

  const addAsset = db.prepare("insert into assets values (?, ?, ?, ?, 3, 'before')");
  addAsset.run('first', 'org', 'dell', known);
  addAsset.run('second', 'org', 'Dell', known);
  addAsset.run('other-org', 'elsewhere', 'Dell', known);
  addAsset.run('unmatched', 'org', 'Unmatched', known);
  const draft = repairConcatenatedModels(db);
  assert.equal(draft.find(row => row.id === 'bad').affectedAssetCount, 3);
  assert.deepEqual(draft.find(row => row.id === 'bad').unmatchedBrandAssets, [{ id: 'unmatched', brand: 'Unmatched' }]);
  assert.equal(draft.find(row => row.id === 'generic').candidates.length, 2);
  assert.equal(draft.find(row => row.id === 'no-target').missing.length, 2);
  const verify = db.prepare('select model, version from assets where id = ?');
  const apply = (decisions, journal = () => assert.fail('Changes should be blocked')) =>
    repairConcatenatedModels(db, { mode: 'apply', decisions, journal });
  assert.throws(() => apply({ bad: { first: 'latitude', second: 'touch' } }), /unmatched asset brands/);
  db.prepare("update assets set brand = 'Dell' where id = 'unmatched'").run();
  assert.throws(() => apply({ bad: { first: 'latitude' } }), /each asset/);
  assert.throws(() => apply({ 'no-target': {} }), /missing component models/);
  const decisions = { bad: { first: 'latitude', second: 'touch', unmatched: 'latitude' }, generic: {} };
  assert.throws(() => apply(decisions, () => { throw new Error('No journal'); }), /No journal/);
  assert.equal(verify.get('first').model, known);
  let journal;
  assert.deepEqual(apply(decisions, changes => { journal = changes; }), { deleted: 2, updatedAssets: 3 });
  assert.deepEqual(verify.get('first'), { model: 'Dell Latitude 7400', version: 4 });
  assert.equal(verify.get('second').model, 'Dell Latitude 7400 Touch');
  assert.equal(verify.get('other-org').model, known);
  assert.deepEqual(apply(decisions), { deleted: 0, updatedAssets: 0 });
  assert.equal(repairConcatenatedModels(db).some(row => row.id === 'bad'), false);
  db.prepare("update assets set version = 5 where id = 'first'").run();
  const undo = () => repairConcatenatedModels(db, { mode: 'rollback', journal });
  assert.throws(undo, /has changed since the repair/);
  db.prepare("update assets set version = 4 where id = 'first'").run();
  assert.deepEqual(undo(), { restored: 2 });
  assert.deepEqual(verify.get('first'), { model: known, version: 5 });
  assert.equal(repairConcatenatedModels(db).find(row => row.id === 'bad').affectedAssetCount, 3);
  assert.deepEqual(undo(), { restored: 0 });

  const nested = 'Dell Inspiron 15 3567Dell InDell Inspiron G5spiron 7000';
  model.run('nested', 'org', nested, 'Dell');
  model.run('inspiron', 'org', 'Dell Inspiron 15 3567', 'Dell');
  model.run('7000', 'org', 'Dell Inspiron 7000', 'Dell');
  model.run('g5', 'org', 'Dell Inspiron G5', 'Dell');
  addAsset.run('nested-asset', 'org', 'Dell', nested);
  const scratch = await realpath(tmpdir());
  const work = await mkdtemp(path.join(scratch, 'igt-model-repair-cli-'));
  try {
    const fixture = path.join(work, 'fixture.sqlite');
    const decisionsFile = path.join(work, 'decisions.json');
    const undoFile = path.join(work, 'undo.json');
    await db.backup(fixture);
    const cli = (...args) => JSON.parse(execFileSync(process.execPath,
      ['scripts/repair-concatenated-asset-models.mjs', fixture, ...args], { encoding: 'utf8' }));
    const nestedReport = cli().find(row => row.id === 'nested');
    assert.equal(nestedReport.affectedAssetCount, 1);
    assert.deepEqual(new Set(nestedReport.candidates.map(({ id }) => id)), new Set(['inspiron', '7000', 'g5']));
    await writeFile(decisionsFile, JSON.stringify({ nested: { 'nested-asset': 'g5' } }));
    assert.deepEqual(cli('--apply', decisionsFile, undoFile), { deleted: 1, updatedAssets: 1 });
    assert.deepEqual(cli('--apply', decisionsFile, undoFile), { deleted: 0, updatedAssets: 0 });
    assert.deepEqual(cli('--rollback', undoFile), { restored: 1 });
    assert.equal(cli().find(row => row.id === 'nested').affectedAssetCount, 1);
  } finally {
    assert.equal(path.dirname(await realpath(work)), scratch);
    assert.ok(path.basename(work).startsWith('igt-model-repair-cli-'));
    await rm(work, { recursive: true, force: true });
  }
  console.log('PASS: legacy uniqueness upgrade, foreign keys, dry run, approved remapping, idempotency, guarded rollback, and CLI undo file.');
} finally {
  db.close();
}
