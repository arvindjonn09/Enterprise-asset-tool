"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState, useEffect, type ReactNode } from "react";
import { ArrowLeft, ArrowUpRight, Boxes, ChevronRight, Clock3, History, LayoutDashboard, MapPin, Menu, Plug, Search, Settings, ShieldCheck, Truck, UserCheck, UserMinus, Users, Wallet, X } from "lucide-react";
import { AccessibleDialog } from "@/components/shared/accessible-dialog";
import "./admin-centre.css";

const sections = [
  { id:"overview", title:"Overview", icon:LayoutDashboard, description:"Administration centre", lead:true },
  { id:"users", title:"Users & access", icon:Users, description:"Accounts, roles, passwords and invitations", group:"Access" },
  { id:"settings", title:"Organisation settings", icon:Settings, description:"Reminders, alerts, welcome video and backups", group:"Organisation" },
  { id:"locations", title:"Locations", icon:MapPin, description:"Regions, countries, states and sites", lead:true },
  { id:"lists", title:"Asset configuration", icon:Boxes, description:"Owners, departments, brands, models and approved vendors" },
  { id:"contacts", title:"Contacts & couriers", icon:Truck, description:"Reporting managers, vendor employees and couriers", lead:true },
  { id:"integrations", title:"Microsoft integration", icon:Plug, description:"Microsoft 365, Intune, Teams and Power BI", group:"System" },
  { id:"financials", title:"Financial setup", icon:Wallet, description:"Annual IT budgets, geography and invoice spending" },
  { id:"history", title:"Administration history", icon:History, description:"Latest 100 account and organisation settings changes" },
];

function url(id:string) {
  if (id === "settings" || id === "financials") return "/admin/" + id;
  return id === "overview" ? "/admin" : "/admin?section=" + id;
}

export function useAdminPage(admin:boolean) {
  const path = usePathname();
  const params = useSearchParams();
  const id = path === "/admin" ? params.get("section") : path.split("/").at(-1);
  return sections.find(s => (admin || s.lead) && s.id === id && (path !== "/admin" || url(s.id).startsWith("/admin?"))) || sections[0];
}

export function AdminFrame({ admin, children }: { admin:boolean; children:ReactNode }) {
  const active = useAdminPage(admin);
  const [modal,setModal] = useState("");
  const [query,setQuery] = useState("");
  useEffect(() => {
    if (modal!=="Find a setting") return;
    const frame = requestAnimationFrame(()=>document.getElementById("ac-find")?.focus());
    return ()=>cancelAnimationFrame(frame);
  },[modal]);
  const visible = sections.filter(s => admin || s.lead);
  function search() { setQuery(""); setModal("Find a setting"); }
  useEffect(() => {
    function shortcut(e:KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !document.querySelector('[role="dialog"],dialog[open]')) {
        e.preventDefault();
        search();
      }
    }
    window.addEventListener("keydown",shortcut);
    return () => window.removeEventListener("keydown",shortcut);
  },[]);
  const results = visible.filter(s => (s.title+" "+s.description).toLowerCase().includes(query.trim().toLowerCase()));
  const nav = <nav aria-label="Administration sections" className="ac-nav">
    {visible.map(({id,title,icon:Icon,group}) => <div key={id}>
      {group && <small>{group}</small>}
      <Link href={url(id)} aria-current={active.id===id?"page":undefined} onClick={()=>setModal("")}><Icon/>{title}</Link>
    </div>)}
    <Link href="/assets"><ArrowLeft/>Back to assets</Link>
  </nav>;
  return <div className="ac-frame">
    <aside className="ac-rail"><div className="ac-brand"><ShieldCheck/>Administration</div>{nav}</aside>
    <div className="ac-content">
      <div className="ac-top">
        <button className="ac-menu" aria-label="Open administration menu" onClick={()=>setModal("Administration")}><Menu/></button>
        <Link href="/admin">Administration</Link><ChevronRight/>{active.title}
        <button aria-label="Find a setting" onClick={search}><Search/><span>Find a setting　 Ctrl K</span></button>
      </div>
      {children}
    </div>
    {modal && <AccessibleDialog labelledBy="ac-modal" close={()=>setModal("")} className="ac-panel" backdropClassName="ac-overlay">
      <div className="ac-row"><h2 id="ac-modal">{modal}</h2><button aria-label="Close" onClick={()=>setModal("")}><X/></button></div>
      {modal==="Administration" ? nav : <div className="ac-nav">
        <input id="ac-find" type="search" aria-label="Search administration" placeholder="Search settings or modules" value={query} onChange={e=>setQuery(e.target.value)}/>
        {results.map(s=><Link key={s.id} href={url(s.id)} onClick={()=>setModal("")}><s.icon/><span>{s.title}<small>{s.description}</small></span></Link>)}
        {!results.length && <p>No matching settings.</p>}
      </div>}
    </AccessibleDialog>}
  </div>;
}

export type AdminEvent = {id:string; action:string; actorName:string|null; targetName:string|null; createdAt:string};
type Account = {role:string; status:string; emailVerifiedAt:string|null};

export function accessState(user:Account) {
  if (user.status !== "active") return "inactive";
  return user.emailVerifiedAt ? "active" : "pending";
}

export function AccountStats({users,home=false,onFilter}:{users:Account[]; home?:boolean; onFilter?:(filter:string)=>void}) {
  const active = users.filter(u=>accessState(u)==="active").length;
  const stats = [
    {label:"Total users", count:users.length, icon:Users, filter:""},
    {label:"Active access", count:active, icon:UserCheck, filter:"active"},
    {label:"Pending setup", count:users.filter(u=>accessState(u)==="pending").length, icon:Clock3, filter:"pending"},
    home ? {label:"Administrators",count:users.filter(u=>u.role==="company_admin").length, icon:ShieldCheck,filter:"admins"}
      : {label:"Inactive", count:users.filter(u=>accessState(u)==="inactive").length, icon:UserMinus, filter:"inactive"}
  ];
  return <div className="ac-stats">{stats.map(({label,count,icon:Icon,filter})=>
    <Link key={label} onClick={()=>onFilter?.(filter)} href={url("users")+(filter?"&filter="+filter:"")}>
      <div className="ac-row">{label}<Icon/></div><strong>{count}</strong>
      <progress aria-label={label} value={count} max={users.length||1}/>
    </Link>)}</div>;
}

export function AdminHistory({events,compact=false}:{events:AdminEvent[]; compact?:boolean}) {
  return <section className="ac-card">
    {compact && <div className="ac-row"><h2>Recent activity</h2><Link href={url("history")}>View all</Link></div>}
    {!events.length && <p>No recorded changes.</p>}
    {events.slice(0,compact?3:100).map(event=><div key={event.id} className="ac-event">
      <History/><div><b>{event.action.replaceAll("_"," ").replace(/^user active$/,"user reactivated")}</b>{event.targetName && " · "+event.targetName}
      <small>{event.actorName || "Former user"} · {new Date(event.createdAt).toLocaleString("en-AU")}</small></div>
    </div>)}
  </section>;
}

export function AdminOverview({admin,users,events}:{admin:boolean; users:Account[]|null; events:AdminEvent[]}) {
  const pending = users?.filter(u=>accessState(u)==="pending").length;
  const [sync,setSync] = useState("Checking sync settings…");
  useEffect(()=>{
    if (!admin) return;
    const controller = new AbortController();
    async function loadSync() {
      try {
        const response = await fetch("/api/settings",{cache:"no-store",signal:controller.signal});
        if (!response.ok) throw new Error();
        const {settings} = await response.json();
        setSync(`Directory sync ${settings.microsoftSyncEnabled ? "on" : "off"} · Intune sync ${settings.intuneSyncEnabled ? "on" : "off"}`);
      } catch {
        if (!controller.signal.aborted) setSync("Sync settings unavailable");
      }
    }
    void loadSync();
    return ()=>controller.abort();
  },[admin]);
  return <>
    {admin && users && <AccountStats users={users} home/>}
    <div className={admin?"ac-split":""}>
      <section><h2>Administration modules</h2>
        <div className="ac-modules">{sections.slice(1).filter(s=>admin||s.lead).map(({id,title,icon:Icon,description})=>
          <Link key={id} href={url(id)}><div className="ac-row"><Icon/><ArrowUpRight/></div><h3>{title}</h3><p>{description}</p></Link>)}
        </div>
      </section>
      {admin && users && <div>
        <section className="ac-card"><h2>Needs attention</h2>
          {pending ? <Link className="ac-event" href={url("users")+"&filter=pending"}><Clock3/>{pending} pending setup<ChevronRight/></Link> : <p>No accounts awaiting setup.</p>}
          <Link className="ac-event" href={url("integrations")}><Plug/><span>Microsoft integration<small>{sync}</small></span><ChevronRight/></Link>
        </section>
        <AdminHistory events={events} compact/>
      </div>}
    </div>
  </>;
}
