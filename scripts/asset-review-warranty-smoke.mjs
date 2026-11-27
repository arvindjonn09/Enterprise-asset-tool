import assert from 'node:assert/strict';
import { assetWarnings } from '../src/lib/assets/desktop-register.ts';
import { getWarrantyStatus, sydneyDate } from '../src/components/dashboard/warranty-summary.ts';

const today = '2026-11-17';
for (const [date, status] of [
  ['', 'unknown'], ['invalid', 'unknown'], ['2027-02-30', 'unknown'],
  ['2026-11-16', 'danger'], [today, 'danger'], ['2027-01-15', 'danger'],
  ['2027-01-16', 'warning'], ['2027-11-17', 'warning'], ['2027-11-18', 'success'],
  ['2029-08-05', 'success'],
]) assert.equal(getWarrantyStatus(date, today), status, date);
assert.equal(getWarrantyStatus('2028-11-17', '2027-11-17'), 'warning', 'Leap year anniversary');
assert.equal(getWarrantyStatus('2028-11-18', '2027-11-17'), 'success');
assert.equal(sydneyDate(new Date('2026-11-16T14:00:00Z')), today);

const asset = { condition: 'Good', place: 'Office', assetOwner: '', storageKnown: true,
  warrantyStartDate: '2025-01-01', storageDisks: [], reviewWarnings: [
    { field: 'model', message: 'Brand/model is not registered in Administration.' },
    { field: 'ram', message: 'Confirm RAM.' },
  ] };
assert.deepEqual(assetWarnings(asset, true), [asset.reviewWarnings[1]]);
assert.deepEqual(assetWarnings(asset, false), asset.reviewWarnings);
assert.equal(asset.reviewWarnings.length, 2, 'Saved import warnings stay intact');
console.log('PASS: model review and warranty boundaries (pure checks; no database or external calls).');
