"use client";

import "./operations-page.css";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { clearInvalidOnInput, validateWholeForm } from "@/components/shared/form-validation";
import { repairCurrencies } from "@/lib/assets/asset-specs";
import Link from "next/link";
import { ArrowLeft, ChevronRight, Bell, ClipboardCheck, Download, Handshake, MapPin, Plus, RefreshCw, Search, Wrench } from "lucide-react";
import { OutlookEmailDialog } from "../shared/outlook-email-dialog";
import type { HandoverEmailDraft } from "@/lib/operations/handovers";
import { AppMobileNav } from "@/components/navigation/app-mobile-nav";
import { AppSidebarNav } from "@/components/navigation/app-sidebar-nav";
import { SidebarProfile } from "@/components/profile/sidebar-profile";
import { ProductBrand } from "@/components/shared/product-brand";
import { WorkspaceTopbar } from "@/components/navigation/workspace-topbar";
import { StocktakePhotoBatch } from "@/components/operations/stocktake-photo-batch";
import { HandoverList, NewHandoverForm, type HandoverWorkspaceData } from "@/components/operations/handover-workspace";
import { markQueuedStocktakeError, queueStocktakeItem, queuedStocktakeItems, removeQueuedStocktakeItem, sendQueuedStocktakeItem } from "@/lib/operations/stocktake-offline";

type Observation = {
  id: string; clientId: string; stocktakeId: string; sequenceNumber: number; source: "photo" | "barcode" | "count";
  photoId: string; scannedCode: string; assetId: string; deviceType: string; brand: string; model: string;
  serialNumber: string; quantity: number; classification: "registered" | "needs_add" | "unexpected" | "unclear" | "duplicate";
  intendedAction: string; notes: string; reviewedAt: string; capturedAt: string; version: number; assetTag: string;
  assetStatus: string; assetLocation: string; confidence: number; photoError: string; rawText: string; processedAt: string;
};

export type OperationKind = "stocktakes" | "repairs" | "handovers" | "notifications";
type Data = {
  assets: Array<{ id: string; assetTag: string; assetType: string; brand: string; model: string; barcode: string; serialNumber: string; status: string; location: string }>;
  stocktakes: Array<{ id: string; name: string; location: string; status: string; startedAt: string; completedAt: string; version: number; total: number; found: number; missing: number; observed: number; needsAdd: number; unclear: number; photoBusy: number }>;
  stocktakeItems: Array<{ id: string; stocktakeId: string; assetTag: string; result: string; notes: string; scannedAt: string }>;
  observations: Observation[];
  stocktakeHistory: Array<{ assetId: string; stocktakeId: string; name: string; location: string; completedAt: string; classification: string }>;
  deviceHistory: Array<{ assetId: string; kind: string; summary: string; occurredAt: string }>;
  referenceData: { locations: string[]; brands: string[]; models: string[]; assetTypes: string[] };
  repairs: Array<{ id: string; assetId: string; assetTag: string; title: string; issueDescription: string; vendor: string; costMinor: number; currency: string; status: string; openedAt: string; resolvedAt: string; version: number }>;
  repairEvents: Array<{ id: string; repairId: string; previousStatus: string; nextStatus: string; notes: string; createdAt: string; actorName: string }>;
  handovers: Array<{ id: string; assetTag: string; employeeName: string; employeeEmail: string; status: string; expiresAt: string; typedName: string; disputeReason: string; respondedAt: string; witnessNotes: string; version: number }>;
  notifications: Array<{ id: string; kind: string; title: string; body: string; detailsJson?: string; href: string; readAt: string; createdAt: string }>;
  handoverWorkspace?: HandoverWorkspaceData;
};

const empty: Data = { assets: [], stocktakes: [], stocktakeItems: [], observations: [], stocktakeHistory: [], deviceHistory: [], referenceData: { locations: [], brands: [], models: [], assetTypes: [] }, repairs: [], repairEvents: [], handovers: [], notifications: [] };
const titles = {
  stocktakes: ["Stocktakes", "Verify inventory by scanning a barcode, serial number, or asset tag."],
  repairs: ["Repairs", "Track each issue from intake through diagnosis and resolution."],
  handovers: ["Handovers", "Issue devices, track confirmation of receipt, and manage temporary devices."],
  notifications: ["Notifications", "Operational alerts for warranty, repair, stocktake, and handover risks."],
} as const;

export function OperationsPage({ kind, stocktakeId, workspaceName, queueScope, isAdmin, canViewFinancials, canManage }: { kind: OperationKind; stocktakeId?: string; workspaceName: string; queueScope: string; isAdmin: boolean; canViewFinancials: boolean; canManage: boolean }) {
  const [data, setData] = useState<Data>(empty);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [emailDrafts, setEmailDrafts] = useState<HandoverEmailDraft[] | null>(null);
  const [unregisteredAsset, setUnregisteredAsset] = useState<{
    code: string;
    location: string;
  } | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [queued, setQueued] = useState<Record<string, number>>({});
  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/operations?offlineScope=${encodeURIComponent(queueScope)}${kind === "handovers" ? "&view=handovers" : ""}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to load workflows.");
      setData(result);
      setMessage("");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to load workflows."); }
    finally { setLoading(false); }
  }, [queueScope, kind]);
  useEffect(() => {
    const timer = window.setTimeout(() => void load());
    return () => window.clearTimeout(timer);
  }, [load]);

  const refreshQueue = useCallback(async () => {
    const rows = await queuedStocktakeItems(queueScope);
    setQueued(rows.reduce<Record<string, number>>((counts, row) => ({ ...counts, [row.stocktakeId]: (counts[row.stocktakeId] || 0) + 1 }), {}));
  }, [queueScope]);
  useEffect(() => {
    const timer = window.setTimeout(() => void refreshQueue());
    const changed = () => void refreshQueue();
    window.addEventListener("stocktake-queue-changed", changed);
    window.addEventListener("online", changed);
    return () => { window.clearTimeout(timer); window.removeEventListener("stocktake-queue-changed", changed); window.removeEventListener("online", changed); };
  }, [refreshQueue]);

  const syncQueue = useCallback(async (stocktakeId?: string) => {
    if (!navigator.onLine) return setMessage("Offline: captures are saved on this tablet and will sync when reconnected.");
    const rows = await queuedStocktakeItems(queueScope, stocktakeId);
    const batchIds = new Map<string, string>();
    for (const row of rows) {
      try {
        const queuedRow = row.kind === "photo" && !row.payload.batchId && batchIds.has(row.stocktakeId)
          ? { ...row, payload: { ...row.payload, batchId: batchIds.get(row.stocktakeId) || "" } } : row;
        const result = await sendQueuedStocktakeItem(queuedRow);
        if (row.kind === "photo" && result?.batchId) batchIds.set(row.stocktakeId, String(result.batchId));
        await removeQueuedStocktakeItem(row.id, row.stocktakeId);
      }
      catch (error) { await markQueuedStocktakeError(row, error instanceof Error ? error.message : "Unable to sync."); setMessage(error instanceof Error ? error.message : "Unable to sync queued captures."); break; }
    }
    await refreshQueue();
    await load();
  }, [load, queueScope, refreshQueue]);
  useEffect(() => {
    const online = () => void syncQueue();
    const timer = window.setTimeout(() => { if (navigator.onLine) void syncQueue(); });
    window.addEventListener("online", online);
    return () => { window.clearTimeout(timer); window.removeEventListener("online", online); };
  }, [syncQueue]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!Object.values(queued).some(Boolean)) return;
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [queued]);

  async function command(action: string, body: Record<string, unknown>) {
    setMessage("Saving…");
    setUnregisteredAsset(null);
    const response = await fetch("/api/operations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...body }) }).catch(() => null);
    if (!response) {
      setMessage("Could not confirm the save. Refresh the records before retrying.");
      return false;
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (action === "scanStocktake" && result.error === "No asset matches that tag, barcode, or serial number.") {
        setMessage("This device is not added in Assets.");
        setUnregisteredAsset({ code: String(body.code || ""), location: String(body.location || "") });
      } else setMessage(result.error || "Unable to save.");
      if (response.status === 409) void load();
      return false;
    }
    if (action === "reviewHandoverStaffEmail") {
      setMessage("");
      setEmailDrafts(result.result.emailDrafts);
      return true;
    }
    setMessage(result.result?.linkEmailed === false ? "Saved. Use Prepare new confirmation email or record receipt in person." : "Saved successfully.");
    setOpen(false);
    await load();
    if (Array.isArray(result.result?.emailDrafts)) setEmailDrafts(result.result.emailDrafts);
    return true;
  }

  const directSendIndex = emailDrafts?.findIndex(draft => draft.directSend) ?? -1;
  const directDraft = emailDrafts?.[directSendIndex];
  const directSend = directDraft?.directSend;
  async function sendHandoverEmail() {
    const response = await fetch("/api/operations", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "sendPreparedHandoverLink", ...directSend, expectedRecipient: directDraft?.to }),
    }).catch(() => null);
    const payload = await response?.json().catch(() => null);
    void load();
    if (!response?.ok || typeof payload?.result?.linkEmailed !== "boolean")
      throw new Error(payload?.error || "Could not confirm sending. Check the handover history.");
    return payload.result.linkEmailed;
  }

  const needle = query.toLowerCase();
  const matches = (value: unknown) => JSON.stringify(value).toLowerCase().includes(needle);
  const selectedStocktake = stocktakeId ? data.stocktakes.find((row) => row.id === stocktakeId) : undefined;
  const stocktakeDetail = kind === "stocktakes" && !!stocktakeId;
  return <main className="app-shell operations-shell">
    <aside className="sidebar">
      <ProductBrand />
      <AppSidebarNav isAdmin={isAdmin} canViewFinancials={canViewFinancials} />
      <SidebarProfile />
    </aside>
    <section className="operations-main">
      <WorkspaceTopbar workspaceName={workspaceName} actions={<button type="button" onClick={() => void load()}><RefreshCw size={16} aria-hidden="true" />Refresh</button>} />
      <header className="operations-header">
        <div><span className="eyebrow">{stocktakeDetail ? "Stocktake workspace" : "Operations"}</span><h1>{selectedStocktake?.location || titles[kind][0]}</h1><p>{selectedStocktake ? selectedStocktake.name : titles[kind][1]}</p></div>
      </header>
      {stocktakeDetail ? <div className="operations-tools"><Link className="back-link" href="/stocktakes"><ArrowLeft size={17} />All locations</Link></div> : <div className="operations-tools">
        <label className="operations-search"><Search size={17} /><input aria-label={`Search ${kind}`} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={`Search ${kind}…`} /></label>
        {canManage && (kind === "stocktakes" || kind === "repairs" || kind === "handovers") && <button className="primary" onClick={() => setOpen(!open)}><Plus size={17} />{kind === "stocktakes" ? "New stocktake" : kind === "repairs" ? "Open repair" : "New handover"}</button>}
      </div>}
      {message && <div className="operations-notice" role="status">{message}{unregisteredAsset && <> <a href={`/assets?${new URLSearchParams({ view: "assets", dialog: "asset", barcode: unregisteredAsset.code, location: unregisteredAsset.location })}`} target="_blank" rel="noopener noreferrer">Add this device&apos;s details</a>.</>}</div>}
      {open && kind === "stocktakes" && <StocktakeForm locations={data.referenceData.locations} onSave={(body) => command("createStocktake", body)} />}
      {open && kind === "repairs" && <RepairForm assets={data.assets} onSave={(body) => command("openRepair", body)} />}
      {open && kind === "handovers" && <NewHandoverForm workspace={data.handoverWorkspace} assets={data.assets} locations={data.referenceData.locations} onSave={(body) => command("createHandover", body)} />}
      {loading ? <Empty icon={RefreshCw} title="Loading…" body="Fetching the latest operational records." />
        : kind === "stocktakes" && !stocktakeId ? <StocktakeLocations rows={data.stocktakes.filter(matches)} />
        : kind === "stocktakes" ? <Stocktakes rows={data.stocktakes.filter((row) => row.id === stocktakeId)} items={data.stocktakeItems} observations={data.observations} stocktakeHistory={data.stocktakeHistory} deviceHistory={data.deviceHistory} referenceData={data.referenceData} queueScope={queueScope} queued={queued} canManage={canManage} command={command} onChanged={load} onQueue={() => void refreshQueue()} onSync={(id) => void syncQueue(id)} />
        : kind === "repairs" ? <Repairs rows={data.repairs.filter(matches)} events={data.repairEvents} canManage={canManage} command={command} />
        : kind === "handovers" ? <>
          <HandoverList workspace={data.handoverWorkspace} query={query} locations={data.referenceData.locations} canManage={canManage} command={command} />
          {data.handovers.some(matches) && <><h2 className="operations-section-title">Earlier per-device acknowledgements</h2><Handovers rows={data.handovers.filter(matches)} canManage={canManage} command={command} /></>}
        </>
        : <Notifications rows={data.notifications.filter(matches)} command={command} />}
    </section>
    {emailDrafts && <OutlookEmailDialog drafts={emailDrafts} close={() => setEmailDrafts(null)} directSend={directSend ? { index: directSendIndex, send: sendHandoverEmail } : undefined} />}
    <AppMobileNav isAdmin={isAdmin} canViewFinancials={canViewFinancials} />
  </main>;
}

function StocktakeLocations({ rows }: { rows: Data["stocktakes"] }) {
  if (!rows.length) return <Empty icon={MapPin} title="No stocktake locations" body="Create a stocktake to add a location workspace." />;
  return <div className="stocktake-location-list">{rows.map((row) => <Link key={row.id} href={`/stocktakes/${encodeURIComponent(row.id)}`}>
    <MapPin size={20} />
    <span><strong>{row.name || row.location}</strong><small>{row.location}</small></span>
    <Status value={row.status} />
    <ChevronRight size={18} aria-hidden="true" />
  </Link>)}</div>;
}

function StocktakeForm({ locations, onSave }: { locations: string[]; onSave: (body: Record<string, unknown>) => Promise<boolean> }) {
  const [problem, setProblem] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const incomplete = validateWholeForm(event.currentTarget);
    setProblem(incomplete);
    if (incomplete) return;
    const form = new FormData(event.currentTarget);
    void onSave({ name: form.get("name"), location: form.get("location") });
  }
  return <form className="operations-form stocktake-form" noValidate onSubmit={submit} onInput={clearInvalidOnInput} onChange={clearInvalidOnInput}>
    <label><span>Stocktake name</span><input name="name" required maxLength={120} placeholder="Canberra office — Q3" /></label>
    <label><span>Location</span><select name="location" required defaultValue=""><option value="">Select an administrator location</option>{locations.map((location) => <option key={location}>{location}</option>)}</select></label>
    {problem && <p className="public-error wide" role="alert">{problem}</p>}
    <button className="primary" disabled={!locations.length}>Create stocktake</button>
    {!locations.length && <small className="form-help">Add a location in Administration before creating a stocktake.</small>}
  </form>;
}

function RepairForm({ assets, onSave }: { assets: Data["assets"]; onSave: (body: Record<string, unknown>) => Promise<boolean> }) {
  const [assetQuery, setAssetQuery] = useState("");
  const [selectedAssetId, setSelectedAssetId] = useState("");
  const [problem, setProblem] = useState("");
  const matchingAssets = assets.filter((asset) => asset.status !== "Assigned" && `${asset.assetTag} ${asset.assetType} ${asset.brand} ${asset.model} ${asset.barcode} ${asset.serialNumber} ${asset.location}`.toLowerCase().includes(assetQuery.trim().toLowerCase()));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const incomplete = validateWholeForm(event.currentTarget);
    setProblem(incomplete);
    if (incomplete) return;
    const form = new FormData(event.currentTarget);
    void onSave({ assetId: form.get("assetId"), title: form.get("title"), issueDescription: form.get("issueDescription") });
  }
  return <form className="operations-form repair-form" noValidate onSubmit={submit} onInput={clearInvalidOnInput} onChange={clearInvalidOnInput}>
    <label><span>Find an instock asset</span><input type="search" aria-label="Search repair assets" value={assetQuery} onChange={(event) => { setAssetQuery(event.target.value); setSelectedAssetId(""); }} placeholder="Search tag, type, brand, model or serial" /><select name="assetId" aria-label="Instock asset" required value={matchingAssets.some((asset) => asset.id === selectedAssetId) ? selectedAssetId : ""} onChange={(event) => setSelectedAssetId(event.target.value)}><option value="">{matchingAssets.length ? "Choose an asset" : "No assets match your search"}</option>{matchingAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.assetTag} · {asset.status === "Available" ? "Instock" : asset.status}</option>)}</select></label>
    <label><span>Issue title</span><input name="title" required maxLength={120} /></label>
    <label className="wide"><span>Description</span><textarea name="issueDescription" required maxLength={2000} /></label>
    {problem && <p className="public-error wide" role="alert">{problem}</p>}
    <button className="primary">Open repair</button>
  </form>;
}

function Stocktakes({ rows, items, observations, stocktakeHistory, deviceHistory, referenceData, queueScope, queued, canManage, command, onChanged, onQueue, onSync }: {
  rows: Data["stocktakes"]; items: Data["stocktakeItems"]; observations: Observation[]; stocktakeHistory: Data["stocktakeHistory"];
  deviceHistory: Data["deviceHistory"]; referenceData: Data["referenceData"]; queueScope: string; queued: Record<string, number>;
  canManage: boolean; command: (action: string, body: Record<string, unknown>) => Promise<boolean>; onChanged: () => Promise<void>;
  onQueue: () => void; onSync: (stocktakeId: string) => void;
}) {
  if (!rows.length) return <Empty icon={ClipboardCheck} title="No stocktakes yet" body="Create a stocktake for a location to establish what is present and what is missing." />;
  return <div className="operations-grid">{rows.map((row) => {
    const campaignItems = items.filter((item) => item.stocktakeId === row.id);
    const campaignObservations = observations.filter((item) => item.stocktakeId === row.id);
    const reviewObservations = row.status === "completed" ? campaignObservations : campaignObservations.filter((item) => item.source !== "photo");
    const pendingReview = campaignObservations.filter((item) => !item.reviewedAt).length;
    const queuedCount = queued[row.id] || 0;
    const totals = aggregate(campaignObservations, (item) => item.deviceType || "Unconfirmed");
    const actions = aggregate(campaignObservations, (item) => item.intendedAction ? item.intendedAction.replaceAll("_", " ") : "Unconfirmed");
    const missing = campaignItems.filter((item) => item.result === "missing");
    const blocked = !!row.photoBusy || !!queuedCount || !!pendingReview;
    return <article className="operation-card" key={row.id}>
      <datalist id={`${row.id}-brands`}>{referenceData.brands.map((value) => <option key={value} value={value} />)}</datalist><datalist id={`${row.id}-models`}>{referenceData.models.map((value) => <option key={value} value={value} />)}</datalist>
      <div className="card-heading"><div><h2>{row.name}</h2><p>{row.location}</p></div><Status value={row.status} /></div>
      <div className="stat-strip"><span><strong>{campaignObservations.reduce((sum, item) => sum + item.quantity, 0)}</strong>Counted</span><span><strong>{row.needsAdd || 0}</strong>Need adding</span><span><strong>{row.status === "completed" ? missing.length : row.unclear || 0}</strong>{row.status === "completed" ? "Missing" : "Unclear"}</span></div>
      {row.status === "in_progress" && canManage && <CaptureForms row={row} queueScope={queueScope} referenceData={referenceData} command={command} onChanged={onChanged} onQueue={onQueue} />}
      {row.status === "in_progress" && canManage && <StocktakePhotoBatch stocktakeId={row.id} location={row.location} queueScope={queueScope} onQueue={onQueue} onChanged={() => void onChanged()} />}
      {!!queuedCount && <div className="queue-notice"><strong>{queuedCount} capture{queuedCount === 1 ? "" : "s"} waiting to sync</strong><span>Saved safely on this tablet.</span><button type="button" onClick={() => onSync(row.id)}>Retry sync</button></div>}
      {!!reviewObservations.length && <details open={row.status === "in_progress"}><summary>{row.status === "completed" ? "Completed report" : "Review captures"} ({reviewObservations.length})</summary><div className="observation-list">{reviewObservations.map((observation) => <ObservationRow key={observation.id} observation={observation} active={row.status === "in_progress" && canManage} referenceData={referenceData} stocktakeHistory={stocktakeHistory} deviceHistory={deviceHistory} command={command} />)}</div></details>}
      {row.status === "completed" && <section className="stocktake-report"><h3>Inventory report</h3><ReportTotals title="Totals by device type" values={totals} /><ReportTotals title="Intended actions" values={actions} /><ReportGroup title="Registered / instock" rows={campaignObservations.filter((item) => item.classification === "registered")} /><ReportGroup title="Devices needing addition" rows={campaignObservations.filter((item) => item.classification === "needs_add")} /><ReportGroup title="Unexpected location" rows={campaignObservations.filter((item) => item.classification === "unexpected")} /><ReportGroup title="Unclear photos" rows={campaignObservations.filter((item) => item.classification === "unclear")} /><ReportGroup title="Duplicates" rows={campaignObservations.filter((item) => item.classification === "duplicate")} />{!!missing.length && <div><h4>Missing registered assets</h4><ul className="report-lines">{missing.map((item) => <li key={item.id}>{item.assetTag}</li>)}</ul></div>}</section>}
      {!!campaignItems.length && <details><summary>Campaign assets ({campaignItems.length})</summary><ul className="compact-list">{campaignItems.map((item) => <li key={item.id}><span><strong>{item.assetTag}</strong><small>{item.notes || item.scannedAt || "Not scanned"}</small></span><Status value={item.result} /></li>)}</ul></details>}
      {canManage && <div className="card-actions">{row.status === "draft" && <button onClick={() => void command("startStocktake", { id: row.id, expectedVersion: row.version })}>Start</button>}{row.status === "in_progress" && <button className="primary" disabled={blocked} onClick={() => void command("completeStocktake", { id: row.id, expectedVersion: row.version })}>{row.photoBusy ? "Finish photo processing first" : queuedCount ? `Sync ${queuedCount} capture${queuedCount === 1 ? "" : "s"} first` : pendingReview ? `Review ${pendingReview} capture${pendingReview === 1 ? "" : "s"} first` : "Complete and mark missing"}</button>}</div>}
    </article>;
  })}</div>;
}

function CaptureForms({ row, queueScope, referenceData, command, onChanged, onQueue }: { row: Data["stocktakes"][number]; queueScope: string; referenceData: Data["referenceData"]; command: (action: string, body: Record<string, unknown>) => Promise<boolean>; onChanged: () => Promise<void>; onQueue: () => void }) {
  async function save(payload: Record<string, unknown>, form: HTMLFormElement) {
    const clientId = crypto.randomUUID();
    const body = { id: row.id, clientId, ...payload };
    if (navigator.onLine) {
      try { if (await command("recordStocktakeObservation", body)) form.reset(); return; }
      catch { /* network failure is queued below */ }
    }
    await queueStocktakeItem({ id: clientId, scope: queueScope, stocktakeId: row.id, kind: "observation", payload: { action: "recordStocktakeObservation", ...body } as Record<string, string | number>, createdAt: new Date().toISOString() });
    form.reset(); onQueue(); await onChanged();
  }
  return <div className="capture-forms">
    <form className="scan-form" onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const code = String(new FormData(form).get("code") || "").trim(); if (code) void save({ source: "barcode", code, capturedAt: new Date().toISOString() }, form); }}><input name="code" className="uppercase placeholder:normal-case" autoComplete="off" autoFocus required placeholder="Scan barcode or enter identifier" /><button className="primary">Add scan</button></form>
    <details><summary>Add bulk quantity (accessories)</summary><form className="bulk-form" onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const data = new FormData(form); void save({ source: "count", deviceType: data.get("deviceType"), quantity: Number(data.get("quantity")), intendedAction: data.get("intendedAction"), notes: data.get("notes"), capturedAt: new Date().toISOString() }, form); }}><select name="deviceType" required defaultValue=""><option value="">Device type</option>{referenceData.assetTypes.map((value) => <option key={value}>{value}</option>)}</select><input name="quantity" required type="number" min="1" max="10000" placeholder="Quantity" /><select name="intendedAction" required defaultValue="keep"><ActionOptions /></select><input name="notes" maxLength={1000} placeholder="Notes (optional)" /><button type="submit">Add quantity</button></form></details>
  </div>;
}

function ObservationRow({ observation, active, referenceData, stocktakeHistory, deviceHistory, command }: { observation: Observation; active: boolean; referenceData: Data["referenceData"]; stocktakeHistory: Data["stocktakeHistory"]; deviceHistory: Data["deviceHistory"]; command: (action: string, body: Record<string, unknown>) => Promise<boolean> }) {
  const label = observationLabel(observation);
  const history = observation.assetId ? [...stocktakeHistory.filter((item) => item.assetId === observation.assetId).map((item) => ({ occurredAt: item.completedAt, summary: `Stocktake: ${item.name} · ${item.location} · ${item.classification}` })), ...deviceHistory.filter((item) => item.assetId === observation.assetId)] : [];
  return <article className="observation-row">
    <div className="observation-preview">{observation.photoId ? <a href={`/api/stocktake-photos?photoId=${encodeURIComponent(observation.photoId)}`} target="_blank" rel="noopener noreferrer">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/api/stocktake-photos?photoId=${encodeURIComponent(observation.photoId)}`} alt={label} />
    </a> : <span>{observation.source === "photo" ? "Photo deleted" : observation.source === "count" ? "Quantity" : "Barcode"}</span>}</div>
    <div className="observation-body"><div className="observation-title"><strong>{label}</strong><Status value={observation.classification || "needs_review"} /></div>
      <p>{observation.assetTag ? `${observation.assetTag} · ${observation.assetStatus} · ${observation.assetLocation || "No registered location"}` : "No registered asset matched"}</p>
      <small>{[observation.scannedCode && `Barcode: ${observation.scannedCode}`, observation.serialNumber && `Serial: ${observation.serialNumber}`, observation.confidence > 0 && `OCR: ${Math.round(observation.confidence)}%`].filter(Boolean).join(" · ") || "No label identifier detected"}</small>
      {observation.rawText && <details><summary>OCR label text</summary><p className="ocr-text">{observation.rawText}</p></details>}
      {active ? <form className="observation-form" onSubmit={(event) => { event.preventDefault(); const data = new FormData(event.currentTarget); void command("updateStocktakeObservation", { id: observation.id, expectedVersion: observation.version, deviceType: data.get("deviceType"), brand: data.get("brand"), model: data.get("model"), serialNumber: data.get("serialNumber"), quantity: Number(data.get("quantity")), classification: data.get("classification"), intendedAction: data.get("intendedAction"), notes: data.get("notes") }); }}>
        <label><span>Device type</span><select name="deviceType" defaultValue={observation.deviceType}><option value="">Confirm type (unless unclear)</option>{referenceData.assetTypes.map((value) => <option key={value}>{value}</option>)}</select></label>
        <label><span>Brand</span><input name="brand" list={`${observation.stocktakeId}-brands`} defaultValue={observation.brand} /></label><label><span>Model</span><input name="model" list={`${observation.stocktakeId}-models`} defaultValue={observation.model} /></label><label><span>Serial</span><input name="serialNumber" className="uppercase" defaultValue={observation.serialNumber} /></label>
        <label><span>Quantity</span><input name="quantity" type="number" min="1" max="10000" readOnly={observation.source !== "count"} defaultValue={observation.source === "count" ? observation.quantity : 1} /></label><label><span>Classification</span><select name="classification" defaultValue={observation.classification || "needs_add"}><ClassificationOptions /></select></label><label><span>Action</span><select name="intendedAction" required defaultValue={observation.intendedAction || (observation.assetId ? "keep" : "add")}><ActionOptions /></select></label><label className="observation-notes"><span>Notes</span><input name="notes" maxLength={1000} defaultValue={observation.notes} /></label><button type="submit">Confirm capture</button>
      </form> : <dl className="observation-summary"><div><dt>Type</dt><dd>{observation.deviceType || "Unconfirmed"}</dd></div><div><dt>Brand / model</dt><dd>{[observation.brand, observation.model].filter(Boolean).join(" ") || "—"}</dd></div><div><dt>Quantity</dt><dd>{observation.quantity}</dd></div><div><dt>Action</dt><dd>{observation.intendedAction?.replaceAll("_", " ") || "—"}</dd></div></dl>}
      {!!history.length && <details><summary>Previous device history ({history.length})</summary><ul className="report-lines">{history.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).map((item, index) => <li key={`${item.occurredAt}-${index}`}>{formatDate(item.occurredAt)} · {item.summary}</li>)}</ul></details>}
    </div>
  </article>;
}

function ActionOptions() { return <>{[["keep", "Keep instock"], ["add", "Add to assets"], ["repair", "Repair / review"], ["dispose", "Dispose"], ["investigate", "Investigate"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</>; }
function ClassificationOptions() { return <>{[["registered", "Registered / instock"], ["needs_add", "Needs to be added"], ["unexpected", "Unexpected location"], ["unclear", "Photo unclear"], ["duplicate", "Duplicate"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</>; }
function observationLabel(item: Observation) { return `${item.source === "photo" ? "Photo" : item.source === "barcode" ? "Manual scan" : "Quantity"} ${item.sequenceNumber}`; }
function aggregate(rows: Observation[], key: (row: Observation) => string) { return rows.reduce<Record<string, number>>((result, row) => ({ ...result, [key(row)]: (result[key(row)] || 0) + row.quantity }), {}); }
function ReportTotals({ title, values }: { title: string; values: Record<string, number> }) { return <div><h4>{title}</h4><ul className="report-lines">{Object.entries(values).sort(([a], [b]) => a.localeCompare(b)).map(([label, total]) => <li key={label}><span>{label}</span><strong>{total}</strong></li>)}</ul></div>; }
function ReportGroup({ title, rows }: { title: string; rows: Observation[] }) { if (!rows.length) return null; return <div><h4>{title}</h4><ul className="report-lines">{rows.map((row) => <li key={row.id}><span>{observationLabel(row)} · {row.deviceType || row.assetTag || "Unknown"}{row.serialNumber ? ` · ${row.serialNumber}` : ""}</span><strong>{row.quantity}</strong></li>)}</ul></div>; }

function Repairs({ rows, events, canManage, command }: { rows: Data["repairs"]; events: Data["repairEvents"]; canManage: boolean; command: (action: string, body: Record<string, unknown>) => Promise<boolean> }) {
  if (!rows.length) return <Empty icon={Wrench} title="No repair cases" body="Open a repair when an instock device needs diagnosis or service." />;
  return <div className="operations-grid">{rows.map((row) => <article className="operation-card" key={row.id}>
    <div className="card-heading"><div><h2>{row.assetTag} · {row.title}</h2><p>{row.issueDescription}</p></div><Status value={row.status} /></div>
    <dl className="details"><div><dt>Vendor</dt><dd>{row.vendor || "Not set"}</dd></div><div><dt>Cost</dt><dd>{row.costMinor ? new Intl.NumberFormat("en-AU", { style: "currency", currency: row.currency, currencyDisplay: "code" }).format(row.costMinor / 100) : "—"}</dd></div><div><dt>Opened</dt><dd>{formatDate(row.openedAt)}</dd></div></dl>
    {canManage && !["repaired", "not_repairable"].includes(row.status) && <form className="repair-update" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); void command("updateRepair", { id: row.id, expectedVersion: row.version, status: form.get("status"), vendor: form.get("vendor"), cost: form.get("cost"), currency: form.get("currency"), notes: form.get("notes") }); }}><select name="status" defaultValue={row.status}>{["open","diagnosing","waiting","repaired","not_repairable"].map((value) => <option key={value}>{value}</option>)}</select><input name="vendor" aria-label="Vendor (optional)" defaultValue={row.vendor} placeholder="Vendor (optional)" /><input name="cost" aria-label="Cost (optional)" type="number" min="0" step="0.01" defaultValue={row.costMinor / 100 || ""} placeholder="Cost (optional)" /><select name="currency" aria-label="Cost currency" defaultValue={row.currency}>{repairCurrencies.some(({ code }) => code === row.currency) ? null : <option value={row.currency}>{row.currency}</option>}{repairCurrencies.map(({ code, label }) => <option key={code} value={code}>{code} · {label}</option>)}</select><input name="notes" maxLength={2000} placeholder="Update notes" /><button>Save update</button></form>}
    <details><summary>History</summary><ul className="compact-list">{events.filter((event) => event.repairId === row.id).map((event) => <li key={event.id}><span><strong>{event.nextStatus.replaceAll("_", " ")}</strong><small>{event.actorName || "System"} · {formatDate(event.createdAt)}{event.notes ? ` · ${event.notes}` : ""}</small></span></li>)}</ul></details>
  </article>)}</div>;
}

function Handovers({ rows, canManage, command }: { rows: Data["handovers"]; canManage: boolean; command: (action: string, body: Record<string, unknown>) => Promise<boolean> }) {
  if (!rows.length) return <Empty icon={Handshake} title="No handovers yet" body="A handover acknowledgement is created automatically with each assignment." />;
  return <div className="operations-grid">{rows.map((row) => <article className="operation-card" key={row.id}><div className="card-heading"><div><h2>{row.assetTag}</h2><p>{row.employeeName} · {row.employeeEmail || "No email — witness required"}</p></div><Status value={row.status} /></div>
    <dl className="details"><div><dt>Expires</dt><dd>{formatDate(row.expiresAt)}</dd></div><div><dt>Confirmed by</dt><dd>{row.typedName || "—"}</dd></div></dl>
    {row.disputeReason && <div className="risk-note"><strong>Disputed:</strong> {row.disputeReason}</div>}
    {row.witnessNotes && <div className="operations-notice">{row.witnessNotes}</div>}
    {canManage && row.status === "pending" && <form className="witness-form" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); void command("witnessHandover", { id: row.id, expectedVersion: row.version, typedName: form.get("typedName"), notes: form.get("notes") }); }}><input name="typedName" required maxLength={120} placeholder="Employee full name" /><input name="notes" required maxLength={1000} placeholder="Witness details and reason" /><button>Record witnessed handover</button></form>}
  </article>)}</div>;
}

function Notifications({ rows, command }: { rows: Data["notifications"]; command: (action: string, body: Record<string, unknown>) => Promise<boolean> }) {
  return <div className="notifications-content">
    <section className="apk-download-card">
      <div><span className="eyebrow">Android app preview</span><h2>Asset Management 2.1.0 test build</h2><p>Administrator preview for Android 8.0 or newer. This is not the final Play Store-signed release.</p></div>
      <a href="/downloads/AssetHalo.apk" download><Download size={18} />Download APK</a>
    </section>
    {!rows.length ? <Empty icon={Bell} title="You are all caught up" body="Warranty and workflow risk alerts will appear here." />
      : <div className="notification-list">{rows.map((row) => <article className={row.readAt ? "read" : ""} key={row.id}><div><span className="eyebrow">{row.kind}</span><h2>{row.title}</h2><p>{row.body}</p>{row.kind === "microsoft_sync" && <SyncChanges json={row.detailsJson || "[]"} />}<time>{formatDate(row.createdAt)}</time></div>{!row.readAt && <button onClick={() => void command("markNotificationRead", { id: row.id })}>Mark read</button>}</article>)}</div>}
  </div>;
}

function Status({ value }: { value: string }) { return <span className={`operation-status ${value}`}>{value.replaceAll("_", " ")}</span>; }
function Empty({ icon: Icon, title, body }: { icon: typeof Bell; title: string; body: string }) { return <div className="operations-empty"><Icon size={28} /><h2>{title}</h2><p>{body}</p></div>; }
function formatDate(value: string) { return value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—"; }

function SyncChanges({json}:{json:string}) {
  let changes:Array<{userId:string;name:string;kind:string;fields:Array<{field:string;before:string;after:string}>}>;
  try {changes=JSON.parse(json);} catch {return <p>Change details could not be loaded.</p>;}
  return <details><summary>View changes ({changes.length} users)</summary>{changes.map(change=><section key={change.userId}><h3>{change.name} · {change.kind}</h3><div style={{overflowX:'auto'}}><table><thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead><tbody>{change.fields.map(field=><tr key={field.field}><td>{field.field}</td><td>{field.before || '—'}</td><td>{field.after || '—'}</td></tr>)}</tbody></table></div></section>)}</details>;
}
