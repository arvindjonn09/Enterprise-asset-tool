// All fixture records stay in memory; no database, server or integration is opened.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const compile = source => 'data:text/javascript;base64,' + Buffer.from(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText).toString('base64');
const geography = new URL('../src/lib/dashboard/location-summary.ts', import.meta.url).href;
const source = (await readFile(new URL('../src/lib/dashboard/workforce-summary.ts', import.meta.url), 'utf8')).replace('"./location-summary"', JSON.stringify(geography));
const { workforceSummary } = await import(compile(source));
const scope = { region: '', country: '', area: '', site: '' };
const employee = (id, employmentType, location, status = 'Active', extra = {}) => ({ id, employmentType, location, status, ...extra });
const data = { referenceData: { locationHierarchy: [
  { location: 'Sydney', region: ' apac ', country: 'Australia', area: 'NSW' },
  { location: 'Chennai', region: 'APAC', country: 'India', area: 'Tamil Nadu' },
  { location: 'London', region: 'EMEA', country: 'UK', area: 'England' },
  { location: 'Additional office', region: 'Additional region', country: '', area: '' },
] }, employees: [employee('one', 'Full-time', 'Sydney'), employee('one', 'Full-time', 'Sydney'), employee('two', 'Contractor', 'Chennai'), employee('three', 'Full-time', 'London'), employee('four', 'Full-time', 'Additional office'), employee('five', 'Full-time', 'Sydney', 'Inactive'), employee('six', 'Temporary employee', 'Sydney'), employee('seven', 'Vendor employee', 'Sydney'), employee('eight', undefined, 'Sydney'), employee('nine', 'Contractor', 'Sydney', 'Active', { corpCountry: 'New Zealand', corpState: 'Auckland' })] };
const all = workforceSummary(data, scope);
assert.equal(all.total, 5); assert.equal(all.excluded, 3);
assert.equal(all.groups[0].count, 3); assert.equal(all.groups[1].count, 2);
assert.deepEqual(all.groups[0].regions.map(row => row.label), ['APAC', 'EMEA', 'N-America', 'L-America', 'Additional region']);
assert.equal(all.groups[0].regions[0].count, 1, 'Case/space normalization and unique employee IDs');
assert.deepEqual(all.groups[0].regions.at(-1).countries, [{ label: 'Unclassified', count: 1 }]);
for (const group of all.groups) {
  assert.equal(group.count, group.regions.reduce((sum, row) => sum + row.count, 0));
  for (const region of group.regions) assert.equal(region.count, region.countries.reduce((sum, row) => sum + row.count, 0));
}
assert.equal(workforceSummary(data, { ...scope, region: 'apac' }).total, 3);
assert.equal(workforceSummary(data, { ...scope, country: 'new zealand', area: 'Auckland', site: 'Sydney' }).total, 1);
assert.equal(workforceSummary(data, { ...scope, country: 'India' }).groups[1].count, 1);
assert.equal(workforceSummary(data, { ...scope, region: 'EMEA', site: 'Sydney' }).total, 0);
assert.equal(workforceSummary({ employees: [] }, scope).total, 0);
assert.equal(workforceSummary(data, { ...scope, region: 'Missing' }).total, 0);
const geographicData = { referenceData: { locationHierarchy: [
  ...data.referenceData.locationHierarchy,
  { location: 'Toronto', region: 'APAC', country: 'Canada', area: 'Ontario' },
  { location: 'Legacy site', region: 'APAC', country: '', area: '' },
] }, employees: [
  employee('us', 'Full-time', 'Sydney', 'Active', { corpCountry: 'United States' }),
  employee('ca', 'Full-time', 'Toronto'),
  employee('ar', 'Full-time', '', 'Active', { corpCountry: 'Argentina' }),
  employee('za', 'Contractor', 'Legacy site', 'Active', { corpCountry: 'South Africa' }),
  employee('unknown', 'Contractor', 'Legacy site'),
  employee('unmapped', 'Contractor', 'Unmapped site'),
] };
const regional = workforceSummary(geographicData, scope);
assert.equal(regional.total, 6);
assert.equal(workforceSummary(geographicData, { ...scope, region: 'APAC' }).total, 0);
assert.equal(workforceSummary(geographicData, { ...scope, region: 'N-America', area: 'NSW' }).total, 0);
assert.deepEqual(regional.groups[0].regions.find(row => row.label === 'N-America').countries, [
  { label: 'Canada', count: 1 }, { label: 'United States', count: 1 },
]);
assert.deepEqual(regional.groups[0].regions.find(row => row.label === 'L-America').countries, [{ label: 'Argentina', count: 1 }]);
assert.deepEqual(regional.groups[1].regions.find(row => row.label === 'EMEA').countries, [{ label: 'South Africa', count: 1 }]);
assert.deepEqual(regional.groups[1].regions.find(row => row.label === 'Unclassified').countries, [{ label: 'Unclassified', count: 2 }]);
console.log('PASS: active-only employment types, unique headcount, geography/corporate overrides, all filter levels, new/zero regions, unclassified countries and reconciled totals (memory only).');
