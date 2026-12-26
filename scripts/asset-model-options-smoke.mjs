import assert from 'node:assert/strict';
import { modelsForBrand } from '../src/lib/assets/asset-specs.ts';
import { compatibleModelNames } from '../src/lib/assets/asset-model-name.ts';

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
const options = [
  { brand: 'Dell', model: 'UltraSharp U2723QE', category: null },
  { brand: 'Dell', model: 'Shared', category: 'Monitor' },
  { brand: '', model: 'Shared', category: null },
  { brand: 'HP', model: 'Shared', category: 'Laptop' },
  { brand: 'Dell', model: 'Accessory', category: 'Peripheral' },
  { brand: 'Dell', model: 'Specific', category: 'Mouse' },
  { brand: 'Dell', model: 'Legacy', category: null },
];
const choices = (brand, type) => compatibleModelNames(options, brand, type);
assert.deepEqual(choices('', 'Laptop'), []);
assert.deepEqual(choices('Dell', ''), []);
assert.deepEqual(choices(' dell ', 'Laptop'), ['Legacy']);
assert.deepEqual(choices('Dell', 'Monitor'), ['Legacy', 'Shared', 'UltraSharp U2723QE']);
assert.deepEqual(choices('HP', 'Laptop'), ['Shared']);
assert.deepEqual(choices('Dell', 'Mouse'), ['Accessory', 'Legacy', 'Specific']);
assert.deepEqual(choices('Dell', 'Dock'), ['Accessory', 'Legacy']);
console.log('PASS: case/space variants merge, brand isolation, legacy models, duplicates, empty catalog, and 250 options.');
