// Pure fixtures stay in memory; this check never opens a database or application server.
import assert from 'node:assert/strict';
import { overviewRegions } from '../src/lib/dashboard/location-summary.ts';
import { buildUserPriorities, priorityPeriod, priorityStatus, priorityMatches, priorityHref, totalPriorities, readOverviewScope, overviewQuery } from '../src/lib/dashboard/user-priorities.ts';

const today = '2026-11-26';
assert.deepEqual(overviewRegions([]), ['APAC', 'EMEA', 'N-America', 'L-America']);
assert.deepEqual(overviewRegions(['apac', ' EMEA ', '', 'Additional region', 'additional REGION']), ['APAC', 'EMEA', 'N-America', 'L-America', 'Additional region']);
assert.deepEqual(buildUserPriorities([], overviewRegions([]), 'week', today).regions, ['APAC', 'EMEA', 'N-America', 'L-America']);
const record = (key, column, date) => ({ key, column, date });
const normalized = buildUserPriorities([record('onboarding', 'apac', today), record('onboarding', ' EMEA ', today), record('onboarding', 'Additional region', today), record('onboarding', 'additional REGION', today)], overviewRegions(['apac', ' EMEA ', 'Additional region', 'additional REGION']), 'week', today);
assert.deepEqual(normalized.rows[0].byRegion.APAC, { due: 1, overdue: 0 });
assert.deepEqual(normalized.rows[0].byRegion.EMEA, { due: 1, overdue: 0 });
assert.deepEqual(normalized.rows[0].byRegion['Additional region'], { due: 2, overdue: 0 });
assert.equal(totalPriorities(Object.values(normalized.rows[0].byRegion)).due, 4);
const records = [record('offboarding', 'Australia', '2026-11-01'), record('onboarding', 'Australia', today), record('onboarding', 'India', '2026-11-27'), record('onboarding', 'India', '2026-12-03'), record('onboarding', 'India', '2026-12-26'), record('onboarding', 'India', '2026-12-27'), record('onboarding', 'India', '2026-02-30')];
const day = buildUserPriorities(records, ['Australia', 'India'], 'day', today);
assert.deepEqual(day.rows[0].byRegion.Australia, { due: 1, overdue: 0 });
assert.equal(day.rows[0].byRegion.India.due, 1);
for (const period of ['day', 'week', 'fortnight', 'month']) {
  const data = buildUserPriorities(records, ['Australia', 'India'], period, today);
  assert.deepEqual(data.rows[1].byRegion.Australia, { due: 0, overdue: 1 }, 'Overdue is independent of period');
}
const week = buildUserPriorities(records, ['Australia', 'India'], 'week', today);
assert.deepEqual(totalPriorities(Object.values(week.rows[0].byRegion)), { due: 3, overdue: 0 });
assert.equal(buildUserPriorities(records, ['India'], 'month', today).rows[0].byRegion.India.due, 3);
const screenshotDay = '2026-11-28';
const schedules = [
  record('onboarding', 'APAC', '2026-12-07'),
  record('onboarding', 'apac ', '2026-12-09'),
  record('onboarding', 'APAC', ''),
  record('offboarding', 'APAC', '2026-12-08'),
  record('offboarding', ' APAC', '2026-11-27'),
  record('offboarding', 'APAC', '2026-12-04invalid'),
];
const nextWeek = buildUserPriorities(schedules, ['APAC', ' apac '], 'week', screenshotDay);
assert.deepEqual(nextWeek.regions, ['APAC'], 'Case and whitespace variants share one column and drill-down');
assert.equal(nextWeek.dueThrough, '2026-12-05');
assert.deepEqual(nextWeek.rows.map(row => row.nextAfterPeriod), ['2026-12-07', '2026-12-08']);
assert.deepEqual(nextWeek.rows.map(row => row.undated), [1, 1]);
assert.deepEqual(nextWeek.rows[0].byRegion.APAC, { due: 0, overdue: 0 });
assert.deepEqual(nextWeek.rows[1].byRegion.APAC, { due: 0, overdue: 1 });
const nextFortnight = buildUserPriorities(schedules, ['APAC'], 'fortnight', screenshotDay);
assert.deepEqual(nextFortnight.rows.map(row => row.byRegion.APAC), [{ due: 2, overdue: 0 }, { due: 1, overdue: 1 }]);
assert.deepEqual(nextFortnight.rows.map(row => row.nextAfterPeriod), [null, null]);
assert.equal(priorityMatches(record('onboarding', 'APAC', ' 2026-12-05T00:00:00Z '), 'week', screenshotDay, 'due'), true);
assert.equal(priorityMatches(record('onboarding', 'APAC', '2026-12-05 13:30:00'), 'week', screenshotDay, 'due'), true);
for (const invalid of ['2026-12-04T', '2026-12-04 Tinvalid', '2026-12-04T25:00:00Z']) {
  assert.equal(priorityMatches(record('onboarding', 'APAC', invalid), 'week', screenshotDay, 'due'), false);
}
assert.equal(priorityMatches(record('onboarding', 'APAC', '2026-12-06'), 'week', screenshotDay, 'due'), false);
assert.equal(priorityMatches(record('onboarding', 'APAC', '2026-12-07'), 'fortnight', screenshotDay, 'due'), true);
assert.equal(priorityPeriod('month'), 'month');
for (const invalid of [null, '', 'DAY', '__proto__', 'constructor', "week'; drop table assets;--"]) assert.equal(priorityPeriod(invalid), 'week');
assert.deepEqual(buildUserPriorities([], ['Australia'], 'week', today).rows[1].byRegion.Australia, { due: 0, overdue: 0 });
assert.deepEqual(totalPriorities([]), { due: 0, overdue: 0 });
const scope = { region: 'APAC', country: 'Australia', area: 'NSW', site: 'Sydney' };
for (const status of ['due', 'overdue']) {
  assert.equal(priorityStatus(status), status);
  const link = new URL(priorityHref('onboarding', scope, 'fortnight', status, 'Australia'), 'http://localhost');
  assert.equal(link.pathname, '/onboarding');
  assert.equal(link.searchParams.get('priority'), status);
  assert.equal(link.searchParams.get('column'), 'Australia');
  assert.equal(link.searchParams.get('period'), 'fortnight');
  assert.deepEqual(readOverviewScope(link.searchParams), scope);
  for (const period of ['day', 'week', 'fortnight', 'month']) {
    const data = buildUserPriorities(records, ['Australia', 'India'], period, today);
    for (const row of data.rows) for (const column of data.regions) {
      assert.equal(records.filter(record => record.key === row.key && record.column === column && priorityMatches(record, period, today, status)).length, row.byRegion[column][status]);
    }
  }
}
for (const invalid of [null, '', 'blocked', 'constructor', '__proto__']) assert.equal(priorityStatus(invalid), null);
const query = new URLSearchParams(overviewQuery(new URLSearchParams('other=kept'), scope, 'user'));
assert.equal(query.get('view'), 'user'); assert.equal(query.get('other'), 'kept');
assert.deepEqual(readOverviewScope(query), scope);
assert.equal(readOverviewScope(new URLSearchParams()), null);
assert.deepEqual(readOverviewScope(new URLSearchParams('region=')), { region: '', country: '', area: '', site: '' });
assert.equal(new URLSearchParams(overviewQuery(query, scope, 'asset')).has('view'), false);
console.log('PASS: inclusive date windows, persistent overdue, totals, zero state, invalid periods and URL mode/scope round-trip (memory only).');
