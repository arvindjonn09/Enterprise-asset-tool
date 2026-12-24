"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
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
  modelFilters?: Record<string, string[]>;
  columns: string[];
  threshold: number;
};

type Configuration = {
  settings: { revision: number; delivery: Delivery; report: Report };
  options: {
    geography: { region: string; country: string; location: string }[];
    brands: string[];
    modelsByBrand: Record<string, string[]>;
    assetTypes: string[];
    recipients: { email: string; name: string }[];
  };
  lastDelivery: { status: string; at: string } | null;
};

type WorksheetRow = (string | number | null)[];
type Sheet = { name: string; rows: WorksheetRow[]; headerIndex: number; rowKinds: string[] };
type ListField = Exclude<keyof Report, "threshold" | "modelFilters">;
type Choice = string | string[];

const unique = (values: string[]) => Array.from(new Set(values.filter(Boolean)));
const toggle = (items: string[], item: string) => items.includes(item) ? items.filter(value => value !== item) : [...items, item];

async function inventoryRequest(init: RequestInit = {}, sending = false) {
  const response = await fetch(endpoint, {
    ...init,
    cache: "no-store",
    headers: init.body ? { "Content-Type": "application/json" } : undefined,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    if (sending && response.status >= 500) {
      const detail = response.status === 502 && body.error ? body.error : "Delivery unconfirmed.";
      throw new Error(detail + " Check the sending mailbox before resending.");
    }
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
  const checked = new Set(selected);
  return <div className="inventory-choices">
    {choices.map(choice => {
      const [value, label] = typeof choice === "string" ? [choice, choice] : choice;
      return <label className="inventory-check" key={value}>
        <input type="checkbox" checked={checked.has(value)} onChange={() => onToggle(value)} />{label}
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
  const modelFilters = report.modelFilters ?? {};
  const selectedBrands = options.brands.filter(brand => report.brands.includes(brand));
  function changeBrands(brands: string[]) {
    onChange({ ...report, brands, modelFilters: Object.fromEntries(
      Object.entries(modelFilters).filter(([brand]) => brands.includes(brand)),
    ) });
  }
  function changeModels(brand: string, models?: string[]) {
    const entries = Object.entries(modelFilters).filter(([name]) => name !== brand);
    if (models !== undefined) entries.push([brand, models]);
    onChange({ ...report, modelFilters: Object.fromEntries(entries) });
  }
  function edit(field: ListField, value: string) {
    const values = toggle(report[field], value);
    if (field === "regions") {
      const allowed = values.flatMap(countriesIn);
      onChange({ ...report, regions: values, countries: report.countries.filter(country => allowed.includes(country)) });
    } else if (field === "brands") {
      changeBrands(values);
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
        <button type="button" onClick={() => changeBrands(options.brands)}>Select all brands</button>
        <button type="button" onClick={() => changeBrands([])}>Clear brands</button>
      </div>}
      <p className="inventory-hint">All models are included for each selected brand by default.</p>
    </fieldset>
    {selectedBrands.length > 0 && <fieldset><legend>Models</legend>
      {selectedBrands.map(brand => {
        const available = options.modelsByBrand[brand] ?? [];
        const custom = Object.hasOwn(modelFilters, brand);
        const selected = custom ? modelFilters[brand] : available;
        const choices = unique([...available, ...selected]);
        const availableSet = new Set(available);
        return <details className="inventory-model-group" key={brand} open>
          <summary>{brand} · {custom ? `${selected.length} of ${choices.length} selected` : `All models (${available.length})`}</summary>
          <div role="group" aria-label={`${brand} models`}>
            <ChoiceList choices={choices.map(model => availableSet.has(model) ? model : [model, `${model} (no longer available)`])}
              selected={selected} onToggle={model => changeModels(brand, toggle(selected, model))} />
            {choices.length > 0 && <div className="inventory-actions">
              <button type="button" onClick={() => changeModels(brand)} disabled={!custom}>Include all models</button>
              <button type="button" onClick={() => changeModels(brand, [])} disabled={custom && !selected.length}>Clear models</button>
            </div>}
          </div>
        </details>;
      })}
    </fieldset>}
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

function DeliverySwitch({ enabled, onChange, disabled }: {
  enabled: boolean; onChange: (enabled: boolean) => void; disabled?: boolean;
}) {
  return <label className="inventory-switch">
    Scheduled delivery
    <input type="checkbox" role="switch" checked={enabled} disabled={disabled}
      onChange={event => onChange(event.target.checked)} />
  </label>;
}

function DeliveryEditor({ delivery, options, onChange }: {
  delivery: Delivery;
  options: Configuration["options"]["recipients"];
  onChange: (delivery: Delivery) => void;
}) {
  const [selected, select] = useState("");
  const zoneList = useId();
  const emailList = useId();
  const address = selected.trim().toLowerCase();
  const eligible = options.some(user => user.email === address);
  const added = delivery.recipients.includes(address);
  const addRecipient = () => {
    if (!eligible || added || delivery.recipients.length >= 25) return;
    onChange({ ...delivery, recipients: [...delivery.recipients, address] });
    select("");
  };
  return <>
    <DeliverySwitch enabled={delivery.enabled} onChange={enabled => onChange({ ...delivery, enabled })} />
    <fieldset>
      <legend>Recipients</legend>
      {delivery.recipients.length > 0 && <ul className="inventory-recipients">
        {delivery.recipients.map(email => <li key={email}>
          <span>{email}</span><button type="button" aria-label={`Remove ${email}`}
            onClick={() => onChange({ ...delivery, recipients: delivery.recipients.filter(value => value !== email) })}>Remove</button>
        </li>)}
      </ul>}
      <div className="inventory-recipient-row">
        <input type="email" aria-label="Recipient email" autoComplete="off" list={emailList}
          placeholder="Enter or choose an email" value={selected} onChange={event => select(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addRecipient(); } }} />
        <datalist id={emailList}>
          {options.filter(user => !delivery.recipients.includes(user.email)).map(user =>
            <option key={user.email} value={user.email}>{user.name}</option>)}
        </datalist>
        <button type="button" disabled={!eligible || added || delivery.recipients.length >= 25} onClick={addRecipient}>Add email</button>
      </div>
      <p className="inventory-hint" aria-live="polite">{delivery.recipients.length >= 25 ? "You can add up to 25 recipients."
        : added ? "This email is already on the list."
        : !options.length ? "No verified organisation users have access to this report."
        : address && !eligible ? "Choose a verified organisation user with report access."
        : "Select Add email for each recipient, then save your email settings."}</p>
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

export function ScheduledInventoryReport({ view: initialView }: { view: "report" | "delivery" }) {
  const [view, setView] = useState(initialView);
  const editor = useRef<HTMLFieldSetElement>(null);
  useEffect(() => {
    if (view === "delivery" && initialView === "report") editor.current?.querySelector<HTMLInputElement>('input[type="email"]')?.focus();
  }, [view, initialView]);
  const title = view === "delivery" ? "Inventory report email" : "Scheduled inventory report";
  const heading = useId();
  const [config, setConfig] = useState<Configuration | null>(null);
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [emailStatus, setEmailStatus] = useState("");
  const [emailError, setEmailError] = useState("");
  const emailList = useId();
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

  async function sendNow(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !config) return;
    const recipient = email.trim().toLowerCase();
    setEmailStatus("");
    setEmailError("");
    if (!config.options.recipients.some(user => user.email === recipient)) {
      setEmailError("Choose a verified organisation user with access to this report.");
      return;
    }
    setBusy(true);
    try {
      await inventoryRequest({ method: "POST", body: JSON.stringify({
        format: "email", email: recipient, revision: config.settings.revision, requestId: crypto.randomUUID(),
      }) }, true);
      setEmailStatus("Report sent to " + recipient + ".");
      setEmail("");
    } catch (failure) {
      setEmailError(failure instanceof TypeError ? "Delivery unconfirmed. Check your mailbox before resending." : (failure as Error).message);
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
  const toggleSchedule = (enabled: boolean) => {
    const edited = JSON.stringify(delivery) !== JSON.stringify(savedDelivery);
    if (edited || (enabled && (!savedDelivery.recipients.length || missingRecipients))) {
      changeDelivery({ ...delivery, enabled });
      setView("delivery");
      setStatus(edited ? "Review your changes and save email settings to apply them." : "Add an eligible recipient and save email settings to turn on delivery.");
      return;
    }
    void save({ delivery: { ...savedDelivery, enabled } }, enabled ? "Scheduled delivery is on." : "Scheduled delivery is off.");
  };
  const lastDelivery = config.lastDelivery;
  const eligibleCount = savedDelivery.recipients.filter(email => config.options.recipients.some(user => user.email === email)).length;
  const missingRecipients = eligibleCount < savedDelivery.recipients.length;
  const deliveryStatus = savedDelivery.enabled ? (eligibleCount ? "Scheduled" : "Needs eligible recipient") : "Paused";
  const lastDeliveryLabel = lastDelivery?.status === "sending" ? "Delivery unconfirmed"
    : lastDelivery?.status === "failed" ? "Failed" : "Sent";
  return <section id="scheduled-inventory-report" className="inventory-cards" aria-labelledby={heading}>
    <div className="inventory-card">
      {initialView === "report" && <div className="inventory-actions">
        <button type="button" disabled={busy} aria-pressed={view === "report"} onClick={() => setView("report")}>Report contents</button>
        <button type="button" disabled={busy} aria-pressed={view === "delivery"} onClick={() => setView("delivery")}>Email &amp; schedule</button>
      </div>}
      <div className="inventory-card-heading">
        <h2 id={heading}>{title}</h2>
        <p>{view === "delivery" ? "Choose who receives the Excel attachment and when it goes out." : "Choose which assets and columns go into the Excel attachment."}</p>
      </div>
      {view === "delivery" ? <form onSubmit={event => { event.preventDefault(); void save({ delivery }, "Email settings saved."); }}>
        <fieldset ref={editor} className="inventory-editor" disabled={busy} aria-label="Email settings">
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
      {view === "report" && <DeliverySwitch enabled={savedDelivery.enabled} disabled={busy} onChange={toggleSchedule} />}
      {!savedDelivery.enabled && !savedDelivery.recipients.length &&
        <p className="inventory-hint">Delivery starts off. Add a recipient in email settings, turn on scheduled delivery and save.</p>}
      <dl>
        <dt>Schedule</dt><dd>{scheduleText(savedDelivery)}</dd>
        <dt>Recipients</dt><dd>{choicesText(savedDelivery.recipients)}</dd>
        <dt>Attachment</dt><dd>Inventory report (.xlsx)</dd>
        <dt>Included statuses</dt><dd>{choicesText(config.settings.report.statuses)}</dd>
        <dt>Last scheduled delivery</dt><dd>{lastDelivery ? `${lastDeliveryLabel} · ${new Date(lastDelivery.at).toLocaleString()}` : "No delivery recorded"}</dd>
      </dl>
      <p className="inventory-hint">The report uses inventory as of the time it runs.</p>
      {missingRecipients && <p className="inventory-hint">Some saved recipients are no longer eligible. Update them in email settings.</p>}
      <div className="inventory-actions">
        {view === "delivery" ? (initialView === "report" ? <button type="button" onClick={() => setView("report")}>Manage report contents</button> : <Link href="/reports/scheduled">Manage report contents</Link>) :
          <button type="button" disabled={busy} onClick={() => setView("delivery")}>Edit email settings</button>}
      </div>
      <form className="inventory-send" onSubmit={sendNow}>
        <h3>Send a copy now</h3>
        <p className="inventory-hint">Send the saved report once, even while scheduled delivery is off.</p>
        <label className="inventory-field">Recipient email
          <input type="email" list={emailList} required disabled={busy} autoComplete="off"
            placeholder="Enter or choose an email" value={email}
            onChange={event => { setEmail(event.target.value); setEmailStatus(""); setEmailError(""); }} />
        </label>
        <datalist id={emailList}>{config.options.recipients.map(user =>
          <option key={user.email} value={user.email}>{user.name}</option>)}</datalist>
        <p className="inventory-hint">{config.options.recipients.length
          ? "Only verified organisation users with report access can receive a copy."
          : "No verified organisation users have access to this report."}</p>
        <button type="submit" className="primary" disabled={busy || !email.trim() || !config.options.recipients.length}>Send now</button>
        {emailStatus && <p role="status">{emailStatus}</p>}
        {emailError && <p role="alert">{emailError}</p>}
      </form>
    </section>
    {view === "report" && sheets && <section className="inventory-card inventory-preview"><WorkbookPreview sheets={sheets} /></section>}
  </section>;
}
