// Shared reader for HR intake emails (onboarding and offboarding).
// It reads "Label: value" style details in the shapes HR emails arrive in: plain text, bullet lists,
// Outlook HTML, tab or pipe tables, "Label - value", and a label with its value on the next line.
// Labels are matched against an explicit synonym map; anything else is ignored, never guessed.

const EMAIL = /[^\s@<>()[\]"',;:]+@[^\s@<>()[\]"',;:]+\.[A-Za-z]{2,}/;
const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };

/** Turns an email body (text or HTML) into plain lines. */
export function emailToText(input) {
  let text = String(input || '');
  if (/<\/?(?:p|div|br|td|th|tr|li|table|span|b|strong)\b/i.test(text)) {
    text = text
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|tr|li|h\d|table)>/gi, '\n')
      .replace(/<\/t[dh]>/gi, '\t')
      .replace(/<[^>]+>/g, '');
  }
  return text
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (match, code) => {
      const key = code.toLowerCase();
      if (key in ENTITIES) return ENTITIES[key];
      if (key.startsWith('#x')) return String.fromCodePoint(parseInt(key.slice(2), 16));
      if (key.startsWith('#')) return String.fromCodePoint(Number(key.slice(1)));
      return match;
    })
    .replace(/\r\n?/g, '\n')
    .replace(/[   ]/g, ' ')
    .replace(/[​-‍﻿]/g, '')
    .replace(/\*\*|__/g, '');
}

/** Lower-cases a label and folds punctuation so "Ticket No.", "Ticket #" and "ticket number" compare equal. */
export function normaliseLabel(label) {
  return String(label).toLowerCase()
    .replace(/e-mail/g, 'email')
    .replace(/#/g, ' number ')
    .replace(/\bno\b\.?/g, ' number ')
    .replace(/&/g, ' and ')
    .replace(/\(s\)/g, '')
    .replace(/[^a-z0-9/ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitLine(line) {
  const text = line.replace(/^\s*(?:[-*•·>]+|\d{1,2}[.)])\s*/, '').trim();
  if (!text) return null;
  const pipe = text.match(/^\|?\s*([^|]{1,60}?)\s*\|\s*([^|]*?)\s*\|?$/);
  if (pipe && text.includes('|')) return [pipe[1], pipe[2]];
  const colon = text.match(/^([^:：\t]{1,60}?)\s*[:：]\s*(.*)$/);
  if (colon) return [colon[1], colon[2]];
  const tab = text.match(/^([^\t]{1,60}?)\t+(.*)$/);
  if (tab) return [tab[1], tab[2]];
  const dash = text.match(/^(.{1,40}?)\s+[-–—]\s+(.+)$/);
  if (dash) return [dash[1], dash[2]];
  return [text, null];
}

/**
 * Reads labelled values. `synonyms` maps normalised labels to field keys.
 * The first occurrence of a field wins, so details later in a signature or a quoted reply do not overwrite it.
 * @param {string} input
 * @param {Record<string,string>} synonyms
 * @returns {Record<string,string>}
 */
export function readLabelledFields(input, synonyms) {
  const lines = emailToText(input).split('\n');
  /** @type {Record<string,string>} */
  const result = {};
  for (let index = 0; index < lines.length; index++) {
    const parts = splitLine(lines[index]);
    if (!parts) continue;
    const key = synonyms[normaliseLabel(parts[0])];
    if (!key || key in result) continue;
    let value = (parts[1] ?? '').trim();
    if (!value) {
      // "Start date:" on one line and the date on the next.
      const next = lines.slice(index + 1).find(line => line.trim());
      const nextParts = next ? splitLine(next) : null;
      if (next && !(nextParts && synonyms[normaliseLabel(nextParts[0])])) value = next.trim();
    }
    value = value.replace(/^["'“”]+|["'“”,;]+$/g, '').trim();
    if (value) result[key] = value;
  }
  return result;
}

/** First email address in a value, including Markdown and Outlook "<mailto:...>" forms. */
export function firstEmail(value) {
  return String(value || '').replace(/mailto:/gi, ' ').match(EMAIL)?.[0] || '';
}

/** "Sam Lee <sam@example.test>" or "Sam Lee (sam@example.test)" -> name and email. */
export function splitPerson(value) {
  const email = firstEmail(value);
  const name = String(value || '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/mailto:\S+/gi, '')
    .replace(EMAIL, '')
    .replace(/[<>()[\]]/g, ' ')
    .replace(/\s+[-–—,]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { name: EMAIL.test(name) ? '' : name, email };
}

/**
 * Cleans person and email fields in place: a name field that carries an email fills the matching email field,
 * and an email field keeps only a real address (an unusable value is dropped and reported missing, not rejected).
 * @param {Record<string,string>} data
 * @param {Array<[string,string]>} pairs name key and email key
 */
export function tidyPeople(data, pairs) {
  for (const [nameKey, emailKey] of pairs) {
    if (data[nameKey]) {
      const person = splitPerson(data[nameKey]);
      if (person.name) data[nameKey] = person.name; else delete data[nameKey];
      if (person.email && !data[emailKey]) data[emailKey] = person.email;
    }
    if (data[emailKey] !== undefined) {
      const email = firstEmail(data[emailKey]);
      if (email) data[emailKey] = email; else delete data[emailKey];
    }
  }
  return data;
}

export function normaliseArrangement(value) {
  const text = String(value || '').trim();
  if (/\b(remote|wfh|work(?:ing)? from home|home[- ]based|fully remote)\b/i.test(text)) return 'Remote';
  if (/\b(on[- ]?site|in[- ]office|office[- ]based|on premises)\b/i.test(text)) return 'On-site';
  return text;
}

export function normaliseLaptop(value) {
  const text = String(value || '').trim();
  if (/\b(developer|dev|engineering|engineer)\b/i.test(text)) return 'Developer';
  if (/\b(standard|general|business)\b/i.test(text)) return 'Standard';
  return text;
}

// Synonyms shared by both intake forms. Keys are normalised with normaliseLabel.
export const personSynonyms = {
  name: 'employeeName', 'full name': 'employeeName', 'employee name': 'employeeName', 'employee full name': 'employeeName',
  employee: 'employeeName', 'staff member': 'employeeName', 'staff name': 'employeeName',
  email: 'employeeEmail', 'email address': 'employeeEmail', 'employee email': 'employeeEmail', 'employee email address': 'employeeEmail',
  'work email': 'employeeEmail', 'work email address': 'employeeEmail', 'company email': 'employeeEmail',
  'hr representative': 'hrName', 'hr contact': 'hrName', 'hr contact name': 'hrName', 'hr name': 'hrName', hr: 'hrName', 'hr partner': 'hrName', 'hr business partner': 'hrName',
  'hr email': 'hrEmail', 'hr contact email': 'hrEmail', 'hr email address': 'hrEmail', 'hr representative email': 'hrEmail',
  manager: 'managerName', 'reporting manager': 'managerName', 'manager name': 'managerName', 'line manager': 'managerName',
  'hiring manager': 'managerName', supervisor: 'managerName', 'reports to': 'managerName', 'direct manager': 'managerName',
  'manager email': 'managerEmail', 'reporting manager email': 'managerEmail', 'line manager email': 'managerEmail',
  'manager email address': 'managerEmail', 'hiring manager email': 'managerEmail', 'supervisor email': 'managerEmail',
  location: 'location', office: 'location', site: 'location', 'office location': 'location', 'work location': 'location', 'base location': 'location', 'employee location': 'location',
  'work arrangement': 'workArrangement', 'working arrangement': 'workArrangement', arrangement: 'workArrangement',
  'work mode': 'workArrangement', 'work type': 'workArrangement', 'working model': 'workArrangement',
  'ticket number': 'ticketNumber', ticket: 'ticketNumber', 'ticket id': 'ticketNumber', 'ticket reference': 'ticketNumber',
  reference: 'ticketNumber', 'reference number': 'ticketNumber', 'request number': 'ticketNumber', 'case number': 'ticketNumber',
};
