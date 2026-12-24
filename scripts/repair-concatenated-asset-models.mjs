import { isDeepStrictEqual } from 'node:util';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';

const known = new Map([
  ['dell inspiron 15 3567dell indell inspiron g5spiron 7000', ['Dell Inspiron 15 3567', 'Dell Inspiron 7000', 'Dell Inspiron G5']],
  ['dell inspiron 15 3567dell inspiron 7000', ['Dell Inspiron 15 3567', 'Dell Inspiron 7000']],
  ['dell latitude 3470dell latitude 3480', ['Dell Latitude 3470', 'Dell Latitude 3480']],
  ['dell latitude 7400dell latitude 7400 touch', ['Dell Latitude 7400', 'Dell Latitude 7400 Touch']],
  ['dell latitude 7430dell precision 5750', ['Dell Latitude 7430', 'Dell Precision 5750']],
]);
const scope = row => JSON.stringify([row.company_id, row.brandKey]);
const key = row => JSON.stringify([scope(row), row.nameKey]);

// ponytail: catalogue-based splits require existing exact components. Add reviewed
// decompositions to the known list when a corruption cannot be split that way.
function splitName(name, dictionary) {
  const suffixes = new Map([[name.length, []]]);
  for (let start = name.length - 1; start >= 0; start--) {
    const matches = new Set();
    for (let end = start + 1; end <= name.length; end++) {
      const part = name.slice(start, end);
      if (part === name || !dictionary.has(part)) continue;
      const next = suffixes.get(end) ?? suffixes.get(end + (name.slice(end).match(/^ +/)?.[0].length ?? 0));
      if (next) {
        matches.add(part);
        for (const match of next) matches.add(match);
      }
    }
    if (matches.size) suffixes.set(start, [...matches]);
  }
  return suffixes.get(0) ?? [];
}

function inspect(db) {
  const rows = db.prepare(`select *, lower(trim(name)) as nameKey,
    lower(trim(coalesce(parent_name, ''))) as brandKey
    from company_reference_items where type = 'model' order by company_id, parent_name, name, id`).all();
  const byBrand = Map.groupBy(rows, scope);
  const parts = new Map([...byBrand].map(([brand, models]) =>
    [brand, new Set(models.map(row => row.nameKey).filter(Boolean))]));
  const suspects = new Map();
  for (const row of rows) {
    const names = known.get(row.nameKey);
    const componentKeys = names?.map(name => name.toLowerCase()) ?? splitName(row.nameKey, parts.get(scope(row)));
    if (componentKeys.length) suspects.set(row.id, { row, componentKeys, names });
  }
  const registered = new Set(rows.map(key));
  const byIdentity = Map.groupBy(rows, key);
  const findAssets = db.prepare(`select id, company_id, brand, model, version, updated_at,
    lower(trim(coalesce(brand, ''))) as brandKey, lower(trim(model)) as nameKey
    from assets where company_id = ? and lower(trim(model)) = ? order by id`);

  return [...suspects.values()].map(({ row, componentKeys, names }) => {
    const candidates = byBrand.get(scope(row)).filter(model =>
      componentKeys.includes(model.nameKey) && !known.has(model.nameKey) && byIdentity.get(key(model)).length === 1);
    const missing = componentKeys.flatMap((component, index) =>
      candidates.some(model => model.nameKey === component) ? [] : [names?.[index] ?? component]);
    const assets = [];
    const unmatched = [];
    for (const asset of findAssets.all(row.company_id, row.nameKey)) {
      if (asset.brandKey === row.brandKey) assets.push(asset);
      else if (!registered.has(key(asset))) unmatched.push(asset);
    }
    const source = { ...row };
    delete source.nameKey;
    delete source.brandKey;
    const conflictingSourceIds = byIdentity.get(key(row)).filter(model => model.id !== row.id).map(model => model.id);
    return { source, candidates: candidates.map(model => ({ ...model, suspected: suspects.has(model.id) })),
      missing, assets, unmatched, conflictingSourceIds };
  });
}

export function repairConcatenatedModels(db, { mode = 'dry-run', decisions = {}, journal } = {}) {
  const findModel = db.prepare('select * from company_reference_items where id = ?');
  const findAsset = db.prepare('select brand, model, version, updated_at from assets where id = ? and company_id = ?');
  const update = db.prepare(`update assets set model = ?, version = version + 1, updated_at = ?
    where id = ? and company_id = ?`);
  const now = new Date().toISOString();
  const transaction = db.transaction(() => {
    if (mode === 'rollback') {
      let restored = 0;
      for (const { source, moves } of journal) {
        const current = findModel.get(source.id);
        if (isDeepStrictEqual(current, source)) continue;
        if (current) throw new Error(`Model ${source.id} has changed since the repair.`);
        for (const { id, after } of moves) {
          if (!isDeepStrictEqual(findAsset.get(id, source.company_id), after))
            throw new Error(`Asset ${id} has changed since the repair.`);
        }
        const columns = Object.keys(source);
        const sqlColumns = columns.map(column => '"' + column.replaceAll('"', '""') + '"');
        db.prepare(`insert into company_reference_items (${sqlColumns.join(',')})
          values (${columns.map(() => '?').join(',')})`).run(...columns.map(column => source[column]));
        for (const { id, model } of moves) update.run(model, now, id, source.company_id);
        restored++;
      }
      return { restored };
    }

    const plan = inspect(db);
    if (mode === 'dry-run') return plan.map(({ source, candidates, missing, assets, unmatched, conflictingSourceIds }) => ({
      id: source.id, companyId: source.company_id, brand: source.parent_name, name: source.name,
      candidates: candidates.map(({ id, name, suspected }) => ({ id, name, suspected })), missing,
      affectedAssetCount: assets.length + unmatched.length,
      assets: assets.map(({ id }) => id),
      unmatchedBrandAssets: unmatched.map(({ id, brand }) => ({ id, brand })),
      conflictingSourceIds,
    }));

    const changes = [];
    for (const [modelId, mappings] of Object.entries(decisions)) {
      const entry = plan.find(({ source }) => source.id === modelId);
      if (!entry && !findModel.get(modelId)) continue; // already applied
      if (!entry) throw new Error(`Model ${modelId} no longer matches a known concatenation.`);
      const { source, candidates, missing, assets, unmatched, conflictingSourceIds } = entry;
      if (conflictingSourceIds.length)
        throw new Error(`Model ${modelId} has competing catalogue rows for the same brand and name. Review a fresh dry run.`);
      if (missing.length || unmatched.length)
        throw new Error(`Model ${modelId} has missing component models or unmatched asset brands. Review a fresh dry run.`);
      if (!mappings || typeof mappings !== 'object' || Array.isArray(mappings) ||
          Object.keys(mappings).length !== assets.length)
        throw new Error(`Provide a target model ID for each asset referencing ${modelId}.`);
      const moves = assets.map(({ id, brand, model, version }) => {
        const target = candidates.find(candidate => Object.hasOwn(mappings, id) && candidate.id === mappings[id]);
        if (!target) throw new Error(`Asset ${id} requires a candidate target model ID for ${modelId}.`);
        if (Object.hasOwn(decisions, target.id))
          throw new Error(`Asset ${id} cannot be moved to ${target.id} because that model is also marked for deletion.`);
        return { id, model, after: { brand, model: target.name, version: version + 1, updated_at: now } };
      });
      changes.push({ source, moves });
    }
    if (!changes.length) return { deleted: 0, updatedAssets: 0 };

    // Persist the undo information before the SQLite commit, without overwriting a previous journal.
    journal(changes);
    const remove = db.prepare("delete from company_reference_items where id = ? and company_id = ? and type = 'model'");
    for (const { source, moves } of changes) {
      for (const { id, after } of moves) {
        if (update.run(after.model, now, id, source.company_id).changes !== 1)
          throw new Error(`Asset ${id} could not be moved.`);
      }
      if (remove.run(source.id, source.company_id).changes !== 1)
        throw new Error(`Model ${source.id} could not be removed.`);
    }
    return { deleted: changes.length, updatedAssets: changes.reduce((count, { moves }) => count + moves.length, 0) };
  });
  return mode === 'dry-run' ? transaction() : transaction.immediate();
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [file, command, input, undo, ...extra] = process.argv.slice(2);
  if (!file || extra.length || (command && !(
    (command === '--apply' && input && undo) || (command === '--rollback' && input && !undo)
  ))) {
    throw new Error('Usage: node scripts/repair-concatenated-asset-models.mjs DB [--apply DECISIONS.json UNDO.json | --rollback UNDO.json]');
  }
  const databasePath = realpathSync(file);
  const db = new Database(databasePath, { readonly: !command, fileMustExist: true });
  try {
    db.pragma('foreign_keys = ON');
    const data = input ? JSON.parse(readFileSync(input, 'utf8')) : null;
    if (command === '--apply' && (!data || typeof data !== 'object' || Array.isArray(data)))
      throw new Error('Decisions must be an object keyed by bad catalogue model ID.');
    if (command === '--rollback' && (data?.databasePath !== databasePath || !Array.isArray(data.changes)))
      throw new Error('This undo file does not match the selected database.');
    const options = command === '--apply' ? {
      mode: 'apply', decisions: data,
      journal: changes => writeFileSync(undo, JSON.stringify({ databasePath, changes }, null, 2),
        { flag: 'wx', mode: 0o600, flush: true }),
    } : command === '--rollback' ? { mode: 'rollback', journal: data.changes } : {};
    console.log(JSON.stringify(repairConcatenatedModels(db, options), null, 2));
  } finally {
    db.close();
  }
}
