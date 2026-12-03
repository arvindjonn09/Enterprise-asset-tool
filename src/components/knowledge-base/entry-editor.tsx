'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { categories } from '@/lib/knowledge-base/categories.mjs';
import { jsonRequest, knowledgeUrl, requestKnowledge, type Entry, type EntryDraft, type EntryList, type RelatedEntry } from '@/lib/knowledge-base/types';

const templates = [
  { title: 'License / access', labels: ['Application', 'Azure group', 'Object ID', 'License SKU', 'Approver'], body: 'Assignment steps or notes' },
  { title: 'Troubleshooting', labels: ['Symptom', 'Cause', 'Fix', 'Affected devices'], body: 'Troubleshooting steps or notes' },
  { title: 'How-to', labels: [], body: 'Numbered steps or notes' },
  { title: 'Vendor / contact', labels: ['Company', 'Contact', 'Phone', 'Account number', 'Contract end'], body: 'Notes' },
  { title: 'Script / command', labels: ['Where to run', 'Warnings'], body: 'Command or script' },
  { title: 'Blank', labels: [], body: 'Notes' },
];

type EditorDetail = EntryDraft['details'][number] & { id: number; suggested?: string };

export function EntryEditor({ entry, onCancel, onSave }: {
  entry?: Entry;
  onCancel: () => void;
  onSave: (id: string) => void;
}) {
  const [template, setTemplate] = useState(entry ? -1 : 0);
  const [category, setCategory] = useState(entry?.category ?? categories[0]);
  const [details, setDetails] = useState<EditorDetail[]>(() => entry
    ? entry.details.map((row, id) => ({ ...row, id }))
    : templates[0].labels.map((label, id) => ({ id, label, value: '', suggested: label })));
  const nextId = useRef(details.length);
  const [related, setRelated] = useState(entry?.related ?? []);
  const [query, setQuery] = useState('');
  const [lookup, setLookup] = useState<{ query: string; entries: RelatedEntry[]; error?: string }>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const title = useRef<HTMLInputElement>(null);
  const firstTemplate = useRef<HTMLButtonElement>(null);
  const addDetail = useRef<HTMLButtonElement>(null);
  const relatedSearch = useRef<HTMLInputElement>(null);

  useEffect(() => { (entry ? title.current : firstTemplate.current)?.focus(); }, [entry]);
  useEffect(() => {
    if (!query.trim()) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ q: query });
      requestKnowledge<EntryList>(`${knowledgeUrl}?${params}`, { signal: controller.signal })
        .then(data => { if (!controller.signal.aborted) setLookup({ query, entries: data.entries
          .filter(result => result.id !== entry?.id)
          .map(result => ({ id: result.id, title: result.title, status: 'active' })) }); })
        .catch((cause: Error) => { if (!controller.signal.aborted) setLookup({ query, entries: [], error: cause.message }); });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, entry?.id]);

  function selectTemplate(index: number) {
    setTemplate(index);
    setCategory(categories[index]);
    const kept = details.filter(row => !row.suggested || row.value.trim() || row.label !== row.suggested);
    const suggested = templates[index].labels
      .filter(label => !kept.some(row => row.label === label))
      .map(label => ({ id: nextId.current++, label, value: '', suggested: label }));
    setDetails([...kept, ...suggested].slice(0, 250));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const form = new FormData(event.currentTarget);
    const titleValue = String(form.get('title')).trim();
    if (!titleValue) { setError('Enter a title.'); title.current?.focus(); return; }
    const rows = details.map(row => ({ ...row, label: row.label.trim(), value: row.value.trim() }));
    if (rows.some(row => (row.value && !row.label) || (row.label && !row.value && row.label !== row.suggested))) {
      setError('Complete the label and value for each detail you enter, or remove that row.');
      return;
    }
    const draft: EntryDraft = {
      title: titleValue, category,
      details: rows.filter(row => row.label && row.value).map(({ label, value }) => ({ label, value })),
      body: String(form.get('body')),
      tags: String(form.get('tags')).split(',').map(tag => tag.trim()).filter(Boolean),
      related: related.map(row => row.id),
    };
    setSaving(true);
    try {
      const result = await requestKnowledge<{ id: string }>(knowledgeUrl, entry
        ? jsonRequest('PATCH', { ...draft, action: 'edit', id: entry.id, revision: entry.revision })
        : jsonRequest('POST', draft));
      onSave(result.id);
    } catch (cause) {
      setError((cause as Error).message);
      setSaving(false);
    }
  }

  const relatedOptions = lookup?.query === query ? lookup.entries
    .filter(row => !related.some(link => link.id === row.id)).slice(0, 10) : [];

  return <form className="kb-panel kb-editor" onSubmit={save}>
    <h2>{entry ? 'Edit entry' : 'New Entry'}</h2>
    <fieldset disabled={saving} className="kb-fields">
      {!entry && <fieldset>
        <legend>Choose a template</legend>
        <div className="kb-templates">{templates.map(({ title, labels, body }, index) =>
          <button key={title} ref={index === 0 ? firstTemplate : undefined} type="button" aria-pressed={template === index} onClick={() => selectTemplate(index)}>
            <strong>{title}</strong><small>{labels.length ? labels.join(', ') : body}</small>
          </button>)}</div>
      </fieldset>}
      <div className="kb-pair">
        <label>Title <span className="kb-muted">(required)</span><input ref={title} name="title" defaultValue={entry?.title} required maxLength={240} /></label>
        <label>Category<select value={category} onChange={event => setCategory(event.target.value)}>
          {categories.map(name => <option key={name}>{name}</option>)}
        </select></label>
      </div>
      <fieldset>
        <legend>Key details</legend><p className="kb-muted">Add searchable labels and values. Each saved value has a Copy button.</p>
        {details.map((row, index) => <div className="kb-detail-row" key={row.id}>
          <label>Label<input value={row.label} maxLength={100} onChange={event => setDetails(details.map(detail => detail.id === row.id ? { ...detail, label: event.target.value } : detail))} /></label>
          <label>Value<input value={row.value} maxLength={4000} onChange={event => setDetails(details.map(detail => detail.id === row.id ? { ...detail, value: event.target.value } : detail))} /></label>
          <button type="button" aria-label={`Remove detail ${index + 1}`} onClick={() => {
            setDetails(details.filter(detail => detail.id !== row.id));
            addDetail.current?.focus();
          }}>Remove</button>
        </div>)}
        <button ref={addDetail} type="button" disabled={details.length >= 250} onClick={() => {
          setDetails([...details, { id: nextId.current++, label: '', value: '' }]);
          requestAnimationFrame(() => addDetail.current?.previousElementSibling?.querySelector('input')?.focus());
        }}>+ Add detail</button>
      </fieldset>
      <label>{templates[template]?.body ?? 'Steps or notes'}<textarea name="body" rows={5} maxLength={30000} defaultValue={entry?.body} /></label>
      <div className="kb-pair">
        <label>Tags<input name="tags" placeholder="Separate tags with commas" defaultValue={entry?.tags.join(', ')} /></label>
        <div><label>Related entries<input ref={relatedSearch} type="search" value={query} maxLength={240} placeholder="Search existing entries" onChange={event => setQuery(event.target.value)} /></label>
          {query.trim() && <div className="kb-related">
            {relatedOptions.map(row => <button type="button" key={row.id} disabled={related.length >= 30} onClick={() => {
              setRelated([...related, row]);
              setQuery('');
              relatedSearch.current?.focus();
            }}>{row.title}</button>)}
            {relatedOptions.length === 0 && <p className="kb-muted" role="status">{lookup?.query === query ? lookup.error || 'No matching entries.' : 'Searching…'}</p>}
          </div>}
          {related.map(row => <button type="button" className="kb-related" key={row.id} aria-label={`Remove link to ${row.title}`} onClick={() => {
            setRelated(related.filter(link => link.id !== row.id));
            relatedSearch.current?.focus();
          }}>{row.title}{row.status === 'archived' ? ' (archived)' : ''} ×</button>)}
        </div>
      </div>
      {error && <p className="kb-error" role="alert">{error}</p>}
      <footer className="kb-actions">
        <span className="kb-muted">Every edit is kept in the entry’s history.</span>
        <button type="button" onClick={onCancel}>Cancel</button>
        <button className="kb-primary" type="submit">{saving ? 'Saving…' : 'Save entry'}</button>
      </footer>
    </fieldset>
  </form>;
}
