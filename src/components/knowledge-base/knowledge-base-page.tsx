'use client';

import { Archive, Copy, FileSpreadsheet, Pin, Plus, Search } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { AppMobileNav } from '@/components/navigation/app-mobile-nav';
import { AppSidebarNav } from '@/components/navigation/app-sidebar-nav';
import { SidebarProfile } from '@/components/profile/sidebar-profile';
import { ProductBrand } from '@/components/shared/product-brand';
import { categories } from '@/lib/knowledge-base/categories.mjs';
import { searchPattern, searchTerms } from '@/lib/knowledge-base/search.mjs';
import { jsonRequest, knowledgeUrl, KnowledgeRequestError, requestKnowledge, type Entry, type EntryList, type EntrySnapshot, type RelatedEntry } from '@/lib/knowledge-base/types';
import { EntryEditor } from './entry-editor';
import { ExcelImport } from './excel-import';
import './knowledge-base.css';

type Scope = 'all' | 'pinned' | 'archived';
type Panel = 'library' | 'new' | 'edit' | 'import';
const timestamp = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function highlight(value: string, pattern: RegExp | null) {
  if (!pattern) return value;
  const parts = value.split(pattern);
  return parts.map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : <Fragment key={index}>{part}</Fragment>);
}

function EntryHistory({ entry }: { entry: Entry }) {
  const [revision, setRevision] = useState<number>();
  const [result, setResult] = useState<{ revision: number; snapshot?: EntrySnapshot; error?: string }>();
  useEffect(() => {
    if (!revision) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ id: entry.id, revision: String(revision) });
    requestKnowledge<{ snapshot: EntrySnapshot }>(`${knowledgeUrl}?${params}`, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setResult({ revision, snapshot: data.snapshot }); })
      .catch((error: Error) => { if (!controller.signal.aborted) setResult({ revision, error: error.message }); });
    return () => controller.abort();
  }, [entry.id, revision]);
  const snapshot = result?.revision === revision ? result?.snapshot : undefined;
  const error = result?.revision === revision ? result?.error : undefined;
  return <details className="kb-history">
    <summary>Entry history ({entry.events.length})</summary>
    <ol>{entry.events.map(event => <li key={event.revision}>
      <button type="button" aria-expanded={revision === event.revision} onClick={() => {
        setResult(undefined);
        setRevision(revision === event.revision ? undefined : event.revision);
      }}>{event.action} · {timestamp(event.createdAt)}{event.actor && ` · ${event.actor}`}</button>
      {revision === event.revision && (snapshot ? <>
        <p><strong>{snapshot.title}</strong> · {snapshot.category}</p>
        <dl>{snapshot.details.map(({ label, value }, index) => <div key={index}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {snapshot.body && <p className="kb-notes">{snapshot.body}</p>}
        {snapshot.tags.length > 0 && <p>{snapshot.tags.join(', ')}</p>}
      </> : error ? <p className="kb-error" role="alert">{error}</p> : <p role="status">Loading revision…</p>)}
    </li>)}</ol>
  </details>;
}

export function KnowledgeBasePage({ canManage, isAdmin, canViewFinancials }: {
  canManage: boolean;
  isAdmin: boolean;
  canViewFinancials: boolean;
}) {
  const [panel, setPanel] = useState<Panel>('library');
  const [scope, setScope] = useState<Scope>('all');
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [selection, setSelection] = useState('');
  const [relatedSelection, setRelatedSelection] = useState('');
  const [list, setList] = useState<{ key: string; data?: EntryList; error?: string }>();
  const [detail, setDetail] = useState<{ key: string; entry?: Entry; error?: string }>();
  const [editTarget, setEditTarget] = useState<Entry>();
  const [archivePrompt, setArchivePrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const newEntry = useRef<HTMLButtonElement>(null);
  const importButton = useRef<HTMLButtonElement>(null);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const focusEntry = useRef('');

  const listKey = JSON.stringify([scope, category, query.trim(), page, version]);
  const data = list?.key === listKey ? list.data : undefined;
  const listError = list?.key === listKey ? list.error : undefined;
  const summary = data?.entries.find(row => row.id === selection) ?? data?.entries[0];
  const selectedId = relatedSelection || summary?.id;
  const detailKey = selectedId ? `${selectedId}:${version}` : '';
  const entry = detail?.key === detailKey ? detail.entry : undefined;
  const detailError = detail?.key === detailKey ? detail.error : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ q: query.trim(), category, page: String(page), pinned: scope === 'pinned' ? '1' : '', archived: scope === 'archived' ? '1' : '' });
    const timer = window.setTimeout(() => {
      requestKnowledge<EntryList>(`${knowledgeUrl}?${params}`, { signal: controller.signal })
        .then(result => { if (!controller.signal.aborted) setList({ key: listKey, data: result }); })
        .catch((cause: Error) => { if (!controller.signal.aborted) setList({ key: listKey, error: cause.message }); });
    }, query.trim() ? 180 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [listKey, scope, category, query, page]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    requestKnowledge<{ entry: Entry }>(`${knowledgeUrl}?id=${encodeURIComponent(selectedId)}`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setDetail({ key: detailKey, entry: result.entry }); })
      .catch((cause: Error) => { if (!controller.signal.aborted) setDetail({ key: detailKey, error: cause.message }); });
    return () => controller.abort();
  }, [detailKey, selectedId]);

  useEffect(() => {
    if (panel === 'library' && entry && detailTitle.current && focusEntry.current === entry.id) {
      detailTitle.current.focus();
      focusEntry.current = '';
    }
  }, [data, entry, panel]);

  useEffect(() => {
    if (panel !== 'library') return;
    function focusSearch(event: KeyboardEvent) {
      if (event.defaultPrevented || event.key !== '/' || event.ctrlKey || event.altKey || event.metaKey ||
        (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]'))) return;
      event.preventDefault();
      search.current?.focus();
    }
    document.addEventListener('keydown', focusSearch);
    return () => document.removeEventListener('keydown', focusSearch);
  }, [panel]);

  function refresh() { setVersion(value => value + 1); }

  function openPanel(next: Panel) {
    setNotice('');
    setError('');
    setArchivePrompt('');
    if (next === 'edit') setEditTarget(entry);
    setPanel(next);
  }

  function closePanel() {
    if (panel === 'edit') {
      refresh();
      setPanel('library');
      requestAnimationFrame(() => search.current?.focus());
      return;
    }
    const trigger = panel === 'new' ? newEntry : importButton;
    setPanel('library');
    requestAnimationFrame(() => trigger.current?.focus());
  }

  function openEntry(row: RelatedEntry) {
    setSelection(row.id);
    setRelatedSelection(row.id);
    setScope(row.status === 'archived' ? 'archived' : 'all');
    setQuery('');
    setCategory('');
    setPage(1);
    setArchivePrompt('');
    if (entry?.id === row.id) detailTitle.current?.focus();
    else focusEntry.current = row.id;
  }

  function save(id: string) {
    const created = panel === 'new';
    setPanel('library');
    setScope('all');
    setQuery('');
    setCategory('');
    setPage(1);
    setSelection(id);
    setRelatedSelection(id);
    setNotice(created ? 'Entry created.' : 'Entry updated.');
    focusEntry.current = id;
    refresh();
  }

  async function change(action: 'archive' | 'pin') {
    if (!entry) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await requestKnowledge(knowledgeUrl, jsonRequest('PATCH', {
        action, id: entry.id, revision: entry.revision, pinned: !entry.pinned,
      }));
      if (action === 'archive') {
        setArchivePrompt('');
        setRelatedSelection('');
        setNotice('Entry archived. You can find it under Archived.');
      } else {
        setNotice(entry.pinned ? 'Entry unpinned.' : 'Entry pinned.');
      }
      if (data?.entries.length === 1 && (action === 'archive' || scope === 'pinned')) setPage(1);
      refresh();
      search.current?.focus();
    } catch (cause) {
      setError((cause as Error).message);
      if (cause instanceof KnowledgeRequestError && cause.status === 409) {
        setArchivePrompt('');
        setRelatedSelection('');
        setPage(1);
        refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function copy(value: string) {
    setNotice('');
    setError('');
    try {
      await navigator.clipboard.writeText(value);
      setNotice('Copied to clipboard.');
    } catch {
      setError('Clipboard access is unavailable. You can select and copy the value manually.');
    }
  }

  function selectScope(next: Scope) {
    setScope(next);
    setCategory('');
    setSelection('');
    setRelatedSelection('');
    setPage(1);
    setArchivePrompt('');
  }

  function selectResult(id: string) {
    setSelection(id);
    setRelatedSelection('');
    setArchivePrompt('');
    if (window.matchMedia('(max-width: 920px)').matches) {
      if (entry?.id === id) detailTitle.current?.focus();
      else focusEntry.current = id;
    }
  }

  function movePage(next: number) {
    setPage(next);
    setSelection('');
    setRelatedSelection('');
    setArchivePrompt('');
    search.current?.focus();
  }

  const match = query.trim();
  const pattern = searchPattern(searchTerms(match));

  return <main className="app-shell kb-shell">
    <aside className="sidebar"><ProductBrand /><AppSidebarNav isAdmin={isAdmin} canViewFinancials={canViewFinancials} /><SidebarProfile /></aside>
    <section className="kb-main">
      <header className="kb-header">
        <div><span className="eyebrow">Help</span><h1>Knowledge base</h1></div>
        {canManage && panel === 'library' && <div className="kb-actions">
          <button ref={importButton} type="button" onClick={() => openPanel('import')}><FileSpreadsheet size={16} aria-hidden="true" />Import Excel</button>
          <button ref={newEntry} type="button" className="kb-primary" onClick={() => openPanel('new')}><Plus size={16} aria-hidden="true" />New Entry</button>
        </div>}
      </header>
      {notice && <p className="kb-notice" role="status">{notice}</p>}
      {error && <p className="kb-notice kb-error" role="alert">{error}</p>}
      {panel === 'new' && <EntryEditor onCancel={closePanel} onSave={save} />}
      {panel === 'edit' && editTarget && <EntryEditor entry={editTarget} onCancel={closePanel} onSave={save} />}
      {panel === 'import' && <ExcelImport onCancel={closePanel} onImported={count => {
        setScope('all');
        setCategory('');
        setQuery('');
        setSelection('');
        setRelatedSelection('');
        setPage(1);
        setPanel('library');
        setNotice(count === 1 ? '1 entry imported.' : `${count} entries imported.`);
        refresh();
        requestAnimationFrame(() => search.current?.focus());
      }} />}
      {panel === 'library' && <>
        <label htmlFor="kb-search">Search entries</label>
        <div className="kb-search"><Search size={18} aria-hidden="true" /><input ref={search} id="kb-search" type="search"
          value={query} maxLength={240} aria-keyshortcuts="/" placeholder="Search by keywords, error codes, or application names…"
          onChange={event => { setQuery(event.target.value); setPage(1); setRelatedSelection(''); setArchivePrompt(''); }} /><kbd aria-hidden="true">/</kbd></div>
        <div className="kb-filters" role="group" aria-label="Filter entries">
          <button type="button" aria-pressed={scope === 'all' && !category} onClick={() => selectScope('all')}>All{data && scope !== 'archived' ? ` ${data.total}` : ''}</button>
          {categories.map(name => <button type="button" key={name} aria-pressed={category === name} onClick={() => {
            setCategory(category === name ? '' : name);
            setScope('all');
            setSelection('');
            setRelatedSelection('');
            setPage(1);
            setArchivePrompt('');
          }}>{name}{data && scope !== 'archived' ? ` ${data.counts[name] ?? 0}` : ''}</button>)}
          <button type="button" aria-pressed={scope === 'pinned'} onClick={() => selectScope(scope === 'pinned' ? 'all' : 'pinned')}><Pin size={15} aria-hidden="true" />Pinned{data && scope !== 'archived' ? ` ${data.pinned}` : ''}</button>
          <button type="button" aria-pressed={scope === 'archived'} onClick={() => selectScope(scope === 'archived' ? 'all' : 'archived')}><Archive size={15} aria-hidden="true" />Archived</button>
        </div>
        {listError && <div className="kb-notice kb-error" role="alert">{listError} <button type="button" onClick={refresh}>Try again</button></div>}
        {!data && !listError && <p className="kb-empty" role="status">Loading entries…</p>}
        {data && !data.entries.length && !relatedSelection && <p className="kb-empty" role="status">{match || category ? 'No matching entries.'
          : scope === 'pinned' ? 'You have no pinned entries.'
          : scope === 'archived' ? 'No archived entries.'
          : canManage ? 'No entries yet. Add one or import your Excel workbook.' : 'No entries yet.'}</p>}
        {data && (data.entries.length > 0 || relatedSelection) && <div className="kb-results">
          <div className="kb-result-column"><ul aria-label="Search results" className="kb-result-list">
            {data.entries.map(row => <li key={row.id}><button type="button" aria-pressed={row.id === selectedId} onClick={() => selectResult(row.id)}><strong>{highlight(row.title, pattern)}</strong>
              <span className="kb-category">{row.category}</span>{row.pinned && <span className="kb-muted">Pinned</span>}
              {row.snippet && <span className="kb-snippet">{highlight(row.snippet, pattern)}</span>}
              {row.tags.length > 0 && <span className="kb-muted">{row.tags.map(tag => <Fragment key={tag}> #{highlight(tag, pattern)} </Fragment>)}</span>}
            </button></li>)}
          </ul>
          {data.pages > 1 && <div className="kb-actions kb-pagination" aria-label="Search result pages">
            <button type="button" disabled={data.page <= 1} onClick={() => movePage(data.page - 1)}>Previous</button>
            <span>Page {data.page} of {data.pages}</span>
            <button type="button" disabled={data.page >= data.pages} onClick={() => movePage(data.page + 1)}>Next</button>
          </div>}</div>
          <article className="kb-panel kb-entry" aria-label="Selected entry">
            {detailError && <p role="alert" className="kb-error">{detailError} <button type="button" onClick={refresh}>Try again</button></p>}
            {!entry && !detailError && <p role="status">Loading entry…</p>}
            {entry && <>
              <div className="kb-detail-header">
                <div><h2 ref={detailTitle} tabIndex={-1}>{highlight(entry.title, pattern)}</h2>
                  <span className="kb-category">{entry.category}</span>{entry.status === 'archived' && <span className="kb-category">Archived</span>}
                </div>
                {canManage && entry.status === 'active' && <div className="kb-actions">
                  <button type="button" disabled={busy} onClick={() => void change('pin')}><Pin size={15} aria-hidden="true" />{entry.pinned ? 'Unpin' : 'Pin'}</button>
                  <button type="button" disabled={busy} onClick={() => openPanel('edit')}>Edit</button>
                  <button type="button" disabled={busy} onClick={() => setArchivePrompt(entry.id)}>Archive</button>
                </div>}
              </div>
              {archivePrompt === entry.id && <div className="kb-notice">
                <p>Archive this entry? You can still find it and its history under Archived.</p>
                <div className="kb-actions"><button type="button" disabled={busy} onClick={() => setArchivePrompt('')}>Cancel</button>
                  <button type="button" className="kb-primary" disabled={busy} onClick={() => void change('archive')}>Confirm archive</button></div>
              </div>}
              {entry.details.length > 0 && <section><h3>Key details</h3><dl className="kb-key-values">
                {entry.details.map(({ label, value }, index) => <div key={index}><dt>{highlight(label, pattern)}</dt>
                  <dd><code>{highlight(value, pattern)}</code><button type="button" aria-label={`Copy ${label} (detail ${index + 1})`} onClick={() => void copy(value)}><Copy size={15} aria-hidden="true" />Copy</button></dd>
                </div>)}
              </dl></section>}
              {entry.body && <section><h3>{entry.category === 'Scripts & commands' ? 'Command or script' : 'Steps or notes'}</h3><div className={entry.category === 'Scripts & commands' ? 'kb-notes kb-command' : 'kb-notes'}>{highlight(entry.body, pattern)}</div></section>}
              {entry.tags.length > 0 && <div className="kb-tags">{entry.tags.map(tag => <span className="kb-category" key={tag}>#{highlight(tag, pattern)}</span>)}</div>}
              {entry.related.length > 0 && <section><h3>Related entries</h3><div className="kb-actions">
                {entry.related.map(row => <button key={row.id} type="button" onClick={() => openEntry(row)}>{row.title}{row.status === 'archived' ? ' (archived)' : ''}</button>)}
              </div></section>}
              <EntryHistory key={entry.id} entry={entry} />
            </>}
          </article>
        </div>}
      </>}
    </section>
    <AppMobileNav isAdmin={isAdmin} canViewFinancials={canViewFinancials} />
  </main>;
}
