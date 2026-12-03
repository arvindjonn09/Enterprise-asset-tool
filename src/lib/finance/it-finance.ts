import 'server-only';
import { repairCurrencySql } from '@/core/database/migrations/repair-currency';
import { migrateAssetManagementSchema } from '@/lib/assets/asset-management';
import { getDb, randomId } from '@/lib/database/assets-db';
import type { getSessionUser } from '@/lib/auth/auth-store';
import { PublicError } from '@/lib/http/http-errors';
import { financeCategories, type FinanceCategory, type FinanceLocation, type FinanceExpense, type FinanceSource, type FinanceBudget, type FinanceReport } from '@/lib/finance/it-finance-types';

type Actor = NonNullable<ReturnType<typeof getSessionUser>>;
export function financeYear(value: unknown) {
  const year = Number(value);
  if (!Number.isInteger(year) || year < 2000 || year > 2200) throw new PublicError('Choose a year between 2000 and 2200.', 400);
  return year;
}
function text(value: unknown, max = 180) {
  if (typeof value !== 'string' || value.trim().length > max) throw new PublicError('Invalid text value.', 400);
  return value.trim();
}
function required(value: unknown, label: string) {
  const result = text(value);
  if (!result) throw new PublicError(`${label} is required.`, 400);
  return result;
}
function category(value: unknown): FinanceCategory {
  if (typeof value !== 'string' || !Object.hasOwn(financeCategories, value)) throw new PublicError('Choose a spending category.', 400);
  return value as FinanceCategory;
}
function amount(value: unknown, signed = false) {
  const raw = String(value ?? '');
  if (!(signed ? /^-?\d+(\.\d{1,2})?$/ : /^\d+(\.\d{1,2})?$/).test(raw)) throw new PublicError('Enter an amount with at most two decimal places.', 400);
  const minor = Math.round(Number(raw) * 100);
  if (!Number.isSafeInteger(minor) || Math.abs(minor) > 100_000_000_000) throw new PublicError('Amount is too large.', 400);
  return minor;
}
function date(value: unknown) {
  const raw = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !Number.isFinite(Date.parse(raw)) || new Date(raw).toISOString().slice(0, 10) !== raw) throw new PublicError('Enter a valid invoice date.', 400);
  financeYear(raw.slice(0, 4));
  return raw;
}

export function financeDb(companyId: string) {
  migrateAssetManagementSchema();
  const db = getDb();
  db.exec(`
    create table if not exists it_finance_locations (
      id text primary key, company_id text not null, parent_id text, name text not null,
      kind text not null check(kind in ('world','region','country','state')),
      unique(company_id,parent_id,name), foreign key(parent_id) references it_finance_locations(id));
    create table if not exists it_finance_budget_entries (
      id text primary key, company_id text not null, year integer not null, location_id text not null,
      category text not null, amount_minor integer not null, reason text not null,
      actor_id text not null, created_at text not null,
      foreign key(location_id) references it_finance_locations(id));
    create index if not exists it_finance_budget_scope on it_finance_budget_entries(company_id,year);
    create table if not exists it_finance_expenses (
      id text primary key, company_id text not null, location_id text not null, category text not null,
      invoice_date text not null, invoice_number text not null, description text not null, vendor text not null,
      currency text not null, amount_minor integer not null check(amount_minor >= 0),
      usd_rate real not null check(usd_rate > 0), usd_minor integer not null check(usd_minor >= 0),
      source_key text, asset_id text, version integer not null default 1, voided integer not null default 0,
      actor_id text not null, created_at text not null, updated_at text not null,
      unique(company_id,source_key), foreign key(location_id) references it_finance_locations(id));
    create index if not exists it_finance_expense_scope on it_finance_expenses(company_id,invoice_date);
    create table if not exists it_finance_history (
      id text primary key, company_id text not null, actor_id text not null, action text not null,
      details text not null, created_at text not null);
  `);
  const worldId = `world_${companyId}`;
  db.prepare("insert or ignore into it_finance_locations(id,company_id,parent_id,name,kind) values (?,?,null,'Worldwide','world')").run(worldId, companyId);
  for (const [key, name] of [['americas', 'Americas'], ['emea', 'Europe, Middle East & Africa'], ['apac', 'Asia Pacific']]) {
    db.prepare("insert or ignore into it_finance_locations(id,company_id,parent_id,name,kind) values (?,?,?,?,'region')").run(`${key}_${companyId}`, companyId, worldId, name);
  }
  return db;
}
function locations(companyId: string) {
  return financeDb(companyId).prepare('select id,parent_id as parentId,name,kind from it_finance_locations where company_id=? order by name').all(companyId) as FinanceLocation[];
}
function checkLocation(companyId: string, id: string) {
  const found = locations(companyId).find(row => row.id === id);
  if (!found) throw new PublicError('Choose a location in your organisation.', 400);
  return found;
}
function history(actor: Actor, action: string, details: unknown) {
  getDb().prepare('insert into it_finance_history values (?,?,?,?,?,?)').run(randomId('finance_history'), actor.companyId, actor.id, action, JSON.stringify(details), new Date().toISOString());
}
export function getFinanceSources(companyId: string): FinanceSource[] {
  const db = financeDb(companyId);
  const booked = new Set((db.prepare('select source_key from it_finance_expenses where company_id=? and source_key is not null').all(companyId) as Array<{source_key: string}>).map(row => row.source_key));
  const assets = db.prepare(`select 'asset:' || id as sourceKey,id as assetId,name as assetTag,
    name as description,coalesce(purchase_price_minor,0) as amountMinor,coalesce(purchase_currency,'AUD') as currency,
    coalesce(vendor,'') as vendor,coalesce(location,'') as location,coalesce(purchase_date,'') as suggestedDate,
    'procurement' as category from assets where company_id=? and coalesce(purchase_price_minor,0)>0`).all(companyId) as FinanceSource[];
  const repairs = db.prepare(`select 'repair:' || r.id as sourceKey,a.id as assetId,a.name as assetTag,
    r.issue_description as description,r.cost_minor as amountMinor,${repairCurrencySql("r")} as currency,
    coalesce(r.vendor,'') as vendor,coalesce(a.location,'') as location,
    coalesce(r.resolved_at,r.opened_at,'') as suggestedDate,'repairs' as category
    from asset_repairs r join assets a on a.id=r.asset_id and a.company_id=r.company_id
    where r.company_id=? and r.cost_minor>0`).all(companyId) as FinanceSource[];
  return [...assets, ...repairs].map(row => ({ ...row, recorded: booked.has(row.sourceKey) }));
}
export function getFinanceReport(companyId: string, yearValue: unknown, includeVoided = false): FinanceReport {
  const year = financeYear(yearValue);
  const db = financeDb(companyId);
  const budgets = db.prepare(`select location_id as locationId,category,sum(amount_minor) as amountMinor
    from it_finance_budget_entries where company_id=? and year=? group by location_id,category`).all(companyId, year) as FinanceBudget[];
  const expenses = db.prepare(`select e.id,e.location_id as locationId,e.category,e.invoice_date as invoiceDate,
    e.invoice_number as invoiceNumber,e.description,e.vendor,e.currency,e.amount_minor as amountMinor,
    e.usd_rate as usdRate,e.usd_minor as usdMinor,e.source_key as sourceKey,e.asset_id as assetId,
    coalesce(a.name,'') as assetTag,coalesce((select emp.department from asset_allocations al
      join asset_employees emp on emp.id=al.employee_id and emp.company_id=al.company_id
      where al.company_id=e.company_id and al.asset_id=e.asset_id and (al.returned_at is null or al.returned_at='')
      order by al.assigned_at desc limit 1),'') as department,e.version,e.voided
    from it_finance_expenses e left join assets a on a.id=e.asset_id and a.company_id=e.company_id
    where e.company_id=? and e.invoice_date>=? and e.invoice_date<=? order by e.invoice_date desc,e.id`).all(companyId, `${year}-01-01`, `${year}-12-31`) as FinanceExpense[];
  const totalAssets = (db.prepare("select count(*) as count from assets where company_id=? and status not in ('Retired','Disposed','Decommissioned')").get(companyId) as {count: number}).count;
  return {year, currency: 'USD', locations: locations(companyId), budgets, expenses: includeVoided ? expenses : expenses.filter(row => !row.voided), totalAssets, generatedAt: new Date().toISOString()};
}
export function getFinanceSetup(companyId: string, year: unknown) {
  const report = getFinanceReport(companyId, year, true);
  return {...report, sources: getFinanceSources(companyId), history: getDb().prepare(`select h.id,h.action,h.details,h.created_at as createdAt,
    coalesce(u.first_name || ' ' || u.last_name,'Administrator') as actorName
    from it_finance_history h left join users u on u.id=h.actor_id and u.company_id=h.company_id
    where h.company_id=? order by h.created_at desc,h.id limit 100`).all(companyId)};
}

export function saveFinance(input: Record<string, unknown>, actor: Actor) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new PublicError('Administrator access required.', 403);
  const companyId = actor.companyId;
  const db = financeDb(companyId);
  return db.transaction(() => {
    const action = text(input.action);
    if (action === 'addLocation') {
      const parent = checkLocation(companyId, required(input.parentId, 'Parent location'));
      const kind = { world: 'region', region: 'country', country: 'state', state: '' }[parent.kind];
      if (!kind) throw new PublicError('States cannot have child locations.', 400);
      const name = required(input.name, 'Location name');
      if (locations(companyId).some(row => row.parentId === parent.id && row.name.toLowerCase() === name.toLowerCase())) throw new PublicError('That location already exists.', 409);
      const id = randomId('finance_location');
      db.prepare('insert into it_finance_locations values (?,?,?,?,?)').run(id, companyId, parent.id, name, kind);
      history(actor, 'Location added', {id, parentId: parent.id, name, kind});
      return {id};
    }
    if (action === 'adjustBudget' || action === 'transferBudget') {
      const year = financeYear(input.year);
      const location = checkLocation(companyId, required(input.locationId, 'Location'));
      const bucket = category(input.category);
      const delta = amount(input.amount, action === 'adjustBudget');
      if (!delta) throw new PublicError('Enter a non-zero amount.', 400);
      const reason = required(input.reason, 'Reason');
      const balance = (id: string, cat: FinanceCategory) => (db.prepare('select coalesce(sum(amount_minor),0) as balance from it_finance_budget_entries where company_id=? and year=? and location_id=? and category=?').get(companyId, year, id, cat) as {balance: number}).balance;
      const add = (id: string, cat: FinanceCategory, value: number) => db.prepare('insert into it_finance_budget_entries values (?,?,?,?,?,?,?,?,?)').run(randomId('budget'), companyId, year, id, cat, value, reason, actor.id, new Date().toISOString());
      if (action === 'transferBudget') {
        const target = checkLocation(companyId, required(input.targetId, 'Destination'));
        const targetCategory = category(input.targetCategory);
        if (target.id === location.id && targetCategory === bucket) throw new PublicError('Choose a different destination or category.', 400);
        if (delta > balance(location.id, bucket)) throw new PublicError('Transfer exceeds the budget held directly at the source. Move funds back from child locations first.', 400);
        add(location.id, bucket, -delta); add(target.id, targetCategory, delta);
        history(actor, 'Budget transferred', {year, from: location.name, to: target.name, category: bucket, targetCategory, usdMinor: delta, reason});
      } else {
        if (balance(location.id, bucket) + delta < 0) throw new PublicError('The direct allocation cannot be negative. Move funds back from child locations first.', 400);
        add(location.id, bucket, delta);
        history(actor, 'Budget adjusted', {year, location: location.name, category: bucket, usdMinor: delta, reason});
      }
      return {saved: true};
    }
    if (action === 'saveExpense') {
      const id = text(input.id || '') || randomId('expense');
      const previous = db.prepare('select * from it_finance_expenses where id=? and company_id=?').get(id, companyId) as Record<string, unknown> | undefined;
      if (input.id && (!previous || previous.version !== Number(input.version))) throw new PublicError('This expense changed. Refresh before editing.', 409);
      const sourceKey = previous ? previous.source_key as string | null : text(input.sourceKey || '') || null;
      const source = sourceKey ? getFinanceSources(companyId).find(row => row.sourceKey === sourceKey) : undefined;
      if (sourceKey && !source) throw new PublicError('Source record is unavailable.', 400);
      if (source && !previous && source.recorded) throw new PublicError('This purchase or repair is already recorded. Edit the existing expense instead.', 409);
      const location = checkLocation(companyId, required(input.locationId, 'Location'));
      const invoiceDate = date(input.invoiceDate);
      const invoiceNumber = required(input.invoiceNumber, 'Invoice/reference number');
      const description = required(input.description, 'Description');
      const vendor = required(input.vendor, 'Vendor');
      const bucket = category(input.category);
      const currency = required(input.currency, 'Currency').toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) throw new PublicError('Use a three-letter currency code.', 400);
      // Amount and rate are confirmed from the invoice, never inferred from legacy dates or currency.
      const amountMinor = amount(input.amount);
      const rateText = currency === 'USD' ? '1' : String(input.usdRate ?? '');
      const usdRate = Number(rateText);
      if (!Number.isFinite(usdRate) || usdRate <= 0 || usdRate > 10000 || !/^\d+(\.\d{1,8})?$/.test(rateText)) throw new PublicError('Enter USD per 1 unit of local currency, with up to 8 decimal places.', 400);
      const [rateWhole, rateFraction = ''] = rateText.split('.');
      const scaledRate = BigInt(rateWhole) * BigInt(100000000) + BigInt(rateFraction.padEnd(8, '0'));
      const usdMinor = Number((BigInt(amountMinor) * scaledRate + BigInt(50000000)) / BigInt(100000000));
      if (!Number.isSafeInteger(usdMinor) || usdMinor > 100_000_000_000) throw new PublicError('Converted amount is too large.', 400);
      const duplicate = db.prepare(`select id from it_finance_expenses where company_id=? and id!=? and voided=0
        and lower(vendor)=lower(?) and lower(invoice_number)=lower(?) and lower(description)=lower(?) and invoice_date=?`).get(companyId, id, vendor, invoiceNumber, description, invoiceDate);
      if (duplicate) throw new PublicError('This invoice line already exists. Edit it instead of recording it twice.', 409);
      const now = new Date().toISOString();
      db.prepare(`insert into it_finance_expenses(id,company_id,location_id,category,invoice_date,invoice_number,description,vendor,currency,
        amount_minor,usd_rate,usd_minor,source_key,asset_id,actor_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        on conflict(id) do update set location_id=excluded.location_id,category=excluded.category,invoice_date=excluded.invoice_date,
        invoice_number=excluded.invoice_number,description=excluded.description,vendor=excluded.vendor,currency=excluded.currency,
        amount_minor=excluded.amount_minor,usd_rate=excluded.usd_rate,usd_minor=excluded.usd_minor,version=it_finance_expenses.version+1,
        actor_id=excluded.actor_id,updated_at=excluded.updated_at,voided=0`).run(id, companyId, location.id, bucket, invoiceDate, invoiceNumber, description, vendor, currency, amountMinor, usdRate, usdMinor, sourceKey, source?.assetId || null, actor.id, now, now);
      history(actor, previous ? 'Expense corrected' : 'Expense recorded', {id, previous, invoiceDate, invoiceNumber, location: location.name, category: bucket, amountMinor, currency, usdRate, usdMinor, reason: required(input.reason, 'Reason')});
      return {id};
    }
    if (action === 'voidExpense') {
      const id = required(input.id, 'Expense');
      const reason = required(input.reason, 'Reason');
      const result = db.prepare('update it_finance_expenses set voided=1,version=version+1,updated_at=? where id=? and company_id=? and version=? and voided=0').run(new Date().toISOString(), id, companyId, Number(input.version));
      if (!result.changes) throw new PublicError('This expense changed. Refresh before editing.', 409);
      history(actor, 'Expense voided', {id, reason});
      return {saved: true};
    }
    throw new PublicError('Unknown financial setup action.', 400);
  })();
}
