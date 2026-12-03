import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { categories } from './categories.mjs';
import { searchPattern, searchTerms } from './search.mjs';

export class KnowledgeError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function migrateKnowledgeBase(db) {
  db.transaction(() => db.exec(`
    CREATE TABLE IF NOT EXISTS kb_entries (
      id TEXT PRIMARY KEY, company_id TEXT NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL,
      details TEXT NOT NULL, body TEXT NOT NULL, tags TEXT NOT NULL, related TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active','archived')),
      created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL,
      search_text TEXT NOT NULL, revision INTEGER NOT NULL,
      UNIQUE (company_id, id)
    );
    CREATE INDEX IF NOT EXISTS kb_entry_scope ON kb_entries(company_id, status, updated_at DESC, id);
    CREATE TABLE IF NOT EXISTS kb_entry_events (
      id TEXT PRIMARY KEY, company_id TEXT NOT NULL, entry_id TEXT NOT NULL, actor_id TEXT NOT NULL,
      action TEXT NOT NULL, snapshot TEXT NOT NULL, created_at TEXT NOT NULL, revision INTEGER NOT NULL,
      UNIQUE (company_id, entry_id, revision),
      FOREIGN KEY (company_id, entry_id) REFERENCES kb_entries(company_id, id)
    );
    CREATE TRIGGER IF NOT EXISTS kb_events_no_update BEFORE UPDATE ON kb_entry_events
      BEGIN SELECT RAISE(ABORT, 'Knowledge base history is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS kb_events_no_delete BEFORE DELETE ON kb_entry_events
      BEGIN SELECT RAISE(ABORT, 'Knowledge base history is immutable'); END;
    CREATE TABLE IF NOT EXISTS kb_pins (
      company_id TEXT NOT NULL, user_id TEXT NOT NULL, entry_id TEXT NOT NULL,
      PRIMARY KEY (company_id, user_id, entry_id),
      FOREIGN KEY (company_id, entry_id) REFERENCES kb_entries(company_id, id)
    );
  `))();
}

function cleanText(value, label, max, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new KnowledgeError(`${label} must ${required ? 'contain 1 to' : 'have at most'} ${max} characters.`);
  }
  return value.trim();
}

function boundedArray(value, label, max) {
  if (!Array.isArray(value) || value.length > max) throw new KnowledgeError(`Provide up to ${max} ${label}.`);
  return value;
}

function normalize(input) {
  const title = cleanText(input.title, 'Title', 240, true);
  const category = cleanText(input.category, 'Category', 60, true);
  if (!categories.includes(category)) throw new KnowledgeError('Choose a valid category.');
  const details = boundedArray(input.details ?? [], 'key details', 250).map(detail => {
    const label = cleanText(detail?.label, 'Detail label', 100, true);
    return { label, value: cleanText(detail?.value, `Value for "${label}"`, 4000, true) };
  });
  const tags = [...new Map(boundedArray(input.tags ?? [], 'tags', 40)
    .map(tag => cleanText(tag, 'Tag', 60, true))
    .map(tag => [tag.toLowerCase(), tag])).values()];
  const related = [...new Set(boundedArray(input.related ?? [], 'related entries', 30)
    .map(id => cleanText(id, 'Related entry ID', 64, true)))];
  return { title, category, details, body: cleanText(input.body, 'Steps or notes', 30000), tags, related };
}

function findEntry(db, user, id) {
  const row = db.prepare('SELECT * FROM kb_entries WHERE company_id = ? AND id = ?').get(user.companyId, id);
  if (!row) throw new KnowledgeError('Entry not found.', 404);
  return row;
}

function entryData(row) {
  return {
    title: row.title, category: row.category, details: JSON.parse(row.details),
    body: row.body, tags: JSON.parse(row.tags), related: JSON.parse(row.related),
  };
}

function excerpt(value, pattern) {
  const match = pattern?.exec(value);
  const start = Math.max(0, (match?.index ?? 0) - 35);
  const end = Math.max(start + 160, match ? match.index + match[0].length + 30 : 0);
  return (start ? '…' : '') + value.slice(start, end) + (value.length > end ? '…' : '');
}

export function listEntries(db, user, options = {}) {
  const terms = searchTerms(cleanText(options.q, 'Search', 240));
  const pattern = searchPattern(terms);
  const category = options.category ?? '';
  if (category && !categories.includes(category)) throw new KnowledgeError('Choose a valid category.');
  // ponytail: literal keyword scans are sufficient for a few thousand entries per company. Move to FTS5 if search becomes slow.
  const status = options.archived ? 'archived' : 'active';
  const page = options.page ?? 1;
  if (!Number.isInteger(page) || page < 1 || page > 1000000) throw new KnowledgeError('Choose a valid page.');
  const pageSize = 20;
  const scope = `
    FROM kb_entries e LEFT JOIN kb_pins p
      ON p.company_id = e.company_id AND p.entry_id = e.id AND p.user_id = @userId
    WHERE e.company_id = @companyId AND e.status = @status
      AND NOT EXISTS (
        SELECT 1 FROM json_each(@terms)
        WHERE CASE WHEN value NOT GLOB '*[^0-9]*'
          THEN (' ' || e.search_text || ' ') NOT GLOB ('*[^0-9]' || value || '[^0-9]*')
          ELSE instr(e.search_text, value) = 0
        END
      )
  `;
  const params = { userId: user.id, companyId: user.companyId, status, terms: JSON.stringify(terms) };
  const groups = db.prepare(`
    SELECT e.category, COUNT(*) AS total, COUNT(p.entry_id) AS pinned ${scope} GROUP BY e.category
  `).all(params);
  const counts = Object.fromEntries(categories.map(name => [name, 0]));
  let total = 0;
  let pinned = 0;
  let matched = 0;
  for (const group of groups) {
    counts[group.category] = group.total;
    total += group.total;
    pinned += group.pinned;
    if (!category || group.category === category) matched += options.pinned ? group.pinned : group.total;
  }
  const pages = Math.ceil(matched / pageSize);
  const currentPage = Math.min(page, Math.max(pages, 1));
  const rows = db.prepare(`
    SELECT e.id, e.title, e.category, e.tags, e.updated_at, p.entry_id IS NOT NULL AS pinned,
      CASE WHEN @searching = 0 THEN '[]' ELSE e.details END AS details,
      CASE WHEN @searching = 0 THEN substr(e.body, 1, 161) ELSE e.body END AS body
    ${scope}
      AND (@category = '' OR e.category = @category) AND (@pinned = 0 OR p.entry_id IS NOT NULL)
    ORDER BY e.updated_at DESC, e.id LIMIT @pageSize OFFSET @offset
  `).all({ ...params, searching: terms.length ? 1 : 0, category, pinned: options.pinned ? 1 : 0, pageSize, offset: (currentPage - 1) * pageSize });
  const entries = rows.map(row => {
    const detailMatch = pattern && !pattern.test(row.body) && JSON.parse(row.details)
      .flatMap(({ label, value }) => [label, value]).find(value => pattern.test(value));
    return {
      id: row.id, title: row.title, category: row.category, pinned: Boolean(row.pinned), updatedAt: row.updated_at,
      tags: JSON.parse(row.tags), snippet: excerpt(detailMatch || row.body, pattern),
    };
  });
  return { entries, counts, total, pinned, page: currentPage, pages };
}

export function getEntry(db, user, id) {
  const row = findEntry(db, user, cleanText(id, 'Entry ID', 64, true));
  const data = entryData(row);
  const related = db.prepare(`
    SELECT id, title, status FROM kb_entries
    WHERE company_id = ? AND id IN (SELECT value FROM json_each(?))
    ORDER BY title
  `).all(user.companyId, row.related);
  const events = db.prepare(`
    SELECT e.action, e.created_at AS createdAt, e.revision,
      trim(coalesce(u.first_name, '') || ' ' || coalesce(u.last_name, '')) AS actor
    FROM kb_entry_events e LEFT JOIN users u ON u.id = e.actor_id AND u.company_id = e.company_id
    WHERE e.company_id = ? AND e.entry_id = ? ORDER BY e.revision DESC
  `).all(user.companyId, row.id);
  const pinned = Boolean(db.prepare('SELECT 1 FROM kb_pins WHERE company_id = ? AND user_id = ? AND entry_id = ?')
    .get(user.companyId, user.id, row.id));
  return { ...data, related, pinned, id: row.id, revision: row.revision, status: row.status, updatedAt: row.updated_at, events };
}

export function getSnapshot(db, user, id, revision) {
  const entryId = cleanText(id, 'Entry ID', 64, true);
  if (!Number.isSafeInteger(revision) || revision < 1) throw new KnowledgeError('Choose a valid revision.');
  const event = db.prepare('SELECT snapshot FROM kb_entry_events WHERE company_id = ? AND entry_id = ? AND revision = ?')
    .get(user.companyId, entryId, revision);
  if (!event) throw new KnowledgeError('Entry revision not found.', 404);
  return JSON.parse(event.snapshot);
}

function writeEntry(db, user, data, previous, action, status = 'active') {
  const id = previous?.id ?? randomUUID();
  const revision = (previous?.revision ?? 0) + 1;
  const time = new Date().toISOString();
  const search = [data.title, data.body, ...data.tags, ...data.details.flatMap(({ label, value }) => [label, value])]
    .join('\n').toLowerCase();
  const values = [data.title, data.category, JSON.stringify(data.details), data.body, JSON.stringify(data.tags),
    JSON.stringify(data.related), status, user.id, time, search, revision];
  if (previous) {
    db.prepare(`UPDATE kb_entries SET title = ?, category = ?, details = ?, body = ?, tags = ?, related = ?,
      status = ?, updated_by = ?, updated_at = ?, search_text = ?, revision = ? WHERE company_id = ? AND id = ?`)
      .run(...values, user.companyId, id);
  } else {
    db.prepare(`INSERT INTO kb_entries
      (id, company_id, title, category, details, body, tags, related, status, updated_by, updated_at, search_text, revision, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, user.companyId, ...values, user.id, time);
  }
  db.prepare(`INSERT INTO kb_entry_events (id, company_id, entry_id, actor_id, action, snapshot, created_at, revision)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(randomUUID(), user.companyId, id, user.id, action, JSON.stringify({ ...data, status }), time, revision);
  return { id, revision };
}

function requireCurrent(row, revision) {
  if (row.status !== 'active') throw new KnowledgeError('This entry is archived.', 409);
  if (row.revision !== revision) throw new KnowledgeError('This entry changed. Reopen it before saving.', 409);
}

export function saveEntry(db, user, input, id) {
  const data = normalize(input);
  return db.transaction(() => {
    const previous = id ? findEntry(db, user, cleanText(id, 'Entry ID', 64, true)) : null;
    if (previous) requireCurrent(previous, input.revision);
    for (const related of data.related) {
      if (related === id) throw new KnowledgeError('An entry cannot link to itself.');
      findEntry(db, user, related);
    }
    return writeEntry(db, user, data, previous, previous ? 'Edited' : 'Created');
  }).immediate();
}

export function archiveEntry(db, user, input) {
  return db.transaction(() => {
    const row = findEntry(db, user, cleanText(input.id, 'Entry ID', 64, true));
    requireCurrent(row, input.revision);
    return writeEntry(db, user, entryData(row), row, 'Archived', 'archived');
  }).immediate();
}

export function togglePin(db, user, input) {
  if (typeof input.pinned !== 'boolean') throw new KnowledgeError('Choose whether to pin the entry.');
  return db.transaction(() => {
    const row = findEntry(db, user, cleanText(input.id, 'Entry ID', 64, true));
    if (row.status !== 'active') throw new KnowledgeError('This entry is archived.', 409);
    if (input.pinned) {
      db.prepare('INSERT OR IGNORE INTO kb_pins (company_id, user_id, entry_id) VALUES (?, ?, ?)')
        .run(user.companyId, user.id, row.id);
    } else {
      db.prepare('DELETE FROM kb_pins WHERE company_id = ? AND user_id = ? AND entry_id = ?')
        .run(user.companyId, user.id, row.id);
    }
    return { id: row.id, pinned: input.pinned };
  }).immediate();
}

const titleKey = title => title.toLowerCase().replace(/\s+/g, ' ');

function combine(base, next) {
  const detailKey = row => JSON.stringify([row.label.toLowerCase(), row.value]);
  const seenDetails = new Set(base.details.map(detailKey));
  const details = [...base.details];
  for (const row of next.details) {
    const key = detailKey(row);
    if (!seenDetails.has(key)) details.push(row);
    seenDetails.add(key);
  }
  const body = next.body && !`\n\n${base.body}\n\n`.includes(`\n\n${next.body}\n\n`)
    ? [base.body, next.body].filter(Boolean).join('\n\n') : base.body;
  const seenTags = new Set(base.tags.map(tag => tag.toLowerCase()));
  const tags = [...base.tags, ...next.tags.filter(tag => !seenTags.has(tag.toLowerCase()))];
  return normalize({ ...base, details, body, tags });
}

function planImport(db, user, input) {
  const rows = boundedArray(input.rows, 'worksheet rows', 1000);
  if (!rows.length) throw new KnowledgeError('The workbook has no data rows.');
  const targets = new Map();
  for (const row of db.prepare('SELECT id, title, status, revision FROM kb_entries WHERE company_id = ?').all(user.companyId)) {
    const key = titleKey(row.title);
    if (!targets.has(key)) targets.set(key, []);
    targets.get(key).push(row);
  }
  const groups = new Map();
  const preview = [];
  const rowNumbers = new Set();
  for (const row of rows) {
    const number = row?.number;
    if (!Number.isSafeInteger(number) || number < 2 || number > 1048576 || rowNumbers.has(number)) {
      throw new KnowledgeError('Worksheet row numbers must be valid and unique.');
    }
    rowNumbers.add(number);
    const title = typeof row.title === 'string' ? row.title.trim().slice(0, 240) : '';
    try {
      const data = normalize({ ...row, category: input.category, related: [] });
      const key = titleKey(data.title);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ number, data });
    } catch (error) {
      if (!(error instanceof KnowledgeError)) throw error;
      preview.push({ title, rows: [number], status: 'check', message: error.message, details: [], body: '', tags: [] });
    }
  }
  const writes = [];
  for (const [key, group] of groups) {
    const numbers = group.map(row => row.number);
    const incoming = group.map(row => row.data);
    const [first, ...rest] = incoming;
    const found = targets.get(key) ?? [];
    const previous = found[0];
    try {
      if (found.length > 1) throw new KnowledgeError('Multiple existing entries share this title. Use a unique title in the workbook.');
      if (previous?.status === 'archived') throw new KnowledgeError('This title matches an archived entry. Use a different title.');
      const mapped = rest.reduce(combine, first);
      const current = previous && entryData(findEntry(db, user, previous.id));
      const data = current ? incoming.reduce(combine, current) : mapped;
      const changed = !isDeepStrictEqual(current, data);
      const status = !previous ? 'new' : changed ? 'update' : 'unchanged';
      preview.push({ title: data.title, category: data.category, rows: numbers, status, details: mapped.details, body: mapped.body, tags: mapped.tags });
      if (changed) writes.push({ previous, incoming, mapped });
    } catch (error) {
      if (!(error instanceof KnowledgeError)) throw error;
      preview.push({ title: first.title, rows: numbers, status: 'check', message: error.message, details: [], body: '', tags: [] });
    }
  }
  preview.sort((a, b) => a.rows[0] - b.rows[0]);
  const token = createHash('sha256').update(JSON.stringify([user.companyId, user.id, preview,
    writes.map(({ previous, incoming }) => [previous?.id, previous?.revision, incoming])])).digest('hex');
  return { preview, token, writes };
}

export function importEntries(db, user, input) {
  if (input.mode !== 'preview' && input.mode !== 'commit') throw new KnowledgeError('Choose preview or confirm.');
  if (input.mode === 'preview') {
    const { preview, token } = db.transaction(() => planImport(db, user, input))();
    return { preview, token };
  }
  return db.transaction(() => {
    const { preview, token, writes } = planImport(db, user, input);
    if (input.token !== token) throw new KnowledgeError('The import changed. Review it again before confirming.', 409);
    if (preview.some(row => row.status === 'check')) throw new KnowledgeError('Resolve the rows that need checking before confirming.');
    for (const { previous, incoming, mapped } of writes) {
      const data = previous ? incoming.reduce(combine, entryData(findEntry(db, user, previous.id))) : mapped;
      writeEntry(db, user, data, previous, previous ? 'Updated by import' : 'Created by import');
    }
    return { imported: writes.length };
  }).immediate();
}
