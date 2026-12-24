"use client";
import { useEffect, useId, useState } from "react";
import { AlertTriangle, Plus, X } from "lucide-react";
import { yearsOld, type AssetWarning, type StorageDisk } from "@/lib/assets/desktop-register";
import { assetStatusDescriptions, canMoveDecommissionedToRetired, decommissionRetirementDeadline } from "@/lib/assets/asset-status";

export function AssetStatusField({ status, canRetire }: { status?: string; canRetire: boolean }) {
  const [selected, setSelected] = useState(status || "Available");
  const canReverse = canRetire && canMoveDecommissionedToRetired(status);
  const locked = status && ["Assigned", "Retired", "Decommissioned", "Disposed"].includes(status);
  const choices = canReverse ? ["Decommissioned", "Retired"] : ["Available", "Reserved", "In Repair", "Lost", "Stolen"];
  if (!canReverse && canRetire && (!status || status === "Available")) choices.push("Retired");
  const helpId = useId();
  return (
    <label className="field">
      <span id={`${helpId}-label`}>Status</span>
      {locked && !canReverse ? (
        <input name="status" value={status} readOnly aria-labelledby={`${helpId}-label`} aria-describedby={helpId} />
      ) : (
        <select name="status" value={selected} onChange={event => setSelected(event.target.value)} aria-labelledby={`${helpId}-label`} aria-describedby={helpId}>
          {choices.map(value => <option key={value} value={value}>{value === "Available" ? "Instock" : value}</option>)}
        </select>
      )}
      <small id={helpId}>
        {assetStatusDescriptions[selected]}
        {canReverse && ` You can move this device to Retired through ${decommissionRetirementDeadline}.`}
      </small>
    </label>
  );
}

export function AssetWarnings({ warnings = [] }: { warnings?: AssetWarning[] }) {
  if (!warnings.length) return null;
  const message = warnings.map(w => w.message).join("\n");
  return <span className="asset-data-warning" tabIndex={0} title={message} aria-label={`Needs review: ${message}`}><AlertTriangle size={15} aria-hidden="true" /><span className="asset-warning-tooltip">{warnings.map((w,i) => <span key={i}>{w.message}</span>)}</span></span>;
}

export function AssetAge({ start, initial = "Unknown" }: { start: string; initial?: string }) {
  const [label, setLabel] = useState(initial);
  useEffect(() => { const update = () => setLabel(yearsOld(start)); update(); const timer = setInterval(update, 60000); return () => clearInterval(timer); }, [start]);
  return <>{label}</>;
}

export function DiskEditor({ disks, known, change }: { disks: StorageDisk[]; known: boolean; change: (disks: StorageDisk[], known: boolean) => void }) {
  const id = useId();
  const update = (index: number, field: keyof StorageDisk, value: string) => change(disks.map((disk,i) => i === index ? {...disk,[field]:value} as StorageDisk : disk),true);
  return <fieldset className="disk-editor"><legend>Storage disks</legend>
    <label><input type="checkbox" checked={known && !disks.length} onChange={e => change([],e.target.checked)} />Confirmed no disks installed</label>
    {!known && !disks.length && <small>Storage is unknown. Add disks or confirm no disks.</small>}
    {disks.map((disk,index) => <div className="disk-entry" key={index}>
      <label htmlFor={`${id}-${index}-capacity`}>Disk {index+1} capacity<input id={`${id}-${index}-capacity`} value={disk.capacity} placeholder="e.g. 500 GB or 1 TB" onChange={e=>update(index,"capacity",e.target.value)} /></label>
      <label htmlFor={`${id}-${index}-type`}>Technology<select id={`${id}-${index}-type`} value={disk.technology} onChange={e=>update(index,"technology",e.target.value)}>{["Unknown","SSD","HDD"].map(t=><option key={t}>{t}</option>)}</select></label>
      <label htmlFor={`${id}-${index}-notes`}>Notes<input id={`${id}-${index}-notes`} value={disk.notes} maxLength={2000} onChange={e=>update(index,"notes",e.target.value)} /></label>
      <button type="button" aria-label={`Remove disk ${index+1}`} onClick={()=>change(disks.filter((_,i)=>i!==index),false)}><X size={16}/></button>
    </div>)}
    <button type="button" disabled={disks.length>=32} onClick={()=>change([...disks,{capacity:"",technology:"Unknown",notes:""}],true)}><Plus size={16}/>Add disk</button>
  </fieldset>;
}
