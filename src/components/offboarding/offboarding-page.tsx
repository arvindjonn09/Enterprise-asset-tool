'use client';
import { usePriorityFilter } from '../dashboard/use-priority-filter';
import '../assets/assets-page.css';
import '../onboarding/onboarding-page.css';
import './offboarding-page.css';
import { useCallback, useEffect, useState, useRef, type FormEvent } from 'react';
import { AppSidebarNav } from '@/components/navigation/app-sidebar-nav';
import { SidebarProfile } from "../profile/sidebar-profile";
import { AppMobileNav } from '@/components/navigation/app-mobile-nav';
import { ProductBrand } from '@/components/shared/product-brand';
import { Combobox } from '@/components/shared/combobox';
import { WorkspaceTopbar } from '@/components/navigation/workspace-topbar';
import { RefreshCw } from 'lucide-react';
import type { listOffboarding, OffboardingData, ReturnItem } from '@/lib/offboarding/offboarding';
type Payload=ReturnType<typeof listOffboarding>;
type RequestItem=Payload['requests'][number];
const labels:Record<string,string>={employeeName:'Employee name',employeeEmail:'Employee email',hrName:'HR contact',hrEmail:'HR email',managerName:'Reporting manager',managerEmail:'Reporting manager email',location:'Location',endDetails:'Original departure date, time and timezone',workArrangement:'Work arrangement'};
const listText=(items:Array<string|false>)=>new Intl.ListFormat('en',{type:'conjunction'}).format(items.filter((item):item is string=>Boolean(item)));
const validEmail=(value:string)=>/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value||'');
// These mirror the server checks in lib/offboarding/offboarding.ts so a blocked action says why before it is clicked.
function instructionsBlock(item:RequestItem,returnLocations:Payload['returnLocations']) {
  const missing=listText([!validEmail(item.data.employeeEmail)&&'a valid employee email',!item.endDate&&'the last working date',!item.data.location&&'the employee location']);
  if(missing) return `Add ${missing} before sending return instructions.`;
  const destination=returnLocations.find(location=>location.location===item.data.location);
  return !destination?.address||!destination.link||destination.isDraft?`Confirm a return address and location link for ${item.data.location} under Return locations before sending instructions.`:'';
}
function completeBlock(item:RequestItem) {
  const missing=listText([!item.employeeId&&'match the request to an employee',!item.data.employeeName&&'add the employee name',!item.endDate&&'add the last working date',!validEmail(item.data.hrEmail)&&'add a valid HR email',!validEmail(item.data.managerEmail)&&'add a valid manager email']);
  return missing?`Before completing: ${missing}. HR and the manager receive the receipt.`:'';
}
export function OffboardingPage({workspaceName,isAdmin,canViewFinancials,canManage}:{workspaceName:string;isAdmin:boolean;canViewFinancials:boolean;canManage:boolean}) {
  const [data,setData]=useState<Payload|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[selected,setSelected]=useState(''),[editing,setEditing]=useState(false),[adding,setAdding]=useState(false),[tab,setTab]=useState('received');
  const priority = usePriorityFilter("offboarding", data);
  const visibleRequests = data?.requests.filter(item => priority.active ? priority.matches(item.id) : item.status === tab) || [];
  const load=useCallback(async()=>{try{const response=await fetch('/api/offboarding',{cache:'no-store'});const result=await response.json();if(!response.ok)throw new Error(result.error);setData(result);setError('');}catch(e){setError(e instanceof Error?e.message:'Unable to load offboarding.');}},[]);
  // Initial API synchronization follows the existing onboarding polling pattern.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(()=>{void load();const timer=setInterval(()=>void load(),60000);return()=>clearInterval(timer);},[load]);
  async function post(body:Record<string,unknown>) {setBusy(true);setError('');try{const response=await fetch('/api/offboarding',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const result=await response.json();if(!response.ok)throw new Error(result.error);setNotice(['complete','returned','instructions'].includes(String(body.action))?'Saved. Email queued for delivery.':'Saved.');await load();return true;}catch(e){setError(e instanceof Error?e.message:'Unable to save.');return false;}finally{setBusy(false);}}
  const active=data?.requests.find(item=>item.id===selected);
  const dialog=useRef<HTMLElement>(null);
  useEffect(()=>{
    if(!adding&&!selected)return;
    const previous=document.activeElement as HTMLElement|null;
    dialog.current?.querySelector<HTMLElement>('button,input,select,textarea')?.focus();
    function keyboard(event:KeyboardEvent){
      if(event.key==='Escape'&&!busy){setAdding(false);setSelected('');setEditing(false);}
      if(event.key!=='Tab')return;
      const controls=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,a[href]')||[]);
      const first=controls[0],last=controls[controls.length-1];
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
    }
    document.addEventListener('keydown',keyboard);
    return()=>{document.removeEventListener('keydown',keyboard);previous?.focus();};
  },[adding,selected,busy]);

  return <main className="app-shell asset-shell"><aside className="sidebar"><ProductBrand/><AppSidebarNav isAdmin={isAdmin} canViewFinancials={canViewFinancials}/><SidebarProfile /></aside><section className="content-area asset-content"><WorkspaceTopbar workspaceName={workspaceName} actions={<button type="button" disabled={busy} onClick={()=>void load()}><RefreshCw size={16} aria-hidden="true"/>Refresh</button>}/><section className="onboarding offboarding"><header className="onboarding-heading"><div><span className="eyebrow">People operations</span><h1>Offboarding</h1><p>Collect company items, record exceptions and keep HR informed.</p></div><div><button className="primary" disabled={!canManage||busy} onClick={()=>setAdding(true)}>Add request</button></div></header>
    {error&&<p className="public-error" role="alert">{error}</p>}{notice&&<div className="notice" role="status">{notice}<button type="button" aria-label="Dismiss" onClick={()=>setNotice('')}>×</button></div>}
    <p>Mailbox: <strong>{data?.mailbox || 'Offboarding mailbox'}</strong> · {data?.mailboxConfigured?'Automatic intake configured':'Automatic intake needs Microsoft 365 setup'}</p>
    {!priority.active&&<div className="onboarding-summary">{[['received','Open requests'],['holding','Holding'],['completed','Completed']].map(([value,label])=><button key={value} aria-pressed={tab===value} onClick={()=>setTab(value)}><strong>{data?.requests.filter(item=>item.status===value).length || 0}</strong><span>{label}</span></button>)}</div>}
    <p>Amber reminders start five business days before departure (Monday–Friday). IT sends the return instructions.</p>
    {priority.banner}
    {!data?<p>Loading…</p>:<div className="onboarding-table">{visibleRequests.map(item=><button className="offboarding-row" key={item.id} onClick={()=>{setSelected(item.id);setEditing(false);}}><span><strong>{item.data.employeeName || 'Needs employee details'}</strong><small>{item.ticketNumber} · {item.data.location || 'Location missing'}</small></span><span>{item.endDate || 'Departure date missing'}{item.reminderDue&&<small className="offboarding-amber">Send return instructions</small>}</span><span>{item.status==='holding'?item.items.filter(device=>!device.returnedAt).map(device=>`${device.assetTag}: ${device.remarks}`).join(' · '):`${item.items.length} assigned items`}</span></button>)}{!priority.active&&!visibleRequests.length&&<p className="offboarding-empty">No {tab==='received'?'open':tab} requests.</p>}</div>}
    {canManage&&data&&<details className="return-settings"><summary>Return locations — addresses, links and facilities contacts</summary><a href="/admin">Open location administration</a><p>Manage locations in Administration → Organisation lists → Locations. Return instructions require a confirmed address and location link.</p>{data.locations.map(location=>{const current=data.returnLocations.find(item=>item.location===location);return <form key={location} onSubmit={e=>{e.preventDefault();void post({action:'location',location,...Object.fromEntries(new FormData(e.currentTarget))});}}><h3>{location}</h3><label>Postal / IT desk address<textarea name="address" defaultValue={current?.address}/></label><label>Location link<input name="link" type="url" defaultValue={current?.link}/></label><label>Facilities email<input name="facilitiesEmail" type="email" defaultValue={current?.facilitiesEmail}/></label><label><input name="isDraft" type="checkbox" defaultChecked={!!current?.isDraft}/>Draft address — confirm before sending</label><button disabled={busy}>Save location</button></form>;})}{!data.locations.length&&<p>Add locations in organisation settings first.</p>}</details>}
    </section></section><AppMobileNav isAdmin={isAdmin} canViewFinancials={canViewFinancials}/>
    {data&&(adding||active)&&<div className="backdrop"><section ref={dialog} className="dialog onboarding-detail offboarding-dialog" role="dialog" aria-modal="true" aria-labelledby="offboarding-title"><header><h2 id="offboarding-title">{adding?'Add offboarding request':active?.data.employeeName || 'Review offboarding'}</h2><button aria-label="Close" disabled={busy} onClick={()=>{setAdding(false);setSelected('');setEditing(false);}}>Close</button></header>{error&&<p className="public-error" role="alert">{error}</p>}
      {adding||editing?<RequestForm key={active?.version || 'new'} item={adding?undefined:active} data={data} busy={busy} save={async body=>{if(await post(body)){setAdding(false);setEditing(false);}}}/>:active&&<><p>Ticket <strong>{active.ticketNumber}</strong> · {active.status}</p><dl>{Object.entries(labels).map(([key,label])=><div key={key}><dt>{label}</dt><dd>{active.data[key as keyof OffboardingData] || 'Missing'}</dd></div>)}<div><dt>Last working date</dt><dd>{active.endDate || 'Missing'}</dd></div></dl>{active.data.sourceText&&<details><summary>Original email</summary><pre className="email-source">{active.data.sourceText}</pre></details>}
      {!active.employeeId&&<p className="offboarding-amber">Review details and match this request to an employee before completing offboarding.</p>}
      {active.status==='received'&&canManage&&<div className="workflow-actions"><button disabled={busy} onClick={()=>setEditing(true)}>Review / edit details</button><button disabled={busy||!!active.instructionsQueuedAt||!!instructionsBlock(active,data.returnLocations)} aria-describedby={!active.instructionsQueuedAt&&instructionsBlock(active,data.returnLocations)?'instructions-blocked':undefined} onClick={()=>void post({action:'instructions',id:active.id,version:active.version})}>{active.instructionsQueuedAt?'Return instructions queued':'Send return instructions'}</button></div>}
      {active.status==='received'&&canManage&&!active.instructionsQueuedAt&&instructionsBlock(active,data.returnLocations)&&<p id="instructions-blocked" className="action-hint">{instructionsBlock(active,data.returnLocations)}</p>}
      <ReceiptForm key={`${active.id}:${active.version}`} item={active} locations={data.locations} busy={busy} canManage={canManage} post={post}/>
      </>}
    </section></div>}
  </main>;
}
function RequestForm({item,data,busy,save}:{item?:RequestItem;data:Payload;busy:boolean;save:(body:Record<string,unknown>)=>Promise<void>}) {
  const [employeeEmail,setEmployeeEmail]=useState(item?.data.employeeEmail || '');
  const [employeeName,setEmployeeName]=useState(item?.data.employeeName || '');
  const [employeeId,setEmployeeId]=useState(item?.employeeId || '');
  const employees=data.employees.filter(employee=>employee.email).sort((a,b)=>a.email.localeCompare(b.email));
  function changeEmail(value:string) {
    const email=value.trim();
    const matches=employees.filter(employee=>employee.email.toLowerCase()===email.toLowerCase());
    const match=matches.length===1?matches[0]:undefined;
    setEmployeeEmail(email);
    setEmployeeId(match?.id || '');
    setEmployeeName(match?.name || '');
  }
  function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const fields=Object.fromEntries(new FormData(e.currentTarget));void save({action:'save',id:item?.id,version:item?.version,...fields});}
  return <form className="offboarding-form" onSubmit={submit}>
    <div className="combobox-field"><span>Employee email</span><Combobox name="employeeEmail" type="email" label="Employee email" placeholder="Start typing a name or paste an employee email" value={employeeEmail} onChange={changeEmail}
      options={employees.map(employee=>({id:employee.id,label:employee.email,detail:employee.name}))} emptyText="No employee with that email. It will be saved as typed."/></div>
    <label>Employee name<input name="employeeName" value={employeeName} onChange={e=>setEmployeeName(e.target.value)}/></label>
    <label className="offboarding-source">HR email content<textarea name="sourceText" rows={7} defaultValue={item?.data.sourceText} placeholder="Paste the email. Save to extract details, then review the request."/></label>
    <label>Ticket number<input name="ticketNumber" defaultValue={item?.ticketNumber} placeholder="Generated automatically if empty"/></label>
    {Object.entries(labels).filter(([key])=>key!=='employeeEmail'&&key!=='employeeName').map(([key,label])=>key==='location'
      // Same location list as every other module, so offboarding cannot fragment location data with free text.
      ?<label key={key}>{label}<select name="location" defaultValue={item?.data.location||''}><option value="">{data.locations.length?'Select location':'Add locations in Administration'}</option>{item?.data.location&&!data.locations.includes(item.data.location)&&<option>{item.data.location}</option>}{data.locations.map(location=><option key={location}>{location}</option>)}</select></label>
      :<label key={key}>{label}<input name={key} type={key.endsWith('Email')?'email':'text'} defaultValue={item?.data[key as keyof OffboardingData]}/></label>)}
    <label>Last working date<input name="endDate" type="date" defaultValue={item?.endDate}/></label>
    <label>Match employee<select name="employeeId" value={employeeId} onChange={e=>{
      const employee=data.employees.find(employee=>employee.id===e.target.value);
      setEmployeeId(employee?.id || '');
      if(employee){setEmployeeEmail(employee.email);setEmployeeName(employee.name);}
    }}><option value="">Match by exact employee email</option>{data.employees.map(employee=><option key={employee.id} value={employee.id}>{employee.email || 'No email'} — {employee.name}</option>)}</select></label>
    <p>Check HR and manager emails before sending. Saving intake does not change inventory.</p><button className="primary" disabled={busy}>Save request</button>
  </form>;
}
function ReceiptForm({item,locations,busy,canManage,post}:{item:RequestItem;locations:string[];busy:boolean;canManage:boolean;post:(body:Record<string,unknown>)=>Promise<boolean>}) {
  const [values,setValues]=useState<Record<string,{received:string;remarks:string;returnedLocation:string;condition:string}>>(()=>Object.fromEntries(item.items.map(device=>[device.allocationId,{received:device.returnedAt?'yes':'',remarks:device.remarks,returnedLocation:device.returnedLocation,condition:'Good'}])));
  const set=(id:string,key:string,value:string)=>setValues(current=>({...current,[id]:{...current[id],[key]:value}}));
  const decision=(device:ReturnItem)=>({allocationId:device.allocationId,received:values[device.allocationId].received==='yes',remarks:values[device.allocationId].remarks,returnedLocation:values[device.allocationId].returnedLocation,condition:values[device.allocationId].condition});
  return <form onSubmit={e=>{e.preventDefault();void post({action:'complete',id:item.id,version:item.version,items:item.items.filter(device=>!device.returnedAt).map(decision)});}}><h3>{item.status==='holding'?'Holding — outstanding items':'Assigned items'}</h3>{item.items.map(device=>{const value=values[device.allocationId];return <fieldset className="return-device" key={device.allocationId} disabled={busy||!canManage||!!device.returnedAt}><legend>{device.assetTag} · {device.serialNumber || 'No serial number'}</legend>{device.returnedAt?<p>Received at {device.returnedLocation} · {device.returnedAt}<br/>Remarks: {device.remarks || 'None'}</p>:<><label>Received?<select required value={value.received} onChange={e=>set(device.allocationId,'received',e.target.value)}><option value="">Choose Yes or No</option><option value="yes">Yes</option>{item.status!=='holding'&&<option value="no">No</option>}</select></label>{value.received==='yes'&&<><label>IT receiving location<select required value={value.returnedLocation} onChange={e=>set(device.allocationId,'returnedLocation',e.target.value)}><option value="">Select location</option>{locations.map(location=><option key={location}>{location}</option>)}</select></label><label>Condition<select value={value.condition} onChange={e=>set(device.allocationId,'condition',e.target.value)}>{['New','Good','Fair','Damaged','Unusable'].map(condition=><option key={condition}>{condition}</option>)}</select></label><p>Returned devices become Available at this location.</p></>}<label>Remarks {value.received==='no'?'(required)':''}<textarea required={value.received==='no'} maxLength={2000} value={value.remarks} onChange={e=>set(device.allocationId,'remarks',e.target.value)}/></label>{item.status==='holding'&&<button type="button" disabled={value.received!=='yes'||!value.returnedLocation} onClick={()=>void post({action:'returned',id:item.id,version:item.version,allocationId:device.allocationId,items:[decision(device)]})}>Mark returned & notify HR / manager</button>}</>}</fieldset>;})}{!item.items.length&&<p>No assigned items found.</p>}{item.status==='received'&&canManage&&<><p>Completing offboarding marks the employee inactive. Missing items stay in Holding, and HR and the manager receive a receipt.</p><button className="primary" disabled={busy||!!completeBlock(item)} aria-describedby={completeBlock(item)?'complete-blocked':undefined}>Complete offboarding</button>{completeBlock(item)&&<p id="complete-blocked" className="action-hint">{completeBlock(item)}</p>}</>}</form>;
}
