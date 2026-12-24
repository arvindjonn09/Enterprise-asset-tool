"use client";

import { Combobox } from "@/components/shared/combobox";
import "./handover-workspace.css";
import { FormEvent, useMemo, useState } from "react";
import { Handshake } from "lucide-react";

type Command = (action: string, body: Record<string, unknown>) => Promise<boolean>;
type Asset = { id: string; assetTag: string; assetType: string; brand: string; model: string; serialNumber: string; status: string; location: string };
export type HandoverWorkspaceData = {
  requests: Array<{ id: string; employeeId: string; employeeName: string; employeeEmail: string; delivery: string; location: string; notes: string; status: string; expiresAt: string; typedName: string; problemReason: string; respondedAt: string; createdAt: string; version: number }>;
  items: Array<{ requestId: string; allocationId: string; assetId: string; assetTag: string; assetType: string; brand: string; model: string; serialNumber: string; expectedReturnAt: string; returnedAt: string }>;
  events: Array<{ id: string; requestId: string; action: string; notes: string; actorName: string; createdAt: string }>;
  employees: Array<{ id: string; fullName: string; employeeNumber: string; email: string; managerName: string; managerEmail: string }>;
  currentDevices: Array<{ allocationId: string; employeeId: string; assetTag: string; assetType: string; expectedReturnAt: string; assignedAt: string }>;
};

const statusLabels: Record<string, string> = { awaiting: "Awaiting confirmation", received: "Received", problem: "Problem reported", cancelled: "Cancelled" };
const deliveryLabels: Record<string, string> = { posted: "Posted / courier", in_person: "In person" };
const conditions = ["New", "Good", "Fair", "Damaged", "Unusable"];
const returnStatuses = [["Available", "Available (instock)"], ["In Repair", "In Repair"], ["Lost", "Lost"]];
const today = () => new Date().toISOString().slice(0, 10);
const formatDate = (value: string) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: value.length > 10 ? "short" : undefined }).format(new Date(value)) : "—";
const dateOnly = (value: string) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(`${value.slice(0, 10)}T00:00:00`)) : "—";
const deviceTerm = (expectedReturnAt: string) => expectedReturnAt ? `Temporary until ${dateOnly(expectedReturnAt)}` : "Permanent";

export function NewHandoverForm({ workspace, assets, locations, onSave }: { workspace?: HandoverWorkspaceData; assets: Asset[]; locations: string[]; onSave: (body: Record<string, unknown>) => Promise<boolean> }) {
  const [employeeQuery, setEmployeeQuery] = useState("");
  const [assetQuery, setAssetQuery] = useState("");
  const [selected, setSelected] = useState<Record<string, { temporary: boolean; returnBy: string }>>({});
  const [saving, setSaving] = useState(false);
  const [delivery, setDelivery] = useState("");
  const [location, setLocation] = useState("");
  const employees = useMemo(() => workspace?.employees || [], [workspace]);
  const employeeLabel = (row: HandoverWorkspaceData["employees"][number]) => [row.fullName + (row.employeeNumber ? ` (${row.employeeNumber})` : ""), row.email].filter(Boolean).join(" · ");
  const employee = employees.find((row) => employeeLabel(row) === employeeQuery);
  const employeeId = employee?.id || "";
  const available = useMemo(() => {
    const needle = assetQuery.toLowerCase();
    return assets.filter((asset) => asset.status === "Available" && (!needle || `${asset.assetTag} ${asset.assetType} ${asset.brand} ${asset.model} ${asset.serialNumber} ${asset.location}`.toLowerCase().includes(needle)));
  }, [assets, assetQuery]);
  const chosen = assets.filter((asset) => selected[asset.id]);
  const current = (workspace?.currentDevices || []).filter((row) => row.employeeId === employeeId);
  const missingDate = chosen.some((asset) => selected[asset.id].temporary && !selected[asset.id].returnBy);
  const missing = new Intl.ListFormat("en", { type: "conjunction" }).format([
    !employeeId && "choose an employee from the suggestions",
    !chosen.length && "select at least one device",
    missingDate && "add a return date for each temporary device",
    !delivery && "choose a delivery method",
    !location && "choose a location",
  ].filter((item): item is string => Boolean(item)));
  const deviceLabel = (asset: Asset) => [asset.assetTag, asset.assetType, [asset.brand, asset.model].filter(Boolean).join(" "), asset.location].filter(Boolean).join(" · ");

  function toggle(assetId: string, on: boolean) {
    setSelected((rows) => { const next = { ...rows }; if (on) next[assetId] = { temporary: false, returnBy: "" }; else delete next[assetId]; return next; });
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    const saved = await onSave({
      draftOnly: true, employeeId, delivery: form.get("delivery"), location: form.get("location"), notes: form.get("notes"),
      devices: chosen.map((asset) => ({ assetId: asset.id, expectedReturnAt: selected[asset.id].temporary ? selected[asset.id].returnBy : "" })),
    });
    setSaving(false);
    if (saved) { setSelected({}); setEmployeeQuery(""); setDelivery(""); setLocation(""); }
  }

  return <form className="operations-form handover-form" onSubmit={submit}>
    <fieldset className="wide">
      <legend>1. Employee</legend>
      <div className="combobox-field"><span>Employee</span><Combobox label="Employee" required value={employeeQuery} onChange={setEmployeeQuery} placeholder="Type a name, employee ID or email"
        options={employees.map((row) => ({ id: row.id, label: employeeLabel(row) }))} emptyText="No active employees match."
        inputRef={(input) => input?.setCustomValidity(employeeQuery && !employee ? "Choose an active employee from the suggestions." : "")} /></div>
      {!employee && <div className="handover-employee handover-employee-placeholder"><p className="form-help-text">Choose an employee to see their work email, the reporting manager who will be copied, and their current devices.</p></div>}
      {employee && <div className="handover-employee">
        <p><strong>{employee.fullName}</strong> · {employee.email || "No work email — the confirmation link cannot be sent; record receipt in person."}</p>
        <p>{employee.managerEmail ? `Reporting manager for the staff email: ${employee.managerName || employee.managerEmail} (${employee.managerEmail})` : "No reporting manager email is recorded."}</p>
        <h3>Current devices</h3>
        {current.length ? <ul className="compact-list">{current.map((row) => <li key={row.allocationId}><span><strong>{row.assetTag}</strong><small>{row.assetType} · assigned {dateOnly(row.assignedAt)}</small></span><span className={`handover-term ${row.expectedReturnAt ? "temporary" : ""}`}>{deviceTerm(row.expectedReturnAt)}</span></li>)}</ul> : <p className="form-help-text">No devices are currently assigned.</p>}
      </div>}
    </fieldset>

    <fieldset className="wide">
      <legend>2. Devices to issue{chosen.length > 0 && " · " + chosen.length + " selected"}</legend>
      <label><span>Search instock devices</span><input type="search" value={assetQuery} onChange={(event) => setAssetQuery(event.target.value)} placeholder="Asset tag, type, model, serial or location" /></label>
      <div className="handover-device-picker" role="group" aria-label="Instock devices">
        {available.slice(0, 50).map((asset) => <label key={asset.id} className="handover-check"><input type="checkbox" checked={Boolean(selected[asset.id])} onChange={(event) => toggle(asset.id, event.target.checked)} /><span>{deviceLabel(asset)}</span></label>)}
        {!available.length && <p className="form-help-text">No instock devices match.</p>}
        {available.length > 50 && <p className="form-help-text">Showing 50 of {available.length}. Search to narrow the list.</p>}
      </div>
      {chosen.length > 0 && <ul className="compact-list">{chosen.map((asset) => <li key={asset.id}>
        <span><strong>{asset.assetTag}</strong><small>{asset.assetType}{asset.serialNumber ? ` · ${asset.serialNumber}` : ""}</small></span>
        <span className="handover-term-edit">
          <label className="handover-check"><input type="checkbox" checked={selected[asset.id].temporary} onChange={(event) => setSelected((rows) => ({ ...rows, [asset.id]: { ...rows[asset.id], temporary: event.target.checked } }))} />Temporary</label>
          {selected[asset.id].temporary && <input type="date" required min={today()} aria-label={`Return date for ${asset.assetTag}`} value={selected[asset.id].returnBy} onChange={(event) => setSelected((rows) => ({ ...rows, [asset.id]: { ...rows[asset.id], returnBy: event.target.value } }))} />}
          <button type="button" onClick={() => toggle(asset.id, false)}>Remove</button>
        </span>
      </li>)}</ul>}
    </fieldset>

    <fieldset className="wide">
      <legend>3. Delivery</legend>
      <div className="handover-pair">
        <div className="handover-radio-field"><span id="handover-delivery-label">Delivery method</span>
        <div className="handover-radios" role="radiogroup" aria-labelledby="handover-delivery-label">
          <label className="handover-check"><input type="radio" name="delivery" value="posted" required checked={delivery === "posted"} onChange={() => setDelivery("posted")} />Posted / courier</label>
          <label className="handover-check"><input type="radio" name="delivery" value="in_person" required checked={delivery === "in_person"} onChange={() => setDelivery("in_person")} />In person</label>
        </div></div>
        <label><span>Location</span><select name="location" aria-label="Location" required value={location} onChange={(event) => setLocation(event.target.value)}><option value="">Choose a location</option>{locations.map((location) => <option key={location}>{location}</option>)}</select></label>
      </div>
      <label><span>Notes (optional, shown to the employee)</span><textarea name="notes" maxLength={2000} placeholder="For example: replacement while the laptop is repaired" /></label>
    </fieldset>
    {!locations.length && <small className="form-help">Add a location in Administration before creating a handover.</small>}
    <button className="primary" disabled={saving || Boolean(missing) || !locations.length} aria-describedby={missing ? "handover-save-blocked" : undefined}>{saving ? "Saving…" : "Save and review email"}</button>
    {missing && locations.length > 0 && <p id="handover-save-blocked" className="action-hint">To save and review the email, {missing}.</p>}
  </form>;
}

export function HandoverList({ workspace, query, locations, canManage, command }: { workspace?: HandoverWorkspaceData; query: string; locations: string[]; canManage: boolean; command: Command }) {
  const needle = query.toLowerCase();
  const rows = (workspace?.requests || []).filter((row) => !needle || JSON.stringify([row, workspace?.items.filter((item) => item.requestId === row.id)]).toLowerCase().includes(needle));
  if (!rows.length) return <div className="operations-empty"><Handshake size={28} /><h2>No handovers yet</h2><p>Create a handover to issue devices. Assignments from Assets, M365 users and Dispatch also appear here.</p></div>;
  return <div className="operations-grid">{rows.map((row) => <HandoverCard key={row.id} row={row} items={workspace!.items.filter((item) => item.requestId === row.id)} events={workspace!.events.filter((event) => event.requestId === row.id)} locations={locations} canManage={canManage} command={command} />)}</div>;
}

function HandoverCard({ row, items, events, locations, canManage, command }: { row: HandoverWorkspaceData["requests"][number]; items: HandoverWorkspaceData["items"]; events: HandoverWorkspaceData["events"]; locations: string[]; canManage: boolean; command: Command }) {
  const [returning, setReturning] = useState("");
  const open = row.status === "awaiting" || row.status === "problem";
  const base = { id: row.id, expectedVersion: row.version };
  const send = (action: string, extra: Record<string, unknown>) => command(action, { ...base, ...extra });
  const formSubmit = (action: string, extra: Record<string, unknown> = {}) => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void send(action, { ...Object.fromEntries(new FormData(event.currentTarget)), ...extra });
  };
  return <article className="operation-card handover-card">
    <div className="card-heading"><div><h2>{row.employeeName}</h2><p>{deliveryLabels[row.delivery] || row.delivery}{row.location ? ` · ${row.location}` : ""} · Issued {formatDate(row.createdAt)}</p></div><span className={`operation-status handover-${row.status}`}>{statusLabels[row.status] || row.status}</span></div>
    {row.notes && <p className="handover-notes">{row.notes}</p>}
    {row.status === "received" && <p className="handover-confirmed">Received · confirmed by {row.typedName || "—"} on {formatDate(row.respondedAt)}</p>}
    {row.status === "problem" && <div className="risk-note"><strong>Problem reported by {row.typedName || "the employee"}:</strong> {row.problemReason}</div>}
    {row.status === "awaiting" && <p className="handover-meta">Link expires {formatDate(row.expiresAt)}{row.employeeEmail ? "" : " · No work email: record receipt in person"}</p>}
    <ul className="compact-list">{items.map((item) => <li key={item.allocationId} className="handover-item">
      <span><strong>{item.assetTag}</strong><small>{[item.assetType, [item.brand, item.model].filter(Boolean).join(" "), item.serialNumber].filter(Boolean).join(" · ")}</small></span>
      <span className={`handover-term ${item.returnedAt ? "returned" : item.expectedReturnAt ? "temporary" : ""}`}>{item.returnedAt ? `Returned ${dateOnly(item.returnedAt)}` : deviceTerm(item.expectedReturnAt)}</span>
      {canManage && !item.returnedAt && <span className="handover-item-actions">
        {item.expectedReturnAt && <button type="button" onClick={() => { if (window.confirm(`Make ${item.assetTag} a permanent device for ${row.employeeName}?`)) void send("makeHandoverDevicePermanent", { allocationId: item.allocationId }); }}>Make permanent</button>}
        <button type="button" aria-expanded={returning === item.allocationId} onClick={() => setReturning(returning === item.allocationId ? "" : item.allocationId)}>Returned</button>
      </span>}
      {returning === item.allocationId && <form className="repair-update handover-return" onSubmit={(event) => { event.preventDefault(); void send("returnHandoverDevice", { allocationId: item.allocationId, ...Object.fromEntries(new FormData(event.currentTarget)) }).then((saved) => { if (saved) setReturning(""); }); }}>
        <label><span>Condition</span><select name="conditionAtReturn" defaultValue="Good">{conditions.map((value) => <option key={value}>{value}</option>)}</select></label>
        <label><span>Status after return</span><select name="resultingStatus" defaultValue="Available">{returnStatuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label><span>Received at</span><select name="returnedLocation" defaultValue=""><option value="">Choose a location</option>{locations.map((location) => <option key={location}>{location}</option>)}</select></label>
        <label><span>Notes</span><input name="returnNotes" maxLength={1000} /></label>
        <button>Record return (IT has the device)</button>
      </form>}
    </li>)}</ul>
    {canManage && open && <div className="handover-actions">
      <details><summary>Record received in person</summary><form className="witness-form" onSubmit={formSubmit("recordHandoverInPerson")}>
        <input name="typedName" required maxLength={120} placeholder="Employee full name" aria-label="Employee full name" />
        <input name="notes" required={row.status === "problem"} maxLength={1000} placeholder={row.status === "problem" ? "Resolution note (required)" : "Notes (optional)"} aria-label="Notes" />
        <button>Mark received</button>
      </form></details>
      {row.employeeEmail && <details><summary>Prepare new confirmation email</summary><form className="witness-form" onSubmit={formSubmit("resendHandoverLink", { draftOnly: true })}>
        <input name="notes" required={row.status === "problem"} maxLength={1000} placeholder={row.status === "problem" ? "Resolution note (required)" : "Notes (optional)"} aria-label="Notes" />
        <small className="handover-meta">Preparing a new link invalidates the previous one.</small>
        <button>Review new link email</button>
      </form></details>}
      <button className="handover-staff-review" type="button" onClick={() => void send("reviewHandoverStaffEmail", {})}>Review staff email</button>
      <details><summary>Cancel handover</summary><form className="witness-form" onSubmit={formSubmit("cancelHandover")}>
        <input name="notes" required maxLength={1000} placeholder="Reason for cancelling (required)" aria-label="Reason for cancelling" />
        <button>Cancel handover</button>
        <small className="handover-meta">Record the return of every device first. Cancelling does not return devices to stock.</small>
      </form></details>
    </div>}
    <details className="handover-history"><summary>History ({events.length})</summary><ul className="compact-list">{events.map((event) => <li key={event.id}><span><strong>{event.action.replaceAll("_", " ")}</strong><small>{event.actorName || "System"} · {formatDate(event.createdAt)}{event.notes ? ` · ${event.notes}` : ""}</small></span></li>)}</ul></details>
  </article>;
}
