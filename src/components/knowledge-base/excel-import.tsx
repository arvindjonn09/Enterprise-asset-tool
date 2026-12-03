'use client';

import { useEffect, useRef, useState } from 'react';
import type { CellValue, Sheet, SheetData } from 'read-excel-file/browser';
import { categories } from '@/lib/knowledge-base/categories.mjs';
import { jsonRequest, knowledgeUrl, requestKnowledge, type ImportReview, type ImportRow } from '@/lib/knowledge-base/types';

type Target = 'skip' | 'title' | 'detail' | 'body' | 'tags';
type Mapping = { target: Target; label: string };
const statuses = { new: 'New', update: 'Update', unchanged: 'Unchanged', check: 'Needs checking' };

function cellText(cell?: CellValue | null) {
  if (cell instanceof Date) return cell.toISOString().replace(/T00:00:00\.000Z$/, '');
  return cell == null ? '' : String(cell).trim();
}

function initialMapping(sheet: SheetData) {
  let hasTitle = false;
  return (sheet[0] ?? []).map((cell, index): Mapping => {
    const label = cellText(cell) || `Column ${index + 1}`;
    if (!hasTitle && /^(application( name)?|app( name)?|title|name|software( name)?|product( name)?)$/i.test(label)) {
      hasTitle = true;
      return { target: 'title', label };
    }
    if (/^tags?$/i.test(label)) return { target: 'tags', label };
    if (/^(notes?|steps?|description)$/i.test(label)) return { target: 'body', label };
    if (/\b(groups?|sku|approver|object id|licen[cs]e)\b/i.test(label)) return { target: 'detail', label };
    return { target: 'skip', label };
  });
}

function mappedRows(sheet: SheetData, mapping: Mapping[], category: string) {
  const rows = sheet.slice(1).flatMap((row, index) => {
    const values = mapping.map((_, column) => cellText(row[column]));
    if (!values.some((value, column) => value && mapping[column].target !== 'skip')) return [];
    const result: ImportRow = { number: index + 2, title: '', details: [], body: '', tags: [] };
    const notes: string[] = [];
    mapping.forEach(({ target, label }, column) => {
      const value = values[column];
      if (target === 'title') result.title = value;
      if (target === 'detail' && value) result.details.push({ label, value });
      if (target === 'body' && value) notes.push(value);
      if (target === 'tags') result.tags.push(...value.split(/[,\n]/).map(tag => tag.trim()).filter(Boolean));
    });
    result.body = notes.join('\n\n');
    return [result];
  });
  const isGroup = (label: string) => /\b(?:azure|entra)\b.*\bgroups?\b/i.test(label) && !/\b(?:id|guid)\b/i.test(label);
  const group = category === categories[0] && mapping.find(item => item.target === 'detail' && isGroup(item.label));
  if (group) {
    const key = (title: string) => title.toLowerCase().replace(/\s+/g, ' ');
    const withGroup = new Set(rows.filter(row => row.details.some(detail => isGroup(detail.label))).map(row => key(row.title)));
    for (const row of rows) {
      const title = key(row.title);
      if (title && !withGroup.has(title)) {
        row.details.push({ label: group.label, value: '' });
        withGroup.add(title);
      }
    }
  }
  return rows;
}

export function ExcelImport({ onCancel, onImported }: { onCancel: () => void; onImported: (count: number) => void }) {
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [mapping, setMapping] = useState<Mapping[]>([]);
  const [category, setCategory] = useState(categories[0]);
  const [review, setReview] = useState<ImportReview>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const sheet = sheets[sheetIndex]?.data;
  const titleCount = mapping.filter(item => item.target === 'title').length;
  const valid = titleCount === 1 && mapping.every(item => item.target !== 'detail' || item.label.trim());
  const changes = review?.preview.filter(row => row.status === 'new' || row.status === 'update').length ?? 0;
  const needsCheck = review?.preview.some(row => row.status === 'check');

  useEffect(() => { fileInput.current?.focus(); }, []);
  useEffect(() => { if (review) heading.current?.focus(); }, [review]);

  function chooseSheet(index: number, workbook = sheets) {
    setSheetIndex(index);
    setMapping(initialMapping(workbook[index].data));
    setReview(undefined);
    setError('');
  }

  async function readWorkbook(file?: File) {
    setSheets([]);
    setMapping([]);
    setReview(undefined);
    setError('');
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name) || file.size > 10 * 1024 * 1024) {
      setError('Choose an .xlsx workbook up to 10 MB.');
      return;
    }
    setBusy(true);
    try {
      const { default: readXlsx } = await import('read-excel-file/browser');
      const workbook = await readXlsx(file);
      if (!workbook.length) throw new Error('The workbook has no worksheets.');
      setSheets(workbook);
      chooseSheet(0, workbook);
    } catch {
      setError('Unable to read this Excel workbook. Check that it opens in Excel and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function run(mode: 'preview' | 'commit') {
    if (!sheet || !valid) return;
    setBusy(true);
    setError('');
    try {
      const rows = mappedRows(sheet, mapping, category);
      const request = jsonRequest('POST', { mode, category, rows, token: review?.token });
      if (mode === 'commit') {
        const result = await requestKnowledge<{ imported: number }>(`${knowledgeUrl}/import`, request);
        onImported(result.imported);
      } else {
        setReview(await requestKnowledge<ImportReview>(`${knowledgeUrl}/import`, request));
      }
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="kb-panel kb-editor">
    <h2>Import Excel</h2>
    <fieldset disabled={busy} className="kb-fields">
      <label>Excel workbook<input ref={fileInput} type="file" accept=".xlsx" onChange={event => void readWorkbook(event.target.files?.[0])} /></label>
      {sheet && !review && <>
        <div className="kb-pair">
          <label>Worksheet<select value={sheetIndex} onChange={event => chooseSheet(Number(event.target.value))}>
            {sheets.map(({ sheet: name }, index) => <option key={name} value={index}>{name}</option>)}
          </select></label>
          <label>Category for new entries<select value={category} onChange={event => setCategory(event.target.value)}>
            {categories.map(name => <option key={name}>{name}</option>)}
          </select></label>
        </div>
        <h3>Match columns</h3>
        <p className="kb-muted">The first row supplies column names. Map exactly one column to Title. Rows for the same title are combined.</p>
        {!mapping.length && <p>This worksheet is empty.</p>}
        {mapping.map(({ target, label }, index) => <div className="kb-pair" key={index}>
          <label>{cellText(sheet[0]?.[index]) || `Column ${index + 1}`}<select value={target} onChange={event => {
            const next = event.target.value as Target;
            setMapping(mapping.map((item, i) => i === index ? { ...item, target: next } : item));
          }}>
            <option value="skip">Skip column</option><option value="title">Title</option>
            <option value="detail">Key detail</option><option value="body">Steps or notes</option><option value="tags">Tags</option>
          </select></label>
          {target === 'detail' && <label>Detail label<input maxLength={100} value={label} onChange={event => {
            setMapping(mapping.map((item, i) => i === index ? { ...item, label: event.target.value } : item));
          }} /></label>}
        </div>)}
      </>}
      {review && <>
        <h3 ref={heading} tabIndex={-1}>Review import</h3>
        <p className="kb-muted">Expand an entry to see the mapped workbook values. Updates keep existing details and add new information. Correct any rows that need checking before confirming.</p>
        <div className="kb-table-wrap">
          <table className="kb-import-table">
            <thead><tr><th scope="col">Excel rows</th><th scope="col">Entry</th><th scope="col">Status</th></tr></thead>
            <tbody>{review.preview.map(row => <tr key={row.rows.join(',')}>
              <td>{row.rows.join(', ')}</td>
              <td>{row.status === 'check' ? row.title || 'Untitled' : <details>
                <summary>{row.title}</summary>
                <p className="kb-muted">{row.category}</p>
                <dl>{row.details.map(({ label, value }, index) => <div key={index}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
                {row.body && <p className="kb-notes">{row.body}</p>}
                {row.tags.length > 0 && <p>{row.tags.join(', ')}</p>}
              </details>}</td>
              <td><strong>{statuses[row.status]}</strong>{row.message && <div className="kb-error">{row.message}</div>}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </>}
      {error && <p className="kb-error" role="alert">{error}</p>}
      <footer className="kb-actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        {review && <button type="button" onClick={() => { setReview(undefined); setError(''); }}>Change column mapping</button>}
        {review && <button type="button" onClick={() => void run('preview')}>Refresh preview</button>}
        {sheet && !review && <button type="button" className="kb-primary" disabled={!valid} onClick={() => void run('preview')}>Preview import</button>}
        {review && <button type="button" className="kb-primary" disabled={needsCheck || !changes} onClick={() => void run('commit')}>Confirm import ({changes})</button>}
        {busy && <span role="status">Working…</span>}
      </footer>
    </fieldset>
  </section>;
}
