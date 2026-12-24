"use client";

import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { Copy, ExternalLink, X } from "lucide-react";
import type { WorkflowEmailDraft } from "@/lib/email/mailer";
import { AccessibleDialog } from "./accessible-dialog";
import "./outlook-email-dialog.css";

const outlookWebCompose = "https://outlook.office.com/mail/deeplink/compose";

export function OutlookEmailDialog({ drafts, close, directSend }: { drafts: WorkflowEmailDraft[]; close: () => void; directSend?: { index: number; send: () => Promise<boolean> } }) {
  const titleId = useId();
  const [selected, setSelected] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [directStatus, setDirectStatus] = useState<{ pending: boolean; message: string }>();
  const cancelLaunch = useRef<() => void>(null);
  const draft = drafts[selected];
  const canSendDirectly = directSend?.index === selected;

  useEffect(() => () => cancelLaunch.current?.(), []);

  function tryOutlookApp(event: MouseEvent<HTMLAnchorElement>) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    cancelLaunch.current?.();

    // ponytail: browsers can't report protocol launches. Use focus and visibility as signals and keep the direct web link available.
    const listeners = new AbortController();
    const timer = window.setTimeout(() => {
      cancel();
      window.open(outlookWebCompose, "_blank", "noopener,noreferrer");
    }, 1200);
    function cancel() {
      window.clearTimeout(timer);
      listeners.abort();
      cancelLaunch.current = null;
    }

    cancelLaunch.current = cancel;
    window.addEventListener("blur", cancel, { signal: listeners.signal });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) cancel();
    }, { signal: listeners.signal });
  }

  async function copy(field: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(`${field} copied.`);
    } catch {
      setFeedback(`Touch and hold or select the ${field.toLowerCase()} field to copy it.`);
    }
  }

  async function sendDirectly() {
    if (!directSend || directStatus) return;
    setDirectStatus({ pending: true, message: "Sending confirmation email…" });
    try {
      const sent = await directSend.send();
      setDirectStatus({ pending: false, message: sent ? `Confirmation email sent to ${draft.to}.` : "The app could not confirm sending. Check the handover history before sending again." });
    } catch (error) {
      setDirectStatus({ pending: false, message: error instanceof Error ? error.message : "Could not confirm sending. Check the handover history." });
    }
  }

  return <AccessibleDialog labelledBy={titleId} close={close} className="outlook-email-dialog" backdropClassName="outlook-email-backdrop">
    <header><h2 id={titleId}>{directSend ? "Review handover email" : "Review email for Outlook"}</h2><button type="button" aria-label="Close email review" onClick={close}><X size={19} /></button></header>
    {draft ? <>
      <p>{canSendDirectly ? "Send this confirmation email from the app, or copy the fields into Outlook and send it there." : "Copy each field into Outlook, then review the recipients and send it there."}</p>
      {drafts.length > 1 && <label className="outlook-email-choice">Email<select aria-label="Email" value={selected} onChange={(event) => { setSelected(Number(event.target.value)); setFeedback(""); }}>
        {drafts.map((message, index) => <option key={index} value={index}>{index + 1} of {drafts.length} · {message.subject}</option>)}
      </select></label>}
      <div className="outlook-email-fields" key={selected}>
        {([["To", draft.to], ["Cc", draft.cc.join("; ")], ["Subject", draft.subject], ["Message", draft.text]] as const).filter(([, value]) => value).map(([label, value]) => <div key={label} className="outlook-email-field">
          <label>{label}{label === "Message" ? <textarea rows={6} readOnly value={value} /> : <input readOnly value={value} />}</label>
          <button type="button" onClick={() => void copy(label, value)}><Copy size={15} aria-hidden="true" />Copy {label.toLowerCase()}</button>
        </div>)}
      </div>
      {canSendDirectly && <p role="status">{directStatus?.message}</p>}
      <footer>
        <span role="status">{feedback}</span>
        <a href={outlookWebCompose} target="_blank" rel="noopener noreferrer" onClick={() => cancelLaunch.current?.()}>Open Outlook on the web</a>
        <a className="primary" href="ms-outlook://compose" onClick={tryOutlookApp}><ExternalLink size={16} aria-hidden="true" />Open Outlook to send</a>
        {canSendDirectly && <button type="button" className="primary" disabled={Boolean(directStatus)} onClick={() => void sendDirectly()}>{directStatus?.pending ? "Sending…" : "Send directly"}</button>}
      </footer>
    </> : <p>No recipient email address is available for this email.</p>}
  </AccessibleDialog>;
}
