"use client";

import { FormEvent, useEffect, useState } from "react";
import { ProductBrand } from "@/components/shared/product-brand";

type Device = { assetTag: string; assetType: string; brand: string; model: string; temporaryUntil: string };
type Handover = { employeeName: string; delivery: string; location: string; notes: string; issuedAt: string; issuedBy: string; devices: Device[] };
const day = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value.length > 10 ? value : `${value}T00:00:00`));

export function PublicHandover({ token }: { token: string }) {
  const [handover, setHandover] = useState<Handover | null>(null);
  const [error, setError] = useState("");
  const [complete, setComplete] = useState("");
  const [decision, setDecision] = useState<"" | "accepted" | "disputed">("");
  const [sending, setSending] = useState(false);
  useEffect(() => {
    fetch(`/api/handover?token=${encodeURIComponent(token)}`, { cache: "no-store" }).then(async (response) => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to load this handover.");
      setHandover(result);
    }).catch((reason) => setError(reason instanceof Error ? reason.message : "Unable to load this handover."));
  }, [token]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!decision) return setError("Choose Yes or No.");
    setError("");
    setSending(true);
    const body = Object.fromEntries(new FormData(event.currentTarget));
    const response = await fetch("/api/handover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, ...body, decision }) });
    const result = await response.json().catch(() => ({}));
    setSending(false);
    if (!response.ok) return setError(result.error || "Unable to record your response.");
    setComplete(result.result.status);
  }
  if (error && !handover) return <HandoverState title="Link unavailable" body={error} />;
  if (!handover) return <HandoverState title="Loading handover…" body="Checking the secure confirmation link." />;
  if (complete) return <HandoverState title="Response recorded" body={complete === "accepted" ? "Thank you. Your receipt of these devices has been recorded." : "Thank you. IT has been told about the problem and will follow up."} />;
  return <main className="public-handover"><section><div className="public-brand"><ProductBrand /></div><span className="eyebrow">Secure confirmation</span><h1>Did you receive these devices?</h1><p>Hello {handover.employeeName}. IT issued the devices below to you. Please confirm whether you received them.</p>
    <ul className="public-devices">{handover.devices.map((device) => <li key={device.assetTag}><strong>{device.assetTag}</strong><span>{[device.assetType, [device.brand, device.model].filter(Boolean).join(" ")].filter(Boolean).join(" · ")}</span><em>{device.temporaryUntil ? `Temporary — return by ${day(device.temporaryUntil)}` : "Permanent"}</em></li>)}</ul>
    <dl>{handover.delivery && <div><dt>Delivery</dt><dd>{handover.delivery}</dd></div>}{handover.location && <div><dt>Location</dt><dd>{handover.location}</dd></div>}<div><dt>Issued</dt><dd>{day(handover.issuedAt)}{handover.issuedBy ? ` by ${handover.issuedBy}` : ""}</dd></div><div><dt>Notes</dt><dd>{handover.notes || "None"}</dd></div></dl>
    <form onSubmit={submit}>
      <label><span>Your full name</span><input name="typedName" required maxLength={120} autoComplete="name" /></label>
      <div className="public-decision" role="group" aria-label="Did you receive these devices?">
        <button type="button" aria-pressed={decision === "accepted"} className={decision === "accepted" ? "selected" : ""} onClick={() => setDecision("accepted")}>Yes, I received them</button>
        <button type="button" aria-pressed={decision === "disputed"} className={decision === "disputed" ? "selected problem" : "problem"} onClick={() => setDecision("disputed")}>No, there is a problem</button>
      </div>
      {decision === "disputed" && <label><span>What is wrong?</span><textarea name="reason" required maxLength={1000} placeholder="For example: not received, wrong device, or damaged" /></label>}
      {error && <div className="public-error" role="alert">{error}</div>}
      <button disabled={sending || !decision}>{sending ? "Sending…" : "Submit response"}</button>
    </form>
    <small>This one-time link expires after seven days and cannot be reused.</small></section></main>;
}

function HandoverState({ title, body }: { title: string; body: string }) { return <main className="public-handover"><section><div className="public-brand"><ProductBrand /></div><h1>{title}</h1><p>{body}</p></section></main>; }
