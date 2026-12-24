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
assert.deepEqual(all.totals, { label:'Total', total:8, full:3, contractors:2, other:3 });
assert.deepEqual(all.groups.map(r=>r.label), ['APAC','EMEA','N-America','L-America','Additional region']);
assert.equal(all.groups[0].full,1,'Normalised regions and distinct employees');
const drill = (source,region,country='')=>workforceSummary(source,{...scope,region,country});
for (const key of ['total','full','contractors','other']) {
  assert.equal(all.groups.reduce((sum,r)=>sum+r[key],0),all.totals[key]);
  for (const r of all.groups) {
    const countries=drill(data,r.label);
    assert.equal(countries.totals[key],r[key]);
    for (const c of countries.groups) {
      const states=drill(data,r.label,c.label);
      assert.equal(states.groups.reduce((sum,state)=>sum+state[key],0),c[key]);
    }
  }
}
assert.equal(drill(data,'Additional region').groups[0].label,'Unclassified');
assert.equal(drill(data,'apac').totals.total,6);
assert.equal(workforceSummary(data,{...scope,country:'new zealand',area:'Auckland',site:'Sydney'}).totals.total,1);
assert.equal(drill(data,'APAC','India').totals.contractors,1);
assert.equal(drill(data,'APAC','India').groups[0].label,'Tamil Nadu');
assert.equal(workforceSummary(data,{...scope,region:'EMEA',site:'Sydney'}).totals.total,0);
assert.equal(workforceSummary({employees:[]},scope).totals.total,0);
assert.equal(drill(data,'Missing').totals.total,0);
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
assert.equal(regional.totals.total,6);
assert.equal(drill(geographicData,'APAC').totals.total,0);
assert.equal(workforceSummary(geographicData,{...scope,region:'N-America',area:'NSW'}).totals.total,0);
assert.deepEqual(drill(geographicData,'N-America').groups.map(r=>[r.label,r.full]),[['Canada',1],['United States',1]]);
assert.equal(drill(geographicData,'L-America','Argentina').totals.full,1);
assert.equal(drill(geographicData,'EMEA','South Africa').totals.contractors,1);
assert.equal(drill(geographicData,'Unclassified','Unclassified').groups[0].contractors,2);
console.log('PASS: active-only employment types, unique headcount, geography/corporate overrides, all filter levels, new/zero regions, unclassified countries and reconciled totals (memory only).');
