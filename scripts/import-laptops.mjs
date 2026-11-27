#!/usr/bin/env node
// Imports the "Desktop & Laptop List" spreadsheet into the asset register.
//
//   node scripts/import-laptops.mjs --file data/imports/laptops.csv           (dry run)
//   node scripts/import-laptops.mjs --file data/imports/laptops.csv --apply
//
// Dry run prints the mapping report and touches nothing. --apply writes assets,
// employees, allocations and decommissions in a single transaction, going
// through the same table triggers the application relies on.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const args = process.argv.slice(2);
const flag = (name, fallback = '') => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const APPLY = args.includes('--apply');
const FILE = flag('file', 'data/imports/laptops.csv');
const DB_PATH = flag('db', process.env.ASSETS_DB_PATH || path.join(process.cwd(), 'data', 'assets.sqlite'));

const randomId = (prefix) => `${prefix}_${crypto.randomBytes(16).toString('hex')}`;
const NOT_RECORDED = 'Not recorded';

/* ------------------------------------------------------------------ parsing */

// Excel exports of this register are ISO-8859-1, and contain non-breaking
// spaces. Decoding those bytes as UTF-8 would silently produce replacement
// characters, so fall back to latin1 and fold NBSP into ordinary spaces.
function readText(file) {
  const buffer = fs.readFileSync(file);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    text = new TextDecoder('latin1').decode(buffer);
  }
  return text.replace(/^\uFEFF/, '').replaceAll('\u00a0', ' ');
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else field += char;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (char !== '\r') field += char;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((cells) => cells.some((cell) => cell.trim()));
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const iso = (y, m, d) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// Accepts "31-Jul-13", "1-Nov-19", "8/30/2022" (M/D/YYYY) and "2026-03-18".
function parseDate(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;

  const named = value.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$/);
  if (named) {
    const month = MONTHS[named[2].toLowerCase()];
    if (!month) return '';
    let year = Number(named[3]);
    if (year < 100) year += year > 70 ? 1900 : 2000;
    return iso(year, month, Number(named[1]));
  }

  const slashed = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashed) {
    const month = Number(slashed[1]);
    const day = Number(slashed[2]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return '';
    return iso(Number(slashed[3]), month, day);
  }
  return '';
}

/* ------------------------------------------------------- field normalisation */

// Existing reference spellings in the register, reused so the import does not
// create near-duplicate brands.
const BRANDS = { hp: 'HP', dell: 'DELL', lenovo: 'LENOVO', apple: 'Apple', microsoft: 'Microsoft' };

function splitBrandModel(raw) {
  const value = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!value) return { brand: '', model: '' };
  const upper = value.toUpperCase();
  // Slice from `value`, never `upper`, so rows already typed in mixed case
  // ("Lenovo ThinkPad P16v Gen 1") keep the manufacturer's own capitalisation.
  const tail = (length) => normaliseModel(value.slice(value.length - length));

  if (upper.startsWith('HP ')) return { brand: BRANDS.hp, model: tail(value.length - 3) };
  if (upper.startsWith('DELL ')) return { brand: BRANDS.dell, model: tail(value.length - 5) };
  if (upper.startsWith('MICROSOFT ')) return { brand: BRANDS.microsoft, model: tail(value.length - 10) };

  // "MAC BOOK PRO 15 INCH" / "MACBOOK PRO 14 INCH"
  const mac = upper.match(/^MAC\s?BOOK\s+PRO\s+(\d{2})\s*INCH$/);
  if (mac) return { brand: BRANDS.apple, model: `MacBook Pro ${mac[1]}-inch` };

  // "LENOVOTHINKPAD T480" (no space) and "LENOVO THINKPAD T14"
  const thinkpad = upper.match(/^LENOVO\s?THINKPAD\s+(.+)$/);
  if (thinkpad) return { brand: BRANDS.lenovo, model: `ThinkPad ${tail(thinkpad[1].length)}` };
  if (upper.startsWith('LENOVO ')) return { brand: BRANDS.lenovo, model: tail(value.length - 7) };

  return { brand: '', model: normaliseModel(value) };
}

// Shouty spreadsheet entries become readable, word by word. A word the author
// already typed in mixed case is theirs ("ThinkPad", "Touch", "ay078tx"); only
// all-caps words get tidied, so "DELL LATITUDE 7400 Touch" and
// "DELL LATITUDE 7420" both land on "Latitude".
function normaliseModel(raw) {
  return String(raw)
    .trim()
    .split(' ')
    .map((word) => {
      if (/[a-z]/.test(word)) return word;
      if (/^[A-Z]+\d+[A-Z]$/.test(word)) return word.slice(0, -1) + word.slice(-1).toLowerCase();
      if (/\d/.test(word)) return word;
      return word ? word[0] + word.slice(1).toLowerCase() : word;
    })
    .join(' ');
}

const LOCATIONS = { chennai: 'IN-CHN', hyderabad: 'IN-HYD', mangalore: 'IN-MAN' };

function normaliseProcessor(raw) {
  const value = String(raw || '').trim();
  if (!value) return NOT_RECORDED;
  const intel = value.match(/^i([3579])\b/i);
  if (intel) return `Intel Core i${intel[1]}`;
  const apple = value.match(/^M(\d)\s*Processor$/i);
  if (apple) return `Apple M${apple[1]}`;
  if (/^AMD/i.test(value)) return 'AMD Ryzen';
  if (/^Ultra/i.test(value)) return 'Intel Core Ultra';
  if (/^Intel/i.test(value)) return 'Intel Core';
  return value;
}

// "No" is how the sheet records "not fitted / unknown", not a real capacity.
function normaliseCapacity(raw) {
  const value = String(raw || '').trim();
  if (!value || /^no$/i.test(value)) return NOT_RECORDED;
  return value.replace(/^(\d+)\s*(GB|TB)$/i, (_, size, unit) => `${size} ${unit.toUpperCase()}`);
}

function parsePrice(raw) {
  const value = String(raw || '').trim();
  // The rupee sign is mangled to "?" in the export; SCRAP/CHARITY/Verified are
  // disposal flags rather than amounts.
  const match = value.match(/([\d,]+(?:\.\d{1,2})?)/);
  if (!match || !/^[?₹\s]*[\d,]/.test(value)) return { price: '', flag: value };
  const price = match[1].replaceAll(',', '');
  return Number(price) > 0 ? { price: Number(price).toFixed(2), flag: '' } : { price: '', flag: value };
}

/* --------------------------------------------------------- status + condition */

// Values in USER/STOCK that name a state rather than a person.
const NON_PEOPLE = new Set([
  'retired', 'new stock', 'old stock', 'stock', 'check with user', 'check',
  'retired/check (missing)', 'igt employee', 'canil admin', 'damodharan muru',
]);

function personName(raw) {
  const value = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!value || NON_PEOPLE.has(value.toLowerCase())) return '';
  const cleaned = value
    // Every bracketed group in this sheet is an annotation — "(Contractor)",
    // "(IT)", "(LAB 3)", "(Mangalore HR TEAM)" — never part of the name.
    .replace(/\([^)]*\)/g, ' ')
    // Desk and room labels appended after the name.
    .replace(/\b(?:lab\s*\d*\s*setup|chennai[- ]*security|chennai it support|mangalore conference room)\b/gi, ' ')
    .replace(/[\/,]+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= 2 || !/[A-Za-z]{3}/.test(cleaned)) return '';
  // Only lift words the sheet left entirely lowercase; initials and existing
  // capitalisation ("Neethu Mohan M") are left untouched.
  return cleaned
    .split(' ')
    .map((word) => (/^[a-z]/.test(word) ? word[0].toUpperCase() + word.slice(1) : word))
    .join(' ');
}

const isContractor = (raw) => /contractor|contrator|consultant/i.test(String(raw || ''));

function conditionFor(remarks, status) {
  const text = String(remarks || '').toLowerCase();
  if (/new stock|warranty available/.test(text) && /new/i.test(status)) return 'New';
  if (/not working|not turning on|physically damaged|damaged panel|broken|no display/.test(text)) return 'Unusable';
  if (/motherboard|display issue|display broken|keyboard issue|restarting|shutdown|fan |battery problem|battery issue/.test(text)) return 'Damaged';
  if (/performance issue|performace issue|slowness|noise|inches|expired laptop/.test(text)) return 'Fair';
  return 'Good';
}

function decommissionReason(remarks) {
  const text = String(remarks || '').toLowerCase();
  if (/stolen/.test(text)) return 'Stolen';
  if (/missing|lost/.test(text)) return 'Lost';
  if (/not working|not turning on|motherboard|no display|display broken|panel damage|restarting|shutdown|physically damaged/.test(text)) return 'Hardware failure';
  if (/damaged beyond|broken/.test(text)) return 'Damaged beyond repair';
  return 'Obsolete / end of life';
}

function decommissionOutcome(priceFlag) {
  const flag = String(priceFlag || '').toUpperCase();
  if (flag.includes('SCRAP')) return 'Disposed / scrapped';
  if (flag.includes('CHARITY')) return 'Charity / goodwill';
  return 'Recycled';
}

/* ------------------------------------------------------------------ transform */

const HEADER_KEYS = {
  'issue date': 'issueDate',
  'invoice no': 'invoiceNo',
  'invoice date': 'invoiceDate',
  'laptop model': 'laptopModel',
  'serial number': 'serialNumber',
  'adapter serial number': 'adapterSerial',
  location: 'location',
  processor: 'processor',
  ram: 'ram',
  'hard disk': 'hardDisk',
  'user/stock': 'userStock',
  remarks: 'remarks',
  'warranty start': 'warrantyStart',
  'warranty expires': 'warrantyExpires',
  'asset owner': 'assetOwner',
  status: 'status',
  'purchase value': 'purchaseValue',
};

function toRecords(table) {
  const headers = table[0].map((cell) => String(cell || '').trim().toLowerCase());
  const index = {};
  for (const [header, key] of Object.entries(HEADER_KEYS)) {
    const at = headers.indexOf(header);
    if (at >= 0) index[key] = at;
  }
  const missing = Object.keys(HEADER_KEYS).filter(
    (header) => !(HEADER_KEYS[header] in index),
  );
  if (missing.length) throw new Error(`Spreadsheet is missing columns: ${missing.join(', ')}`);

  // Column 21 onward holds an embedded pivot summary, so only mapped columns are read.
  return table.slice(1).map((cells, offset) => {
    const record = { __row: offset + 2 };
    for (const [key, at] of Object.entries(index)) record[key] = String(cells[at] ?? '').trim();
    return record;
  });
}

function transform(records) {
  const assets = [];
  const rejects = [];
  const seenSerials = new Map();

  for (const record of records) {
    const reject = (message) => rejects.push({ row: record.__row, serial: record.serialNumber, message });

    // "PF1ZK7PN/PF2CPSPN" packs a replacement serial into one cell.
    const serials = record.serialNumber.split('/').map((part) => part.trim()).filter(Boolean);
    const serialNumber = (serials[0] || '').replace(/^#/, '').toUpperCase();
    if (!serialNumber) { reject('No serial number.'); continue; }
    if (seenSerials.has(serialNumber)) {
      reject(`Duplicate serial, first seen on row ${seenSerials.get(serialNumber)}.`);
      continue;
    }
    seenSerials.set(serialNumber, record.__row);

    const { brand, model } = splitBrandModel(record.laptopModel);
    if (!brand) { reject(`Cannot derive a brand from "${record.laptopModel}".`); continue; }

    const location = LOCATIONS[record.location.toLowerCase()];
    if (!location) { reject(`Unmapped location "${record.location}".`); continue; }

    const rawStatus = record.status.toUpperCase();
    const owner = personName(record.userStock);
    const { price, flag } = parsePrice(record.purchaseValue);

    let lifecycle = 'available';
    let status = 'Available';
    if (/RETIRED/.test(rawStatus)) lifecycle = 'decommission';
    else if (/MISSING/.test(rawStatus)) {
      lifecycle = 'available';
      status = /stolen/i.test(record.remarks) || /stolen/i.test(record.userStock) ? 'Stolen' : 'Lost';
    } else if (/USING/.test(rawStatus)) {
      if (owner) lifecycle = 'assign';
      else reject(`Status "${record.status}" but USER/STOCK is "${record.userStock}" — loaded as Available.`);
    }

    const purchaseDate = parseDate(record.invoiceDate);
    let warrantyEndDate = parseDate(record.warrantyExpires);
    // A handful of rows expire the warranty before the purchase date.
    if (purchaseDate && warrantyEndDate && warrantyEndDate < purchaseDate) {
      reject(`Warranty end ${warrantyEndDate} precedes purchase date ${purchaseDate} — warranty left blank.`);
      warrantyEndDate = '';
    }

    const notes = [
      record.remarks,
      serials[1] && `Replacement serial: ${serials[1]}`,
      record.adapterSerial && `Adapter: ${record.adapterSerial}`,
      record.assetOwner && `Asset owner: ${record.assetOwner}`,
      flag && `Sheet purchase value: ${flag}`,
      record.warrantyStart && `Warranty start: ${parseDate(record.warrantyStart) || record.warrantyStart}`,
      `Imported from laptop register row ${record.__row}`,
    ].filter(Boolean).join(' · ');

    assets.push({
      row: record.__row,
      serialNumber,
      assetType: 'Laptop',
      brand,
      model,
      processor: normaliseProcessor(record.processor),
      ram: normaliseCapacity(record.ram),
      ssd: normaliseCapacity(record.hardDisk),
      location,
      status,
      condition: conditionFor(record.remarks, record.status),
      poNumber: record.invoiceNo && !/^NA$/i.test(record.invoiceNo) ? record.invoiceNo : '',
      purchaseDate,
      purchasePrice: price,
      purchaseCurrency: price ? 'INR' : '',
      warrantyEndDate,
      notes,
      lifecycle,
      owner,
      contractor: isContractor(record.userStock),
      decommissionedAt: parseDate(record.issueDate) || warrantyEndDate || purchaseDate,
      decommissionReason: decommissionReason(record.remarks),
      decommissionOutcome: decommissionOutcome(flag),
      decommissionDetails: record.remarks || 'Retired in the legacy laptop register; no detail recorded.',
    });
  }
  return { assets, rejects };
}

/* ---------------------------------------------------------------------- write */

function loadContext(db) {
  const company = db.prepare('select id, name from companies limit 1').get();
  if (!company) throw new Error('No organisation found in the database.');
  const actor =
    db.prepare("select id, email from users where role = 'company_admin' and status = 'active' order by created_at limit 1").get() ||
    db.prepare('select id, email from users limit 1').get();
  if (!actor) throw new Error('No user found to attribute the import to.');
  return { companyId: company.id, companyName: company.name, actorId: actor.id, actorEmail: actor.email };
}

function main() {
  if (!fs.existsSync(FILE)) {
    console.error(`Spreadsheet not found: ${FILE}`);
    console.error('Save the laptop register as CSV there, or pass --file <path>.');
    process.exit(1);
  }
  const table = parseCsv(readText(FILE));
  const records = toRecords(table);
  const { assets, rejects } = transform(records);

  const counts = assets.reduce((all, asset) => {
    all[asset.lifecycle] = (all[asset.lifecycle] || 0) + 1;
    return all;
  }, {});
  const people = new Map();
  for (const asset of assets) {
    if (asset.lifecycle !== 'assign') continue;
    const key = asset.owner.toLowerCase();
    if (!people.has(key)) people.set(key, { name: asset.owner, location: asset.location, contractor: asset.contractor, devices: 0 });
    people.get(key).devices += 1;
  }

  console.log(`\nSource            ${FILE}`);
  console.log(`Database          ${DB_PATH}`);
  console.log(`Spreadsheet rows  ${records.length}`);
  console.log(`Importable assets ${assets.length}`);
  console.log(`  available/stock ${counts.available || 0}`);
  console.log(`  to assign       ${counts.assign || 0}`);
  console.log(`  to decommission ${counts.decommission || 0}`);
  console.log(`Employees to create ${people.size}`);
  console.log(`Rows needing attention ${rejects.length}`);
  for (const item of rejects.slice(0, 40)) console.log(`  row ${item.row} ${item.serial || '—'}: ${item.message}`);
  if (rejects.length > 40) console.log(`  … ${rejects.length - 40} more`);

  if (args.includes('--print')) {
    console.log('\nMapped rows:');
    for (const asset of assets)
      console.log(
        `  row ${String(asset.row).padStart(4)} ${asset.serialNumber.padEnd(18)} ${asset.brand.padEnd(10)} ` +
        `${asset.model.padEnd(24)} ${asset.location} ${asset.status.padEnd(9)} ${asset.condition.padEnd(8)} ${asset.lifecycle.padEnd(13)} ` +
        `${(asset.owner || '—').padEnd(28)} po=${(asset.poNumber || '—').padEnd(16)} ` +
        `buy=${(asset.purchaseDate || '—').padEnd(10)} ${(asset.purchasePrice ? asset.purchaseCurrency + ' ' + asset.purchasePrice : '—').padEnd(14)} ` +
        `wty=${(asset.warrantyEndDate || '—').padEnd(10)} ` +
        `${asset.processor} / ${asset.ram} / ${asset.ssd}` +
        (asset.lifecycle === 'decommission' ? ` | ${asset.decommissionedAt} ${asset.decommissionReason} → ${asset.decommissionOutcome}` : ''),
      );
  }

  if (!APPLY) {
    console.log('\nDry run — nothing written. Re-run with --apply to load.\n');
    return;
  }

  const db = new Database(DB_PATH);
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  const context = loadContext(db);
  console.log(`\nOrganisation      ${context.companyName}`);
  console.log(`Attributed to     ${context.actorEmail}`);

  const now = new Date().toISOString();
  const summary = { references: 0, employees: 0, assets: 0, allocations: 0, decommissions: 0 };

  const reference = db.prepare(
    `insert or ignore into company_reference_items (id, company_id, type, name, parent_name, created_by, created_at)
     values (?, ?, ?, ?, ?, ?, ?)`,
  );
  const nextTag = (() => {
    const row = db.prepare("select name from assets where company_id = ? and name like 'LAP-%' order by name desc limit 1").get(context.companyId);
    let next = row ? Number(String(row.name).slice(4)) || 0 : 0;
    return () => { next += 1; return `LAP-${String(next).padStart(4, '0')}`; };
  })();
  const nextEmployeeId = (() => {
    let next = 0;
    return () => { next += 1; return `IMP-${String(next).padStart(4, '0')}`; };
  })();

  const insertEmployee = db.prepare(
    `insert into asset_employees
     (id,company_id,employee_id,employment_type,first_name,last_name,full_name,work_email,phone,department,location,job_title,
      manager_employee_id,reporting_manager_id,start_date,end_date,status,notes,created_by,updated_by,created_at,updated_at)
     values (@id,@companyId,@employeeId,@employmentType,@firstName,@lastName,@fullName,null,null,null,@location,@jobTitle,
      null,null,null,null,'Active',@notes,@actorId,@actorId,@now,@now)`,
  );
  const insertAsset = db.prepare(
    `insert into assets
     (id,company_id,name,model,type,detail,status,owner,location,health,notes,serial_number,barcode,brand,processor,ram,ssd,
      ownership_type,warranty_end_date,vendor,po_number,purchase_date,purchase_price_minor,purchase_currency,
      created_by,updated_by,created_at,updated_at)
     values (@id,@companyId,@assetTag,@model,'Laptop',null,@status,null,@location,@condition,@notes,@serialNumber,null,@brand,
      @processor,@ram,@ssd,'Company Owned',@warrantyEndDate,null,@poNumber,@purchaseDate,@purchasePriceMinor,@purchaseCurrency,
      @actorId,@actorId,@now,@now)`,
  );
  const insertAllocation = db.prepare(
    `insert into asset_allocations
     (id,company_id,employee_id,asset_id,assigned_at,expected_return_at,condition_at_assignment,accessories_issued,
      handover_notes,assigned_by,created_at,updated_at)
     values (?,?,?,?,?,null,?,null,'Imported from the legacy laptop register.',?,?,?)`,
  );
  const insertDecommission = db.prepare(
    `insert into asset_decommissions
     (id,company_id,asset_id,decommissioned_at,reason,details,outcome,recipient_employee_id,recipient_name,created_by,created_at)
     values (?,?,?,?,?,?,?,null,?,?,?)`,
  );
  const insertAudit = db.prepare(
    `insert into asset_audit_logs
     (id,company_id,actor_user_id,action,entity_type,entity_id,previous_values,new_values,reason,created_at)
     values (?,?,?,?,?,?,null,?,?,?)`,
  );
  const audit = (action, entityType, entityId, next, reason = null) =>
    insertAudit.run(randomId('asset_audit'), context.companyId, context.actorId, action, entityType, entityId, JSON.stringify(next), reason, now);

  const run = db.transaction(() => {
    const brands = new Set(assets.map((asset) => asset.brand));
    const models = new Map(assets.map((asset) => [`${asset.brand}|${asset.model}`, asset]));
    const locations = new Set(assets.map((asset) => asset.location));
    for (const brand of brands)
      summary.references += reference.run(randomId('reference'), context.companyId, 'brand', brand, null, context.actorId, now).changes;
    for (const [, asset] of models)
      summary.references += reference.run(randomId('reference'), context.companyId, 'model', asset.model, asset.brand, context.actorId, now).changes;
    for (const location of locations)
      summary.references += reference.run(randomId('reference'), context.companyId, 'location', location, null, context.actorId, now).changes;

    const employeeIds = new Map();
    for (const [key, person] of people) {
      const existing = db
        .prepare('select id from asset_employees where company_id = ? and full_name = ? collate nocase')
        .get(context.companyId, person.name);
      if (existing) { employeeIds.set(key, existing.id); continue; }
      const parts = person.name.split(' ');
      const id = randomId('employee');
      insertEmployee.run({
        id,
        companyId: context.companyId,
        employeeId: nextEmployeeId(),
        employmentType: person.contractor ? 'Contractor' : 'Full-time',
        firstName: parts[0],
        lastName: parts.slice(1).join(' ') || parts[0],
        fullName: person.name,
        location: person.location,
        jobTitle: NOT_RECORDED,
        notes: 'Created from the legacy laptop register; job title and contact details still to be filled in.',
        actorId: context.actorId,
        now,
      });
      employeeIds.set(key, id);
      audit('employee_created', 'employee', id, { fullName: person.name, source: 'laptop register import' });
      summary.employees += 1;
    }

    for (const asset of assets) {
      const id = randomId('asset');
      const assetTag = nextTag();
      insertAsset.run({
        id,
        companyId: context.companyId,
        assetTag,
        model: asset.model,
        status: asset.status,
        location: asset.location,
        condition: asset.condition,
        notes: asset.notes,
        serialNumber: asset.serialNumber,
        brand: asset.brand,
        processor: asset.processor,
        ram: asset.ram,
        ssd: asset.ssd,
        warrantyEndDate: asset.warrantyEndDate || null,
        poNumber: asset.poNumber || null,
        purchaseDate: asset.purchaseDate || null,
        purchasePriceMinor: asset.purchasePrice ? Math.round(Number(asset.purchasePrice) * 100) : null,
        purchaseCurrency: asset.purchaseCurrency || null,
        actorId: context.actorId,
        now,
      });
      audit('asset_created', 'asset', id, { assetTag, serialNumber: asset.serialNumber, source: 'laptop register import' });
      summary.assets += 1;

      if (asset.lifecycle === 'assign') {
        const employeeId = employeeIds.get(asset.owner.toLowerCase());
        const allocationId = randomId('allocation');
        insertAllocation.run(
          allocationId, context.companyId, employeeId, id,
          asset.purchaseDate || now.slice(0, 10), asset.condition, context.actorId, now, now,
        );
        // Set the status explicitly rather than relying on the allocation
        // trigger: older deployed databases do not have it. This mirrors what
        // assignAsset() in src/lib/assets/asset-management.ts does, so it is correct
        // whether or not the trigger is present.
        db.prepare("update assets set status='Assigned',owner=?,updated_by=?,updated_at=? where id=? and company_id=?")
          .run(asset.owner, context.actorId, now, id, context.companyId);
        audit('asset_assigned', 'allocation', allocationId, { assetTag, employeeName: asset.owner });
        summary.allocations += 1;
      }

      if (asset.lifecycle === 'decommission') {
        let at = asset.decommissionedAt || now.slice(0, 10);
        if (asset.purchaseDate && at < asset.purchaseDate) at = asset.purchaseDate;
        const outcome = asset.decommissionOutcome;
        const recipient = outcome === 'Charity / goodwill' || outcome === 'Employee transfer' ? NOT_RECORDED : null;
        const decommissionId = randomId('decommission');
        insertDecommission.run(
          decommissionId, context.companyId, id, at, asset.decommissionReason,
          asset.decommissionDetails, outcome, recipient, context.actorId, now,
        );
        db.prepare("update assets set status='Decommissioned',owner=null,updated_by=?,updated_at=? where id=? and company_id=?")
          .run(context.actorId, now, id, context.companyId);
        audit('asset_decommissioned', 'asset', id,
          { status: 'Decommissioned', decommissionedAt: at, reason: asset.decommissionReason, outcome },
          asset.decommissionDetails);
        summary.decommissions += 1;
      }
    }
  });

  run();
  db.close();
  console.log('\nWritten:');
  for (const [key, value] of Object.entries(summary)) console.log(`  ${key.padEnd(14)} ${value}`);
  console.log('');
}

main();
