"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, EyeOff, GripVertical, RotateCcw } from "lucide-react";
import type { OverviewData, Scope } from "@/lib/dashboard/location-summary";
import { buildUserPriorities, priorityHref, priorityPeriods, totalPriorities, type PriorityCounts, type PriorityPeriod, type PriorityRecord, type UserPriorities } from "@/lib/dashboard/user-priorities";
import { CountryOverview } from "./country-overview";
import { WorkforceOverview } from "./workforce-overview";

const priorityDateFormat = new Intl.DateTimeFormat("en-AU", { dateStyle: "medium", timeZone: "UTC" });
function PriorityDate({ value }: { value: string }) {
  return <time dateTime={value}>{priorityDateFormat.format(new Date(`${value}T00:00:00Z`))}</time>;
}

function Figures({ counts, work, scope, period, column }: { counts: PriorityCounts; work: PriorityRecord["key"]; scope: Scope; period: PriorityPeriod; column: string }) {
  const href = (status: keyof PriorityCounts) => priorityHref(work, scope, period, status, column);
  const label = (status: keyof PriorityCounts) => `${counts[status]} ${status} ${work} requests, ${column || scope.site || scope.area || scope.country || scope.region || "all regions"}, ${period}`;
  return <div className="eo-priority-figures"><strong><Link href={href("due")} aria-label={label("due")}>{counts.due.toLocaleString()} <small>due</small></Link></strong><Link className="eo-pill eo-pill-warn" href={href("overdue")} aria-label={label("overdue")}>{counts.overdue.toLocaleString()} overdue</Link></div>;
}

function PrioritiesPanel({ scope }: { scope: Scope }) {
  const [period, setPeriod] = useState<PriorityPeriod>("week");
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ query: string; data: UserPriorities } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [finished, setFinished] = useState<string | null>(null);
  const inFlight = useRef(false);
  const query = new URLSearchParams({ ...scope, period }).toString();
  const [request, setRequest] = useState({ query, generation: 0 });
  // A → B → A is a new request too, even when B has not finished.
  if (request.query !== query) setRequest({ query, generation: request.generation + 1 });
  const scopeKey = `${query}&generation=${request.generation}`;
  const requestKey = `${scopeKey}&refresh=${refresh}`;
  const busy = finished !== requestKey;
  const error = failure === requestKey;
  // Keep links focused during background refresh; hide figures when scope changes.
  const data = result?.data || buildUserPriorities([], [], period, new Date().toISOString().slice(0, 10));
  const current = result?.query === scopeKey && !error;
  useEffect(() => {
    const controller = new AbortController();
    inFlight.current = true;
    fetch(`/api/overview/users/priorities?${query}`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Unable to load priorities");
        const data: UserPriorities = await response.json();
        if (!controller.signal.aborted) { setResult({ query: scopeKey, data }); setFailure(null); setFinished(requestKey); }
      })
      .catch(() => { if (!controller.signal.aborted) { setFailure(requestKey); setFinished(requestKey); } })
      .finally(() => { if (!controller.signal.aborted) inFlight.current = false; });
    return () => { controller.abort(); inFlight.current = false; };
  }, [query, requestKey, scopeKey]);
  useEffect(() => {
    const refreshIfVisible = () => { if (document.visibilityState === "visible") setRefresh(value => value + 1); };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) refreshIfVisible(); };
    window.addEventListener("focus", refreshIfVisible);
    window.addEventListener("popstate", refreshIfVisible);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", refreshIfVisible);
    const timer = window.setInterval(() => { if (!inFlight.current) refreshIfVisible(); }, 30_000);
    return () => {
      window.removeEventListener("focus", refreshIfVisible);
      window.removeEventListener("popstate", refreshIfVisible);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", refreshIfVisible);
      window.clearInterval(timer);
    };
  }, []);
  const total = totalPriorities(data.rows.flatMap(row => Object.values(row.byRegion)));
  const scopeName = scope.site || scope.area || scope.country || scope.region;
  return <div className="eo-panel">
        <header><div><h3>Onboarding &amp; offboarding</h3><p>Scheduled work by {scope.region ? "country" : "region"}. {current && <>Due through <PriorityDate value={data.dueThrough} />.</>}</p></div>
          <div className="eo-tabs" role="group" aria-label="Priority period">{(Object.keys(priorityPeriods) as PriorityPeriod[]).map(value => <button key={value} type="button" aria-pressed={period === value} onClick={() => setPeriod(value)}>{value.charAt(0).toUpperCase() + value.slice(1)}</button>)}</div>
        </header>
        {current && <div className="eo-journeys">{data.rows.map(row=>{
          const counts=totalPriorities(Object.values(row.byRegion));
          return <article key={row.key}><h4>{row.label}</h4>
            <Link href={priorityHref(row.key,scope,period,"due","")}><strong>{counts.due.toLocaleString()}</strong>Due in window</Link>
            <Link href={priorityHref(row.key,scope,period,"overdue","")}><strong>{counts.overdue.toLocaleString()}</strong>Overdue</Link>
          </article>;
        })}</div>}
        <div className="eo-location-table-wrap">
          <table className="eo-location-table eo-priority-table" aria-label="Onboarding and offboarding priorities" aria-busy={busy}>
            <thead><tr><th scope="col">Work</th><th scope="col">All{scopeName ? ` ${scopeName}` : " regions"}</th>{data.regions.map(region => <th key={region} scope="col">{region}</th>)}</tr></thead>
            <tbody>{data.rows.map(row => <tr key={row.key}><th scope="row"><Link href={row.href}>{row.label}</Link></th>{[totalPriorities(Object.values(row.byRegion)), ...data.regions.map(region => row.byRegion[region])].map((counts, index) => <td key={index}><div className={current ? undefined : "eo-priority-placeholder"} aria-hidden={!current}><Figures counts={counts} work={row.key} scope={scope} period={period} column={index ? data.regions[index - 1] : ""} /></div></td>)}</tr>)}</tbody>
          </table>
        </div>
        <div className="eo-priority-status" aria-live="polite">
          {error ? <p className="eo-empty">Priorities could not be loaded. <button type="button" onClick={() => setRefresh(value => value + 1)}>Refresh</button></p> : !current ? <p className="eo-empty">Loading priorities…</p> : <>
            {!total.due && !total.overdue && <p className="eo-empty">No due or overdue work in this period.</p>}
            {data.rows.map(row => row.nextAfterPeriod && <p key={row.key} className="eo-empty">Next {row.label.toLowerCase()} after this period is <PriorityDate value={row.nextAfterPeriod} />.</p>)}
            {data.rows.map(row => row.undated > 0 && <p key={row.key} className="eo-empty">{row.undated.toLocaleString()} {row.label.toLowerCase()} {row.undated === 1 ? "request needs" : "requests need"} a {row.key === "onboarding" ? "joining" : "leaving"} date.</p>)}
          </>}
        </div>
      </div>;
}

const sectionNames = { priorities: "Top priorities", workforce: "Workforce overview", access: "Device coverage & access" } as const;
type UserSection = keyof typeof sectionNames;
type UserLayout = { order: UserSection[]; hidden: UserSection[] };
const defaultLayout: UserLayout = { order: ["priorities", "workforce", "access"], hidden: [] };
const layoutKey = "igt-home-user-layout-v1";
function isSection(value: unknown): value is UserSection { return typeof value === "string" && Object.hasOwn(sectionNames, value); }
function isLayout(value: unknown): value is UserLayout {
  if (!value || typeof value !== "object") return false;
  const layout = value as Record<string, unknown>;
  return Array.isArray(layout.order) && layout.order.length === 3 && layout.order.every(isSection) && new Set(layout.order).size === 3
    && Array.isArray(layout.hidden) && layout.hidden.every(isSection) && new Set(layout.hidden).size === layout.hidden.length;
}

export function UserOverview({ data, scope, customising, onDone, onScope }: { onScope:(next: Scope)=>void; data: OverviewData; scope: Scope; customising: boolean; onDone: () => void }) {
  const [layout, setLayout] = useState<UserLayout>(defaultLayout);
  const [dragging, setDragging] = useState<UserSection | null>(null);
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => { try { const saved: unknown = JSON.parse(localStorage.getItem(layoutKey) || "null"); if (isLayout(saved)) setLayout(saved); } catch {} }, 0);
    return () => clearTimeout(timer);
  }, []);
  const saveLayout = (next: UserLayout) => { setLayout(next); try { localStorage.setItem(layoutKey, JSON.stringify(next)); } catch {} };
  const focusSection = (id: UserSection) => requestAnimationFrame(() => document.getElementById(`eo-user-${id}`)?.focus({ preventScroll: true }));
  const move = (id: UserSection, to: number, focus = false) => {
    const order = layout.order.filter(section => section !== id); order.splice(Math.max(0, Math.min(order.length, to)), 0, id);
    saveLayout({ ...layout, order }); setAnnouncement(`${sectionNames[id]} moved to position ${order.indexOf(id) + 1}.`);
    if (focus) focusSection(id);
  };
  const drop = (event: DragEvent, target: UserSection) => {
    event.preventDefault(); const source = event.dataTransfer.getData("text/x-igt-user-section");
    if (isSection(source) && source !== target) move(source, layout.order.indexOf(target));
    setDragging(null);
  };
  const visible = layout.order.filter(id => !layout.hidden.includes(id));
  const panels: Record<UserSection, ReactNode> = {
    priorities: <PrioritiesPanel scope={scope} />,
    workforce: <WorkforceOverview onScope={onScope} data={data} scope={scope} />,
    access: <><CountryOverview data={data} scope={scope} users onScope={onScope}/><div className="eo-panel"><header><div><h3>Accounts &amp; access</h3><p>M365 users without employee records, leavers still licensed, and employees without M365 accounts.</p></div><nav><Link href="/m365-users">Microsoft 365 users</Link></nav></header><p className="eo-empty">Accounts and access data is not connected yet.</p></div></>,
  };
  return <>
    {customising && <div className="eo-customise" role="region" aria-label="Customise User layout"><p>Drag a User section by its handle, or use the arrows. Your layout is saved in this browser.</p><div>{layout.hidden.map(id => <button key={id} type="button" onClick={() => { saveLayout({ ...layout, hidden: layout.hidden.filter(value => value !== id) }); focusSection(id); }}>Show {sectionNames[id]}</button>)}<button type="button" onClick={() => saveLayout(defaultLayout)}><RotateCcw size={13} />Reset User layout</button><button type="button" onClick={onDone}>Done</button></div></div>}
    {visible.map((id, index) => <section key={id} className={`eo-section${dragging === id ? " eo-dragging" : ""}`} aria-labelledby={`eo-user-${id}`} onDragOver={event => { if (event.dataTransfer.types.includes("text/x-igt-user-section")) event.preventDefault(); }} onDrop={event => drop(event, id)}>
      <div className="eo-section-head">
        <button className="eo-grip" type="button" draggable aria-label={`Drag ${sectionNames[id]}`} onDragStart={event => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/x-igt-user-section", id); setDragging(id); }} onDragEnd={() => setDragging(null)}><GripVertical size={15} /></button>
        <h2 id={`eo-user-${id}`} tabIndex={-1}>{sectionNames[id]}</h2>
        <span className="eo-move"><button type="button" aria-label={`Move ${sectionNames[id]} up`} disabled={index === 0} onClick={() => move(id, layout.order.indexOf(visible[index - 1]), true)}><ArrowUp size={14} /></button><button type="button" aria-label={`Move ${sectionNames[id]} down`} disabled={index === visible.length - 1} onClick={() => move(id, layout.order.indexOf(visible[index + 1]), true)}><ArrowDown size={14} /></button><button type="button" aria-label={`Hide ${sectionNames[id]}`} onClick={() => { saveLayout({ ...layout, hidden: [...layout.hidden, id] }); requestAnimationFrame(() => (document.querySelector<HTMLButtonElement>('[aria-label="Customise User layout"] button') || document.querySelector<HTMLButtonElement>('.eo-header-tools button[aria-expanded]'))?.focus({ preventScroll: true })); }}><EyeOff size={14} />Hide</button></span>
      </div>{panels[id]}
    </section>)}
    {!visible.length && <p className="eo-empty">All User sections are hidden. Use Customise layout to show them again.</p>}
    <p className="eo-wf-announcement" role="status">{announcement}</p>
  </>;
}
