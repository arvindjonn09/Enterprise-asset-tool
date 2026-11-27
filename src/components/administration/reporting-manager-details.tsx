"use client";

import { useState, type FormEvent } from "react";

export function ReportingManagerDetails({ manager, onSaved }: { manager: { id: string; fullName: string; email: string; version: number }; onSaved: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "saveReportingManager", ...values, id: manager.id, expectedVersion: manager.version }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409) await onSaved();
        setError(result.error || "Unable to save reporting manager.");
        return;
      }
      await onSaved();
      setEditing(false);
    } catch {
      setError("Unable to reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return editing ? <form className="manager-edit-form" onSubmit={submit}>
    <label>Name<input name="fullName" required maxLength={120} defaultValue={manager.fullName} /></label>
    <label>Email<input name="email" type="email" required maxLength={254} defaultValue={manager.email} /></label>
    <small>Existing dispatch records retain their saved manager details.</small>
    {error && <p role="alert">{error}</p>}
    <button type="submit" disabled={busy}>{busy ? "Saving…" : "Save manager"}</button>
    <button type="button" disabled={busy} onClick={() => { setEditing(false); setError(""); }}>Cancel</button>
  </form> : <>
    <strong>{manager.fullName}</strong>
    <small>{manager.email}</small>
    <button type="button" aria-label={`Edit ${manager.fullName}`} onClick={() => setEditing(true)}>Edit manager</button>
  </>;
}
