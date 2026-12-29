"use client";

import { useState } from "react";
import { Combobox } from "@/components/shared/combobox";
import { contractorManagerOptional } from "@/lib/assets/contractor-manager";

type Manager = { id: string; fullName: string; email: string; department: string; location: string };
type Person = { id: string; fullName: string; workEmail: string; status: string; location: string };

// Contractors without a saved manager may be added without one until the cut-off date.
export const contractorManagerIsOptional = (employmentType?: string, savedManagerId?: string) =>
  employmentType === "Contractor" && !savedManagerId && contractorManagerOptional();

// One type-ahead box (shared Combobox) over existing reporting managers plus any active employee with an
// email; choosing an employee ("employee:<id>") makes them a reporting manager when the form is saved.
export function ReportingManagerPicker({ managers, people = [], selfId = "", initialId = "", canAdd, context = "employee", employmentType }: { managers: Manager[]; people?: Person[]; selfId?: string; initialId?: string; canAdd: boolean; context?: "employee" | "dispatch"; employmentType?: string }) {
  const optional = context === "employee" && contractorManagerIsOptional(employmentType, initialId);
  const [adding, setAdding] = useState(false);
  const managerEmails = new Set(managers.map(item => item.email.toLowerCase()));
  const options = [
    ...managers.map(item => ({ id: item.id, label: [item.fullName, item.email, item.department, item.location].filter(Boolean).join(" · ") })),
    ...(canAdd ? people : []).filter(item => item.id !== selfId && item.workEmail && (item.status === "Active" || item.status === "On Leave") && !managerEmails.has(item.workEmail.toLowerCase()))
      .map(item => ({ id: `employee:${item.id}`, label: [item.fullName, item.workEmail, item.location].filter(Boolean).join(" · ") })),
  ];
  const [text, setText] = useState(() => {
    const legacyEmail = initialId.startsWith("employee:") ? people.find(person => `employee:${person.id}` === initialId)?.workEmail : "";
    const manager = legacyEmail && managers.find(item => item.email.toLowerCase() === legacyEmail.toLowerCase());
    return options.find(item => item.id === (manager ? manager.id : initialId))?.label ?? "";
  });
  const selected = options.find(item => item.label === text)?.id ?? "";
  return <div className="assignment-employee-picker">
    {adding ? <>
      <input key="new-name" name="newReportingManagerName" aria-label="New reporting manager name" placeholder="Manager full name" required maxLength={120} />
      <input key="new-email" name="newReportingManagerEmail" aria-label="New reporting manager email" placeholder="Manager work email" type="email" required maxLength={254} defaultValue={text.includes("@") && !selected ? text.trim() : ""} />
      <small>The manager will be saved with this employee’s department (if any) and location.{context === "dispatch" && " This selection applies to this dispatch only."}</small>
    </> : <>
      <Combobox key="search" options={options} value={text} onChange={setText} required={!optional} label="Reporting manager" placeholder="Type a name, email or location"
        inputRef={input => input?.setCustomValidity(text && !selected ? "Choose a reporting manager from the suggestions." : "")} emptyText="No people match. Use “Add new reporting manager”." />
      <input type="hidden" name="reportingManagerId" value={selected} />
      {optional && <small>Optional for contractors through 10 January 2027 (Sydney time).</small>}
    </>}
    <button type="button" className="manager-picker-toggle" aria-label={adding ? "Choose an existing person" : "Add new reporting manager"} aria-expanded={adding} onClick={() => setAdding(!adding)} disabled={!canAdd}>{adding ? "Choose an existing person" : "Add new reporting manager"}</button>
  </div>;
}
