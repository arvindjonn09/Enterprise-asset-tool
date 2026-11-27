"use client";

import { useId, useState } from "react";

type Manager = { id: string; fullName: string; email: string; department: string; location: string };
type Person = { id: string; fullName: string; workEmail: string; status: string; location: string };

// One type-ahead box (native datalist) over existing reporting managers plus any active employee with an
// email; choosing an employee ("employee:<id>") makes them a reporting manager when the form is saved.
export function ReportingManagerPicker({ managers, people = [], selfId = "", initialId = "", canAdd, context = "employee" }: { managers: Manager[]; people?: Person[]; selfId?: string; initialId?: string; canAdd: boolean; context?: "employee" | "dispatch" }) {
  const listId = useId();
  const [adding, setAdding] = useState(false);
  const managerEmails = new Set(managers.map(item => item.email.toLowerCase()));
  const options = [
    ...managers.map(item => ({ id: item.id, label: [item.fullName, item.email, item.department, item.location].filter(Boolean).join(" · ") })),
    ...(canAdd ? people : []).filter(item => item.id !== selfId && item.workEmail && (item.status === "Active" || item.status === "On Leave") && !managerEmails.has(item.workEmail.toLowerCase()))
      .map(item => ({ id: `employee:${item.id}`, label: [item.fullName, item.workEmail, item.location].filter(Boolean).join(" · ") })),
  ];
  const [text, setText] = useState(() => options.find(item => item.id === initialId)?.label ?? "");
  const selected = options.find(item => item.label === text)?.id ?? "";
  return <div className="assignment-employee-picker">
    {adding ? <>
      <input key="new-name" name="newReportingManagerName" aria-label="New reporting manager name" placeholder="Manager full name" required maxLength={120} />
      <input key="new-email" name="newReportingManagerEmail" aria-label="New reporting manager email" placeholder="Manager work email" type="email" required maxLength={254} defaultValue={text.includes("@") && !selected ? text.trim() : ""} />
      <small>The manager will be saved with this employee’s department (if any) and location.{context === "dispatch" && " This selection applies to this dispatch only."}</small>
    </> : <>
      <input key="search" type="search" list={listId} value={text} required autoComplete="off" placeholder="Type a name, email or location" aria-label="Reporting manager"
        onChange={event => setText(event.target.value)} ref={input => input?.setCustomValidity(text && !selected ? "Choose a reporting manager from the suggestions." : "")} />
      <datalist id={listId}>{options.map(item => <option key={item.id} value={item.label} />)}</datalist>
      <input type="hidden" name="reportingManagerId" value={selected} />
    </>}
    <button type="button" className="manager-picker-toggle" aria-label={adding ? "Choose an existing person" : "Add new reporting manager"} aria-expanded={adding} onClick={() => setAdding(!adding)} disabled={!canAdd}>{adding ? "Choose an existing person" : "Add new reporting manager"}</button>
  </div>;
}
