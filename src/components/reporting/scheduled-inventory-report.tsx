"use client";

import Link from "next/link";
import { useEffect, useId, useState, type FormEvent } from "react";
import "./scheduled-inventory-report.css";

const endpoint = "/api/scheduled-inventory-report";
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const knownRegions = ["APAC", "EMEA", "N-America", "L-America"];
const statuses = ["Instock", "Assigned", "Reserved"];
const columns = [
  ["lastCount", "Last count dates"],
  ["cost", "Cost"],
  ["value", "Value"],
  ["lowQty", "Low qty"],
  ["low", "Low"],
  ["reorder", "Reorder"],
  ["categoryTotals", "Category totals"],
  ["regionTotals", "Region totals"],
];

type Delivery = {
  enabled: boolean;
  recipients: string[];
  frequency: "daily" | "weekly" | "monthly";
  weekday: number;
  monthday: number;
  time: string;
  timezone: string;
};

type Report = {
  statuses: string[];
  regions: string[];
  countries: string[];
  assetTypes: string[];
  brands: string[];
  columns: string[];
  threshold: number;
};

type Configuration = {
  settings: { revision: number; delivery: Delivery; report: Report };
  options: {
    geography: { region: string; country: string; location: string }[];
    brands: string[];
    assetTypes: string[];
    recipients: { email: string; name: string }[];
  };
  lastDelivery: { status: string; at: string } | null;
};

type WorksheetRow = (string | number | null)[];
type Sheet = { name: string; rows: WorksheetRow[]; headerIndex: number; rowKinds: string[] };
type ListField = Exclude<keyof Report, "threshold">;
type Choice = string | string[];

const unique = (values: string[]) => Array.from(new Set(values.filter(Boolean)));
const toggle = (items: string[], item: string) => items.includes(item) ? items.filter(value => value !== item) : [...items, item];

async function inventoryRequest(init: RequestInit = {}) {
  const response = await fetch(endpoint, {
    ...init,
    cache: "no-store",
    headers: init.body ? { "Content-Type": "application/json" } : undefined,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error || "Unable to open the scheduled inventory report.");
  }
  return response;
}

function scheduleText(delivery: Delivery) {
  const cadence = delivery.frequency === "weekly" ? `Every ${weekdays[delivery.weekday - 1]}`
    : delivery.frequency === "monthly" ? `Monthly on day ${delivery.monthday}` : "Daily";
  return `${cadence} at ${delivery.time} · ${delivery.timezone}`;
}

function choicesText(items: string[]) {
  return items.join(", ") || "None selected";
}

function ChoiceList({ choices, selected, onToggle }: { choices: Choice[]; selected: string[]; onToggle: (value: string) => void }) {
  if (!choices.length) return <p className="inventory-hint">No options are configured.</p>;
  return <div className="inventory-choices">
    {choices.map(choice => {
      const [value, label] = typeof choice === "string" ? [choice, choice] : choice;
      return <label className="inventory-check" key={value}>
        <input type="checkbox" checked={selected.includes(value)} onChange={() => onToggle(value)} />{label}
      </label>;
    })}
  </div>;
}

function ReportEditor({ report, options, onChange }: {
  report: Report;
  options: Configuration["options"];
  onChange: (report: Report) => void;
}) {
  const regions = unique([...knownRegions, ...options.geography.map(entry => entry.region)]);
  const countriesIn = (region: string) => unique(options.geography.filter(entry => entry.region === region).map(entry => entry.country));
  function edit(field: ListField, value: string) {
    const values = toggle(report[field], value);
    if (field === "regions") {
      const allowed = values.flatMap(countriesIn);
      onChange({ ...report, regions: values, countries: report.countries.filter(country => allowed.includes(country)) });
    } else {
      onChange({ ...report, [field]: values });
    }
  }
  return <>
    <fieldset><legend>Asset status</legend>
      <ChoiceList choices={statuses} selected={report.statuses} onToggle={value => edit("statuses", value)} />
      <p className="inventory-hint">Each selected status gets its own worksheet.</p>
    </fieldset>
    <fieldset><legend>Regions</legend>
      <ChoiceList choices={regions} selected={report.regions} onToggle={value => edit("regions", value)} />
    </fieldset>
    <fieldset><legend>Countries</legend>
      {report.regions.length ? regions.filter(region => report.regions.includes(region)).map(region =>
        <div className="inventory-country-group" role="group" aria-label={`${region} countries`} key={region}>
          <span>{region}</span>
          <ChoiceList choices={countriesIn(region)} selected={report.countries} onToggle={value => edit("countries", value)} />
        </div>
      ) : <p className="inventory-hint">Select a region to see its countries.</p>}
      {report.regions.length > 0 && <p className="inventory-hint">The workbook includes locations in the selected countries.</p>}
    </fieldset>
    <fieldset><legend>Asset types</legend>
      <ChoiceList choices={options.assetTypes} selected={report.assetTypes} onToggle={value => edit("assetTypes", value)} />
    </fieldset>
    <fieldset><legend>Brands</legend>
      <ChoiceList choices={options.brands} selected={report.brands} onToggle={value => edit("brands", value)} />
      {options.brands.length > 1 && <div className="inventory-actions">
        <button type="button" onClick={() => onChange({ ...report, brands: options.brands })}>Select all brands</button>
        <button type="button" onClick={() => onChange({ ...report, brands: [] })}>Clear brands</button>
      </div>}
      <p className="inventory-hint">Selecting a brand includes all its models that match the other filters.</p>
    </fieldset>
    <details open>
      <summary>Workbook columns</summary>
      <ChoiceList choices={columns} selected={report.columns} onToggle={value => edit("columns", value)} />
      <p className="inventory-hint">The workbook includes descriptions and location totals. Low stock applies to the Instock worksheet.</p>
    </details>
    <label className="inventory-field inventory-threshold">Low stock threshold
      <input type="number" min="0" max="1000000" step="1" required value={Number.isNaN(report.threshold) ? "" : report.threshold}
        onChange={event => onChange({ ...report, threshold: event.currentTarget.valueAsNumber })} />
    </label>
  </>;
}

function DeliveryEditor({ delivery, options, onChange }: {
  delivery: Delivery;
  options: Configuration["options"]["recipients"];
  onChange: (delivery: Delivery) => void;
}) {
  const [selected, select] = useState("");
  const zoneList = useId();
  const addRecipient = () => {
    if (!options.some(user => user.email === selected) || delivery.recipients.includes(selected)) return;
    onChange({ ...delivery, recipients: [...delivery.recipients, selected] });
    select("");
  };
  return <>
    <label className="inventory-check"><input type="checkbox" checked={delivery.enabled}
      onChange={event => onChange({ ...delivery, enabled: event.target.checked })} />Enable scheduled delivery</label>
    <fieldset>
      <legend>Recipients</legend>
      {delivery.recipients.length > 0 && <ul className="inventory-recipients">
        {delivery.recipients.map(email => <li key={email}>
          <span>{email}</span><button type="button" aria-label={`Remove ${email}`}
            onClick={() => onChange({ ...delivery, recipients: delivery.recipients.filter(value => value !== email) })}>Remove</button>
        </li>)}
      </ul>}
      <div className="inventory-recipient-row">
        <select aria-label="Select recipient" value={selected} onChange={event => select(event.target.value)}>
          <option value="">Select a recipient</option>
          {options.filter(user => !delivery.recipients.includes(user.email)).map(user =>
            <option key={user.email} value={user.email}>{user.name ? `${user.name} (${user.email})` : user.email}</option>
          )}
        </select>
        <button type="button" disabled={!selected} onClick={addRecipient}>Add email</button>
      </div>
      <p className="inventory-hint">{options.length ? "Choose one or more organisation users with report access." : "There are no eligible recipients in this organisation."}</p>
    </fieldset>
    <div className="inventory-fields">
      <label className="inventory-field">Frequency<select value={delivery.frequency}
        onChange={event => onChange({ ...delivery, frequency: event.target.value as Delivery["frequency"] })}>
        <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
      </select></label>
      {delivery.frequency === "weekly" && <label className="inventory-field">Send on<select value={delivery.weekday}
        onChange={event => onChange({ ...delivery, weekday: Number(event.target.value) })}>
        {weekdays.map((day, index) => <option value={index + 1} key={day}>{day}</option>)}
      </select></label>}
      {delivery.frequency === "monthly" && <label className="inventory-field">Day of month
        <input type="number" min="1" max="31" step="1" required value={Number.isNaN(delivery.monthday) ? "" : delivery.monthday}
          onChange={event => onChange({ ...delivery, monthday: event.currentTarget.valueAsNumber })} />
      </label>}
      <label className="inventory-field">Send time
        <input type="time" required value={delivery.time} onChange={event => onChange({ ...delivery, time: event.target.value })} />
      </label>
      <label className="inventory-field">Time zone
        <input list={zoneList} required maxLength={80} value={delivery.timezone} onChange={event => onChange({ ...delivery, timezone: event.target.value })} />
        <datalist id={zoneList}>{unique(["UTC", "Australia/Sydney", ...(Intl.supportedValuesOf?.("timeZone") || [])]).map(zone => <option value={zone} key={zone} />)}</datalist>
      </label>
    </div>
    {delivery.frequency === "monthly" && <p className="inventory-hint">For shorter months, delivery falls on the last day of the month.</p>}
  </>;
}

function WorkbookPreview({ sheets }: { sheets: Sheet[] }) {
  const [sheetName, setSheetName] = useState(sheets[0]?.name);
  const sheet = sheets.find(entry => entry.name === sheetName) || sheets[0];
  if (!sheet) return <p className="inventory-hint">There are no worksheets to preview.</p>;
  const { headerIndex, rows, rowKinds } = sheet;
  const headings = rows[headerIndex];
  function rowCells(row: WorksheetRow, index: number) {
    const kind = rowKinds[index];
    const merged = kind === "reminder" || kind === "message";
    const cells = kind === "dates" ? headings.map((_, cell) => row[cell] ?? null) : row;
    return <tr key={index} data-worksheet-row={kind}>
      {cells.map((value, cell) => kind === "header"
        ? <th scope="col" key={cell}>{value}</th>
        : <td key={cell} colSpan={merged ? headings.length : undefined}
          data-worksheet-column={kind === "body" ? String(headings[cell]).toLowerCase() : undefined}
          data-low={kind === "body" && /^low$/i.test(String(headings[cell])) && /^yes$/i.test(String(value)) || undefined}>{value}</td>)}
    </tr>;
  }
  return <div className="inventory-workbook">
    <h3>Excel attachment preview</h3>
    <div className="inventory-actions" aria-label="Worksheets">
      {sheets.map(entry => <button type="button" key={entry.name} aria-pressed={entry.name === sheet.name} onClick={() => setSheetName(entry.name)}>{entry.name}</button>)}
    </div>
    <div className="inventory-table-scroll" role="region" aria-label={`${sheet.name} worksheet`} tabIndex={0}>
      <table aria-label={`${sheet.name} inventory report`}>
        <thead>{rows.slice(0, headerIndex + 1).map(rowCells)}</thead>
        <tbody>{rows.slice(headerIndex + 1, headerIndex + 101).map((row, index) => rowCells(row, index + headerIndex + 1))}</tbody>
      </table>
    </div>
    {sheet.rows.length > headerIndex + 101 && <p className="inventory-hint">Preview shows the first 100 data rows. Download Excel for all rows.</p>}
  </div>;
}

export function ScheduledInventoryReport({ view }: { view: "report" | "delivery" }) {
  const title = view === "delivery" ? "Inventory report email" : "Scheduled inventory report";
  const heading = useId();
  const [config, setConfig] = useState<Configuration | null>(null);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [showEmail, setShowEmail] = useState(false);
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void inventoryRequest({ signal: controller.signal }).then(response => response.json()).then((result: Configuration) => {
      if (controller.signal.aborted) return;
      setConfig(result);
      setDelivery(result.settings.delivery);
      setReport(result.settings.report);
    }).catch((failure: Error) => {
      if (!controller.signal.aborted) setError(failure.message);
    });
    return () => controller.abort();
  }, [loadAttempt]);

  function reload() {
    setConfig(null);
    setError("");
    setStatus("");
    setSheets(null);
    setLoadAttempt(current => current + 1);
  }

  async function save(change: { report: Report } | { delivery: Delivery }, message: string) {
    if (!config || busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const response = await inventoryRequest({ method: "PUT", body: JSON.stringify({ revision: config.settings.revision, ...change }) });
      const result = await response.json() as Configuration;
      setConfig(result);
      if ("delivery" in change) setDelivery(result.settings.delivery);
      if ("report" in change) setReport(result.settings.report);
      setStatus(message);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function changeReport(next: Report) {
    setReport(next);
    setSheets(null);
    setError("");
    setStatus("");
  }

  function changeDelivery(next: Delivery) {
    setDelivery(next);
    setError("");
    setStatus("");
  }

  async function workbook(event: FormEvent<HTMLFormElement>, draft: Report) {
    event.preventDefault();
    const action = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value;
    if (action !== "preview" && action !== "excel") {
      await save({ report: draft }, "Report options saved.");
      return;
    }
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const response = await inventoryRequest({ method: "POST", body: JSON.stringify({ report: draft, format: action }) });
      if (action === "preview") {
        const result = await response.json() as { sheets: Sheet[] };
        setSheets(result.sheets);
      } else {
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement("a");
        link.href = url;
        link.download = "inventory-report.xlsx";
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!config || !delivery || !report) {
    return <section id="scheduled-inventory-report" className="inventory-card" aria-labelledby={heading}>
      <h2 id={heading}>{title}</h2>
      {error ? <><p role="alert">{error}</p><button type="button" onClick={reload}>Try again</button></> : <p role="status">Loading inventory report settings…</p>}
    </section>;
  }

  const savedDelivery = config.settings.delivery;
  const lastDelivery = config.lastDelivery;
  const deliveryStatus = savedDelivery.enabled ? "Scheduled" : "Paused";
  const lastDeliveryLabel = lastDelivery && lastDelivery.status.replace(/_/g, " ").replace(/^./, first => first.toUpperCase());
  return <section id="scheduled-inventory-report" className="inventory-cards" aria-labelledby={heading}>
    <div className="inventory-card">
      <div className="inventory-card-heading">
        <h2 id={heading}>{title}</h2>
        <p>{view === "delivery" ? "Choose who receives the Excel attachment and when it goes out." : "Choose which assets and columns go into the Excel attachment."}</p>
      </div>
      {view === "delivery" ? <form onSubmit={event => { event.preventDefault(); void save({ delivery }, "Email settings saved."); }}>
        <fieldset className="inventory-editor" disabled={busy} aria-label="Email settings">
          <DeliveryEditor delivery={delivery} options={config.options.recipients} onChange={changeDelivery} />
          <div className="inventory-actions">
            <button type="submit" className="primary">Save email settings</button>
            <button type="button" aria-expanded={showEmail} onClick={() => setShowEmail(current => !current)}>{showEmail ? "Hide email preview" : "Preview email"}</button>
          </div>
        </fieldset>
        {showEmail && <div className="inventory-workbook">
          <h3>Email preview</h3>
          <p className="inventory-hint">{scheduleText(delivery)}</p>
          <dl><dt>To</dt><dd>{choicesText(delivery.recipients)}</dd><dt>Subject</dt><dd>Asset inventory report</dd></dl>
          <p>The latest inventory snapshot is attached.</p>
          <p>Included statuses · {choicesText(config.settings.report.statuses)}</p>
          <strong>Inventory report.xlsx</strong>
        </div>}
      </form> : <form onSubmit={event => void workbook(event, report)}>
        <fieldset className="inventory-editor" disabled={busy} aria-label="Report contents">
          <ReportEditor report={report} options={config.options} onChange={changeReport} />
          <div className="inventory-actions">
            <button type="submit" value="save" className="primary">Save report options</button>
            <button type="submit" value="preview">Preview Excel layout</button>
            <button type="submit" value="excel">Download Excel</button>
          </div>
        </fieldset>
      </form>}
      {busy && <p className="inventory-feedback" role="status">Working…</p>}
      {status && <p className="inventory-feedback" role="status">{status}</p>}
      {error && <div className="inventory-feedback"><p role="alert">{error}</p><button type="button" disabled={busy} onClick={reload}>Reload saved settings</button></div>}
    </div>
    <section className="inventory-card inventory-summary" aria-label="Delivery summary">
      <div className="inventory-summary-heading"><h3>{view === "delivery" ? "Delivery summary" : "Email delivery"}</h3><span className="inventory-pill">{deliveryStatus}</span></div>
      <dl>
        <dt>Schedule</dt><dd>{scheduleText(savedDelivery)}</dd>
        <dt>Recipients</dt><dd>{choicesText(savedDelivery.recipients)}</dd>
        <dt>Attachment</dt><dd>Inventory report (.xlsx)</dd>
        <dt>Included statuses</dt><dd>{choicesText(config.settings.report.statuses)}</dd>
        <dt>Last delivery</dt><dd>{lastDelivery ? `${lastDeliveryLabel} · ${new Date(lastDelivery.at).toLocaleString()}` : "No delivery recorded"}</dd>
      </dl>
      <p className="inventory-hint">The report uses inventory as of the time it runs.</p>
      <div className="inventory-actions">
        {view === "delivery" ? <Link href="/reports#scheduled-inventory-report">Manage report contents</Link> :
          <>
            <Link href="/admin/settings#scheduled-inventory-report">Edit email settings</Link>
            <button type="button" disabled={busy || (!savedDelivery.enabled && !savedDelivery.recipients.length)}
              onClick={() => void save({ delivery: { ...savedDelivery, enabled: !savedDelivery.enabled } }, savedDelivery.enabled ? "Delivery paused." : "Delivery resumed.")}>
              {savedDelivery.enabled ? "Pause delivery" : "Resume delivery"}
            </button>
          </>}
      </div>
    </section>
    {view === "report" && sheets && <section className="inventory-card inventory-preview"><WorkbookPreview sheets={sheets} /></section>}
  </section>;
}
