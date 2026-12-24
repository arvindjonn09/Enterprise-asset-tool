"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { AppSidebarNav } from "@/components/navigation/app-sidebar-nav";
import { AppMobileNav } from "@/components/navigation/app-mobile-nav";
import { SidebarProfile } from "@/components/profile/sidebar-profile";
import { ProductBrand } from "@/components/shared/product-brand";
import "./help-resources.css";

type Step = { title: string; description: string; fileId?: string };
type Item = { id: string; parentId: string | null; kind: "folder" | "file" | "guide" | "announcement" | "issue"; title: string; description: string; status: "draft" | "published" | "archived"; issueStatus: "open" | "resolved"; url: string; steps: Step[]; originalName: string; mime: string; size: number; createdAt: string; updatedAt: string };
type Feedback = { id: string; title: string; description: string; type: "problem" | "suggestion" | "general"; affectedPage: string; status: "new" | "in_progress" | "resolved"; response: string; createdAt: string; userName?: string };
type Data = { items: Item[]; feedback: Feedback[]; admin: boolean };
type Upload = { name: string; progress: number; state: "waiting" | "uploading" | "done" | "failed"; error?: string };
const tabs = ["Documentation", "Announcements", "Known issues", "Feedback"] as const;
const fileUrl = (id: string, download = false) => `/api/help-resources/files/${encodeURIComponent(id)}${download ? "?download=1" : ""}`;
const api = async (path: string, method: string, body: unknown) => {
  const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Unable to save. Please try again.");
  return data;
};

export function HelpResourcesPage({ isAdmin, canViewFinancials, financialOnly }: { isAdmin: boolean; canViewFinancials: boolean; financialOnly: boolean }) {
  const [data, setData] = useState<Data>({ items: [], feedback: [], admin: false });
  const [tab, setTab] = useState<(typeof tabs)[number]>("Documentation");
  const [folder, setFolder] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [archived, setArchived] = useState(false);
  const [editing, setEditing] = useState<Partial<Item> | null>(null);
  const [viewing, setViewing] = useState<Item | null>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const admin = data.admin;
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/help-resources", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to load help and resources.");
      setData(result); setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load help and resources."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { const timer = window.setTimeout(() => void load()); return () => window.clearTimeout(timer); }, [load]);
  const change = async (body: unknown) => {
    setBusy(true); setError(""); setNotice("");
    try { await api("/api/help-resources", "PATCH", body); await load(); setNotice("Changes saved."); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save."); }
    finally { setBusy(false); }
  };
  const uploadFiles = async (files: FileList | null) => {
    if (!files?.length || uploading) return;
    const selected = Array.from(files);
    if (selected.length > 50) { setError("Choose no more than 50 files per batch."); return; }
    setUploads(selected.map(file => ({ name: file.webkitRelativePath || file.name, progress: 0, state: "waiting" })));
    setUploading(true); setError(""); setNotice("");
    const batchId = crypto.randomUUID();
    let failures = 0;
    for (const [index, file] of selected.entries()) {
      const update = (patch: Partial<Upload>) => setUploads(rows => rows.map((row, position) => position === index ? { ...row, ...patch } : row));
      const video = /\.(mp4|webm)$/i.test(file.name);
      const certificate = /\.(crt|cer)$/i.test(file.name), limit = video ? 250 : certificate ? 1 : 25;
      if (file.size > limit * 1024 * 1024) { update({ state: "failed", error: `Exceeds the ${limit} MB limit.` }); failures++; continue; }
      update({ state: "uploading" });
      try {
        await new Promise<void>((resolve, reject) => {
          const params = new URLSearchParams({ name: file.name, batchId, batchCount: String(selected.length) });
          if (folder) params.set("parentId", folder);
          if (file.webkitRelativePath) params.set("relativePath", file.webkitRelativePath);
          const request = new XMLHttpRequest();
          request.open("POST", `/api/help-resources/upload?${params}`);
          request.timeout = 15 * 60 * 1000;
          request.upload.onprogress = event => { if (event.lengthComputable) update({ progress: Math.round(event.loaded / event.total * 100) }); };
          request.onload = () => {
            if (request.status >= 200 && request.status < 300) resolve();
            else { let message = "Upload failed."; try { message = JSON.parse(request.responseText).error || message; } catch {} reject(new Error(message)); }
          };
          request.onerror = () => reject(new Error("Connection lost. Please select this file again to retry."));
          request.ontimeout = () => reject(new Error("Upload timed out. Please select this file again to retry."));
          request.setRequestHeader("Content-Type", file.type || "application/octet-stream");
          request.send(file);
        });
        update({ state: "done", progress: 100 });
      } catch (cause) { failures++; update({ state: "failed", error: cause instanceof Error ? cause.message : "Upload failed." }); }
    }
    setUploading(false); await load(); setNotice(`${selected.length - failures} uploaded as drafts. ${failures ? `${failures} failed; select those files again to retry.` : "Publish them when ready."}`);
    if (fileInput.current) fileInput.current.value = "";
    if (folderInput.current) folderInput.current.value = "";
  };
  const breadcrumbs: Item[] = [];
  let ancestor = folder;
  const seen = new Set<string>();
  while (ancestor && !seen.has(ancestor)) { seen.add(ancestor); const item = data.items.find(row => row.id === ancestor); if (!item) break; breadcrumbs.unshift(item); ancestor = item.parentId; }
  const needle = query.trim().toLowerCase();
  const visible = data.items.filter(item => {
    if (!archived && item.status === "archived") return false;
    if (tab === "Documentation" && !["folder", "guide", "file"].includes(item.kind)) return false;
    if (tab === "Announcements" && item.kind !== "announcement") return false;
    if (tab === "Known issues" && item.kind !== "issue") return false;
    if (needle) return `${item.title} ${item.description} ${item.steps?.map(step => `${step.title} ${step.description}`).join(" ") || ""}`.toLowerCase().includes(needle);
    return tab !== "Documentation" || (item.parentId || null) === folder;
  }).sort((a, b) => Number(b.kind === "folder") - Number(a.kind === "folder") || a.title.localeCompare(b.title));
  const start = (kind: Item["kind"]) => { setEditing({ kind, parentId: tab === "Documentation" ? folder : null, title: "", description: "", status: "draft", steps: [] }); };

  return <main className="app-shell help-shell">
    <aside className="sidebar"><ProductBrand /><AppSidebarNav isAdmin={isAdmin} canViewFinancials={canViewFinancials} financialOnly={financialOnly} /><SidebarProfile /></aside>
    <section className="help-main">
      <header className="help-header"><div><span className="eyebrow">Help</span><h1>Help &amp; resources</h1><p>Step-by-step guides, application updates and a place to share feedback.</p></div><button onClick={() => void load()} disabled={loading || uploading}>Refresh</button></header>
      <section className="help-card web-app-install" id="install-web-app" aria-labelledby="web-app-install-heading">
        <h2 id="web-app-install-heading">Add to Home Screen</h2>
        <p><strong>iPhone or iPad.</strong> In Safari, tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>. Turn on <strong>Open as Web App</strong> if offered, then tap <strong>Add</strong>.</p>
        <p><strong>Android phone or tablet.</strong> In Chrome, open the menu and choose <strong>Add to home screen</strong> or <strong>Install and create shortcut</strong>, then tap <strong>Install</strong>.</p>
      </section>
      <nav className="help-tabs" aria-label="Help sections">{tabs.map(label => <button key={label} aria-current={tab === label ? "page" : undefined} onClick={() => { setTab(label); setQuery(""); setEditing(null); setViewing(null); }}>{label}</button>)}</nav>
      {error && <p className="help-notice help-error" role="alert">{error}</p>}
      {notice && <p className="help-notice" role="status">{notice}</p>}
      {tab !== "Feedback" && <div className="help-tools"><label className="help-search">Search {tab.toLowerCase()}<input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>{admin && <label className="help-check"><input type="checkbox" checked={archived} onChange={event => setArchived(event.target.checked)} />Include archived</label>}</div>}
      {tab === "Documentation" && <>
        <nav className="help-breadcrumb" aria-label="Documentation folders"><button onClick={() => { setFolder(null); setQuery(""); }}>Documentation</button>{breadcrumbs.map(item => <span key={item.id}> / <button onClick={() => { setFolder(item.id); setQuery(""); }}>{item.title}</button></span>)}</nav>
        {admin && <div className="help-actions"><button onClick={() => start("folder")}>New folder</button><button onClick={() => start("guide")}>New guide</button><button disabled={uploading} onClick={() => fileInput.current?.click()}>Upload files</button><button disabled={uploading} onClick={() => folderInput.current?.click()}>Upload folder</button>
          <input hidden ref={fileInput} type="file" multiple accept=".pdf,.docx,.xlsx,.pptx,.txt,.png,.jpg,.jpeg,.webp,.mp4,.webm,.crt,.cer" aria-label="Choose files" onChange={event => void uploadFiles(event.target.files)} />
          <input hidden ref={folderInput} type="file" multiple {...{ webkitdirectory: "" }} aria-label="Choose folder" onChange={event => void uploadFiles(event.target.files)} />
          <p className="help-muted">Up to 50 files per batch. Documents/images: 25 MB; certificates: 1 MB; videos: 250 MB per file. Folder selection preserves subfolders. Use Upload files if your browser does not support folder selection.</p>
        </div>}
        {!!uploads.length && <section className="help-card" aria-label="Upload progress" aria-live="polite"><h2>Uploads</h2>{uploads.map((upload, index) => <div className="help-upload" key={`${index}:${upload.name}`}><span>{upload.name}</span><progress max="100" value={upload.progress} aria-label={`${upload.name} upload progress`} /><span>{upload.state === "done" ? "Uploaded (draft)" : upload.state}</span>{upload.error && <span className="help-error">{upload.error}</span>}</div>)}</section>}
      </>}
      {admin && (tab === "Announcements" || tab === "Known issues") && <div className="help-actions"><button className="help-primary" onClick={() => start(tab === "Announcements" ? "announcement" : "issue")}>{tab === "Announcements" ? "New announcement" : "New known issue"}</button></div>}
      {editing && <ItemEditor key={editing.id || editing.kind} item={editing} items={data.items} onCancel={() => setEditing(null)} onSave={async body => { await api("/api/help-resources", editing.id ? "PATCH" : "POST", body); setEditing(null); await load(); setNotice("Saved. Draft content stays private until published."); }} />}
      {viewing && <section className="help-card help-detail"><div className="help-card-heading"><h2>{viewing.title}</h2><button onClick={() => setViewing(null)}>Close preview</button></div><p className="help-prewrap">{viewing.description}</p>{viewing.kind === "file" ? <FilePreview file={viewing} /> : <ol className="help-guide-steps">{viewing.steps?.map((step, index) => <li key={index}><h3>{step.title}</h3><p className="help-prewrap">{step.description}</p>{step.fileId && (() => { const file = data.items.find(row => row.id === step.fileId && row.kind === "file"); return file ? <FilePreview file={file} /> : <p className="help-muted">Attachment unavailable.</p>; })()}</li>)}</ol>}</section>}
      {loading && <p role="status">Loading help and resourcesâ€¦</p>}
      {!loading && tab !== "Feedback" && <div className="help-library">{visible.length === 0 && <div className="help-empty"><h2>{needle ? "No results" : "Nothing here yet"}</h2><p>{needle ? "Try a different search." : admin ? "Create content or upload documentation to get started." : "Published resources will appear here."}</p></div>}{visible.map(item => <article className="help-card" key={item.id}>
        <div className="help-card-heading"><h2>{item.kind === "folder" || item.kind === "file" || item.kind === "guide" ? <button className="help-title" onClick={() => item.kind === "folder" ? (setFolder(item.id), setQuery("")) : setViewing(item)}>{item.kind === "folder" ? "Folder: " : ""}{item.title}</button> : item.title}</h2><span className="help-badge">{item.kind === "issue" ? `${item.issueStatus} · ` : ""}{item.status}</span></div>
        <p className="help-prewrap">{item.description}</p>{item.url && <a href={item.url} target="_blank" rel="noopener noreferrer">Open related link â†—</a>}
        <p className="help-muted">{item.kind === "file" && `${(item.size / 1024 / 1024).toFixed(1)} MB · `}Updated {new Date(item.updatedAt).toLocaleString()}</p>
        <div className="help-actions">{item.kind === "file" && <a href={fileUrl(item.id, true)}>Download</a>}{admin && <><button disabled={busy} onClick={() => setEditing(item)}>Edit / move</button>{item.status !== "published" && item.status !== "archived" && <button disabled={busy} onClick={() => void change({ id: item.id, status: "published", publishChildren: item.kind === "folder" })}>{item.kind === "folder" ? "Publish folder and contents" : "Publish"}</button>}{item.status === "published" && <button disabled={busy} onClick={() => void change({ id: item.id, status: "draft" })}>Unpublish</button>}{item.status !== "archived" && <button disabled={busy} onClick={() => void change({ id: item.id, status: "archived" })}>Archive</button>}{item.status === "archived" && <button disabled={busy} onClick={() => void change({ id: item.id, status: "draft" })}>Restore draft</button>}{item.kind === "issue" && <button disabled={busy} onClick={() => void change({ id: item.id, issueStatus: item.issueStatus === "open" ? "resolved" : "open" })}>{item.issueStatus === "open" ? "Mark resolved" : "Reopen"}</button>}</>}</div>
      </article>)}</div>}
      {tab === "Feedback" && <FeedbackPanel feedback={data.feedback} admin={admin} loading={loading} onSaved={load} />}
    </section><AppMobileNav isAdmin={isAdmin} canViewFinancials={canViewFinancials} financialOnly={financialOnly} />
  </main>;
}

function FilePreview({ file }: { file: Item }) {
  const source = fileUrl(file.id);
  return <div className="help-preview">
    {/* Authenticated upload previews cannot use the public Next image optimiser. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {file.mime?.startsWith("image/") ? <img src={source} alt={file.title} /> : file.mime?.startsWith("video/") ? <video src={source} controls preload="metadata">Your browser cannot play this video. Use the download link.</video> : file.mime === "application/pdf" ? <iframe title={`PDF preview: ${file.title}`} src={`/help-resources/pdf/${encodeURIComponent(file.id)}`} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer" /> : <p>Preview is unavailable for this document type.</p>}
    <a href={fileUrl(file.id, true)}>Download {file.originalName || file.title}</a>
  </div>;
}

function ItemEditor({ item, items, onSave, onCancel }: { item: Partial<Item>; items: Item[]; onSave: (body: unknown) => Promise<void>; onCancel: () => void }) {
  const [title, setTitle] = useState(item.title || "");
  const [description, setDescription] = useState(item.description || "");
  const [parentId, setParentId] = useState(item.parentId || "");
  const [url, setUrl] = useState(item.url || "");
  const [steps, setSteps] = useState<Step[]>(item.steps || []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => { titleRef.current?.focus(); }, []);
  const descendants = new Set<string>(item.id ? [item.id] : []);
  let grew = true;
  while (grew) { grew = false; for (const row of items) if (row.parentId && descendants.has(row.parentId) && !descendants.has(row.id)) { descendants.add(row.id); grew = true; } }
  const updateStep = (index: number, patch: Partial<Step>) => setSteps(rows => rows.map((row, position) => index === position ? { ...row, ...patch } : row));
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError("");
    try { await onSave({ ...(item.id ? { id: item.id } : { kind: item.kind }), title, description, parentId: parentId || null, url, ...(item.kind === "guide" ? { steps } : {}) }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save."); }
    finally { setBusy(false); }
  };
  const pathLabel = (folder: Item) => { const parts = [folder.title]; let parent = folder.parentId; const visited = new Set([folder.id]); while (parent && !visited.has(parent)) { visited.add(parent); const row = items.find(entry => entry.id === parent); if (!row) break; parts.unshift(row.title); parent = row.parentId; } return parts.join(" / "); };
  return <form className="help-card help-editor" onSubmit={save} aria-label={item.id ? "Edit resource" : `New ${item.kind}`}>
    <h2>{item.id ? "Edit" : "New"} {item.kind}</h2>{error && <p role="alert" className="help-error">{error}</p>}
    <label>Title<input ref={titleRef} required maxLength={180} value={title} onChange={event => setTitle(event.target.value)} /></label>
    {item.kind !== "folder" && <label>{item.kind === "guide" ? "Introduction" : "Description"}<textarea maxLength={10000} rows={4} value={description} onChange={event => setDescription(event.target.value)} /></label>}
    {["folder", "guide", "file"].includes(item.kind || "") && <label>Folder<select value={parentId} onChange={event => setParentId(event.target.value)}><option value="">Documentation (root)</option>{items.filter(row => row.kind === "folder" && row.status !== "archived" && !descendants.has(row.id)).map(row => <option value={row.id} key={row.id}>{pathLabel(row)}</option>)}</select></label>}
    {(item.kind === "announcement" || item.kind === "issue") && <label>Related link (optional)<input type="url" value={url} onChange={event => setUrl(event.target.value)} maxLength={2000} /></label>}
    {item.kind === "guide" && <fieldset><legend>Numbered steps</legend>{steps.map((step, index) => <fieldset key={index} className="help-step"><legend>Step {index + 1}</legend><label>Step title<input required maxLength={180} value={step.title} onChange={event => updateStep(index, { title: event.target.value })} /></label><label>Instructions<textarea required rows={3} maxLength={10000} value={step.description} onChange={event => updateStep(index, { description: event.target.value })} /></label><label>Attachment (optional)<select value={step.fileId || ""} onChange={event => updateStep(index, { fileId: event.target.value || undefined })}><option value="">None</option>{items.filter(row => row.kind === "file" && row.status !== "archived").map(row => <option key={row.id} value={row.id}>{row.title} ({row.status})</option>)}</select></label><div className="help-actions"><button type="button" disabled={index === 0} onClick={() => setSteps(rows => { const next = [...rows]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next; })}>Move up</button><button type="button" disabled={index === steps.length - 1} onClick={() => setSteps(rows => { const next = [...rows]; [next[index + 1], next[index]] = [next[index], next[index + 1]]; return next; })}>Move down</button><button type="button" onClick={() => setSteps(rows => rows.filter((_, position) => position !== index))}>Remove step</button></div></fieldset>)}<button type="button" disabled={steps.length >= 100} onClick={() => setSteps(rows => [...rows, { title: "", description: "" }])}>Add step</button><p className="help-muted">Publish attached files and their containing folders before publishing this guide.</p></fieldset>}
    <div className="help-actions"><button className="help-primary" disabled={busy}>{busy ? "Savingâ€¦" : "Save"}</button><button type="button" disabled={busy} onClick={onCancel}>Cancel</button></div>
  </form>;
}

function FeedbackPanel({ feedback, admin, loading, onSaved }: { feedback: Feedback[]; admin: boolean; loading: boolean; onSaved: () => Promise<void> }) {
  const [type, setType] = useState("problem"); const [title, setTitle] = useState(""); const [description, setDescription] = useState(""); const [page, setPage] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const submit = async (event: FormEvent) => { event.preventDefault(); setBusy(true); setError(""); setNotice(""); try { await api("/api/help-resources/feedback", "POST", { type, title, description, affectedPage: page }); setTitle(""); setDescription(""); setPage(""); setNotice("Feedback submitted."); await onSaved(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to submit feedback."); } finally { setBusy(false); } };
  return <div className="help-feedback"><form className="help-card help-editor" onSubmit={submit}><h2>Share feedback</h2><p className="help-muted">Visible to you and your organisation administrators. Do not include passwords or sensitive information.</p>{error && <p className="help-error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}<label>Type<select value={type} onChange={event => setType(event.target.value)}><option value="problem">Problem</option><option value="suggestion">Suggestion</option><option value="general">General feedback</option></select></label><label>Title<input required maxLength={180} value={title} onChange={event => setTitle(event.target.value)} /></label><label>Description<textarea required maxLength={10000} rows={5} value={description} onChange={event => setDescription(event.target.value)} /></label><label>Affected page (optional)<input maxLength={1000} value={page} onChange={event => setPage(event.target.value)} /></label><button className="help-primary" disabled={busy}>{busy ? "Submittingâ€¦" : "Submit feedback"}</button></form><section><h2>{admin ? "Organisation feedback" : "Your feedback"}</h2>{!loading && !feedback.length && <p>No feedback submitted yet.</p>}{feedback.map(row => <FeedbackCard key={row.id} feedback={row} admin={admin} onSaved={onSaved} />)}</section></div>;
}

function FeedbackCard({ feedback, admin, onSaved }: { feedback: Feedback; admin: boolean; onSaved: () => Promise<void> }) {
  const [response, setResponse] = useState(feedback.response || ""); const [status, setStatus] = useState(feedback.status); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  return <article className="help-card"><div className="help-card-heading"><h3>{feedback.title}</h3><span className="help-badge">{feedback.status.replaceAll("_", " ")}</span></div><p className="help-muted">{feedback.type} · {feedback.userName && `${feedback.userName} · `}{new Date(feedback.createdAt).toLocaleString()}</p><p className="help-prewrap">{feedback.description}</p>{feedback.affectedPage && <p>Affected page: {feedback.affectedPage}</p>}{!admin && feedback.response && <><h4>Administrator response</h4><p className="help-prewrap">{feedback.response}</p></>}{admin && <form className="help-editor" onSubmit={async event => { event.preventDefault(); setBusy(true); setError(""); setNotice(""); try { await api("/api/help-resources/feedback", "PATCH", { id: feedback.id, status, response }); await onSaved(); setNotice("Response saved."); } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save response."); } finally { setBusy(false); } }}><label>Status<select value={status} onChange={event => setStatus(event.target.value as Feedback["status"])}><option value="new">New</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option></select></label><label>Response visible to the user<textarea maxLength={10000} rows={3} value={response} onChange={event => setResponse(event.target.value)} /></label>{error && <p className="help-error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}<button disabled={busy}>{busy ? "Savingâ€¦" : "Save response"}</button></form>}</article>;
}

