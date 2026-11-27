import assert from 'node:assert/strict';
import { modelsForBrand } from '../src/lib/assets/asset-specs.ts';

// Pure fixtures only: no application, database, storage, or external calls.
const catalog = {
  LENOVO: ['ThinkPad P14s Gen 6'],
  Lenovo: ['ThinkVision T27-40', 'ThinkPad P14s Gen 6'],
  ' lenovo ': ['ThinkCentre M700'],
  HP: ['EliteBook'],
  '': ['Legacy model'],
};
const expected = ['Legacy model', 'ThinkCentre M700', 'ThinkPad P14s Gen 6', 'ThinkVision T27-40'];
const original = structuredClone(catalog);
for (const brand of ['LENOVO', 'Lenovo', ' lenovo ']) {
  assert.deepEqual(modelsForBrand(catalog, brand), expected);
}
assert.deepEqual(modelsForBrand(catalog, 'HP'), ['EliteBook', 'Legacy model']);
assert.deepEqual(modelsForBrand(catalog, ''), ['Legacy model']);
assert.deepEqual(modelsForBrand(catalog, 'Unknown'), ['Legacy model']);
assert.deepEqual(modelsForBrand({}, 'LENOVO'), []);
const many = Array.from({ length: 250 }, (_, i) => `Registered model ${i}`);
assert.equal(modelsForBrand({ Lenovo: many }, 'LENOVO').length, 250, 'No option limit');
assert.deepEqual(catalog, original, 'Administration catalog is unchanged');
console.log('PASS: case/space variants merge, brand isolation, legacy models, duplicates, empty catalog, and 250 options.');
