"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

type SettingsData = {
  timezone: string;
  warrantyReminderDays: string;
  dailyDigestTime: string;
  reminderCadenceDays: number;
  emailAlertsEnabled: number;
  inAppAlertsEnabled: number;
  microsoftSyncEnabled: number;
  intuneSyncEnabled: number;
  intuneStaleDays: number;
  teamsAlertsEnabled: number;
  version: number;
};

type IntegrationData = {
  mailboxes: Array<{kind:string;address:string;enabled:boolean;sendEnabled:boolean;tenantId:string;clientId:string;version:number;secretConfigured:boolean;configured:boolean;lastSyncAt:string;lastError:string}>;
  configured: Record<"sso" | "directory" | "intune" | "teams" | "powerBi", boolean>;
  requirements: Array<{ id: string; label: string; missing: string[] }>;
  findings: Array<{ id: string; kind: string; severity: string; title: string; details: string; status: string; updatedAt: string }>;
  employees: Array<{ id: string; employeeId: string; fullName: string; entraObjectId: string }>;
  assets: Array<{ id: string; assetTag: string; serialNumber: string; intuneDeviceId: string }>;
};

const linkableFinding = (type: string) => ["serial_match", "asset_tag_match", "serial_conflict", "asset_tag_conflict"].includes(type);

export function IntegrationAdministration() {
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [integration, setIntegration] = useState<IntegrationData | null>(null);
  const [linkTargets, setLinkTargets] = useState<Record<string, string>>({});
  const [reportingToken, setReportingToken] = useState("");
  const [savingToken, setSavingToken] = useState(false);
  const [status, setStatus] = useState("");

  const load = useCallback(async () => {
    const [settingsResponse, integrationResponse] = await Promise.all([
      fetch("/api/settings", { cache: "no-store" }),
      fetch("/api/microsoft", { cache: "no-store" }),
    ]);
    if (!settingsResponse.ok || !integrationResponse.ok) {
      setStatus("Unable to load integration settings.");
      return;
    }
    const settingsResult = await settingsResponse.json();
    setSettings(settingsResult.settings || settingsResult);
    setIntegration(await integrationResponse.json());
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load());
    return () => window.clearTimeout(timer);
  }, [load]);

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings) return;
    setStatus("Saving integration settings...");
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    const response = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        timezone: settings.timezone,
        warrantyReminderDays: settings.warrantyReminderDays,
        dailyDigestTime: settings.dailyDigestTime,
        reminderCadenceDays: settings.reminderCadenceDays,
        emailAlertsEnabled: Boolean(settings.emailAlertsEnabled),
        inAppAlertsEnabled: Boolean(settings.inAppAlertsEnabled),
        microsoftSyncEnabled: values.microsoftSyncEnabled === "on",
        intuneSyncEnabled: values.intuneSyncEnabled === "on",
        intuneStaleDays: Number(values.intuneStaleDays),
        teamsAlertsEnabled: values.teamsAlertsEnabled === "on",
        expectedVersion: settings.version,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      setStatus(result.error || "Unable to save integration settings.");
      return;
    }
    setSettings(result.settings || result);
    setStatus("Integration settings saved.");
    await load();
  }

  async function saveReportingToken(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingToken(true);
    try {
      const response = await fetch("/api/microsoft", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "saveReportingToken", token: reportingToken }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to save reporting token.");
      setReportingToken("");
      await load();
      setStatus("Reporting token saved and active. Update your Power BI connection to use the same token.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Unable to save reporting token.");
    } finally { setSavingToken(false); }
  }

  async function postIntegration(action: string, payload: Record<string, string>) {
    setStatus("Updating Microsoft integration...");
    const response = await fetch("/api/microsoft", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...payload }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      setStatus(result.error || "Unable to update Microsoft integration.");
      return;
    }
    setStatus("Microsoft integration updated.");
    await load();
  }

  if (!settings || !integration) return <section className="integration-admin"><p>{status || "Loading integration administration..."}</p></section>;

  return (
    <section className="integration-admin" aria-labelledby="integration-administration-title">
      <header>
        <div>
          <p className="eyebrow">Organisation administrator only</p>
          <h2 id="integration-administration-title">Integration administration</h2>
          <p>Configure Microsoft services and review device reconciliation from User Administration.</p>
        </div>
        <div className="integration-badges" aria-label="Integration readiness">
          {Object.entries(integration.configured).map(([service, ready]) => <span className={ready ? "ready" : ""} key={service}>{service === "powerBi" ? "Power BI" : service === "sso" ? "Entra SSO" : service}</span>)}
        </div>
      </header>

      <form className="admin-form settings-form" onSubmit={saveSettings}>
        <label className="settings-check"><input name="microsoftSyncEnabled" type="checkbox" defaultChecked={Boolean(settings.microsoftSyncEnabled)} />Microsoft Entra employee sync</label>
        <label className="settings-check"><input name="intuneSyncEnabled" type="checkbox" defaultChecked={Boolean(settings.intuneSyncEnabled)} />Microsoft Intune reconciliation</label>
        <label className="settings-check"><input name="teamsAlertsEnabled" type="checkbox" defaultChecked={Boolean(settings.teamsAlertsEnabled)} />Microsoft Teams alerts</label>
        <label>Intune stale-device threshold (days)<input name="intuneStaleDays" type="number" min="1" max="90" defaultValue={settings.intuneStaleDays} required /></label>
        <button className="primary" type="submit">Save integration settings</button>
      </form>

      <section><h3>Onboarding and offboarding email</h3><p>Change mailbox addresses here whenever needed. The Microsoft application must have Mail.Read and Mail.Send application permissions with administrator consent and access to these mailboxes.</p>
        {integration.mailboxes?.map(mailbox=><form key={`${mailbox.kind}:${mailbox.version}`} className="admin-form settings-form" onSubmit={event=>{event.preventDefault();const values=Object.fromEntries(new FormData(event.currentTarget));void postIntegration('saveMailbox',{kind:mailbox.kind,version:String(mailbox.version),address:String(values.address),tenantId:String(values.tenantId),clientId:String(values.clientId),enabled:String(values.enabled==='on'),sendEnabled:String(values.sendEnabled==='on')});}}>
          <h4>{mailbox.kind === 'onboarding' ? 'Onboarding' : 'Offboarding'}</h4>
          <label>Mailbox address<input type="email" name="address" required defaultValue={mailbox.address}/></label>
          <label>Microsoft tenant ID<input name="tenantId" defaultValue={mailbox.tenantId}/></label>
          <label>Application / client ID<input name="clientId" defaultValue={mailbox.clientId}/></label>
          <label className="settings-check"><input type="checkbox" name="enabled" defaultChecked={mailbox.enabled}/>Enable automatic email intake</label>
          <label className="settings-check"><input type="checkbox" name="sendEnabled" defaultChecked={mailbox.sendEnabled}/>Enable sending from this mailbox</label>
          <p>Client secret: {mailbox.secretConfigured?'configured on the server':'not configured'}. Set <code>{mailbox.kind.toUpperCase()}_CLIENT_SECRET</code> in the protected server environment for both the app and notification worker.</p>
          <p>{mailbox.configured?'Credentials configured; mailbox permission is checked when the worker connects.':'Connection setup is incomplete.'} Last successful intake: {mailbox.lastSyncAt || 'Not yet connected'}.</p>
          {mailbox.lastError&&<p role="alert">{mailbox.lastError}</p>}<button className="primary">Save mailbox settings</button>
        </form>)}
        <p>Workflow emails send from the matching shared mailbox through Microsoft 365 and appear in its Sent Items. Keep sending disabled until setup is complete. Enabling sending releases pending workflow emails. Saving settings does not create a mailbox or grant permissions.</p>
      </section>
      <div className="integration-requirements">
        {integration.requirements.map((item) => <article key={item.id}><strong>{item.label}</strong>{item.missing.length ? <><span>Missing configuration</span><code>{item.missing.join(", ")}</code></> : <span className="ready">Configured</span>}</article>)}
      </div>
      <p className="form-note">After changing the protected production environment, restart the application and return here. Secret values are never returned to the browser.</p>

      <form className="admin-form settings-form" onSubmit={saveReportingToken}>
        <h3>Power BI reporting token</h3>
        <p>This app token does not expire hourly. Save a unique random token, then use it as the bearer token in your Power BI connection. Saving replaces your organisation’s previous token immediately.</p>
        <label>New reporting token<input type="password" autoComplete="new-password" value={reportingToken} onChange={(event) => setReportingToken(event.target.value)} minLength={32} maxLength={256} pattern="[A-Za-z0-9_-]{32,256}" required disabled={savingToken} /></label>
        <p className="form-note">Use 32–256 letters, numbers, hyphens or underscores. Saved securely; no server restart needed.</p>
        <button className="primary" type="submit" disabled={savingToken}>{savingToken ? "Saving…" : "Save reporting token"}</button>
      </form>

      <div className="integration-findings">
        {integration.findings.map((finding) => <article key={finding.id}>
          <div><small>{finding.kind.replaceAll("_", " ")} · {finding.severity}</small><strong>{finding.title}</strong><p>{finding.details}</p><small>{new Date(finding.updatedAt).toLocaleString()} · {finding.status}</small></div>
          <div>
            {finding.status === "open" && <>
              {linkableFinding(finding.kind) && <><select aria-label={`Link target for ${finding.title}`} value={linkTargets[finding.id] || ""} onChange={(event) => setLinkTargets((current) => ({ ...current, [finding.id]: event.target.value }))}><option value="">Link to…</option>{finding.kind.startsWith("employee_") ? integration.employees.map((item) => <option key={item.id} value={item.id}>{item.employeeId} · {item.fullName}</option>) : integration.assets.map((item) => <option key={item.id} value={item.id}>{item.assetTag} · {item.serialNumber || "No serial"}</option>)}</select><button type="button" disabled={!linkTargets[finding.id]} onClick={() => void postIntegration(finding.kind.startsWith("employee_") ? "linkEmployee" : "linkAsset", { id: finding.id, targetId: linkTargets[finding.id] || "" })}>Link</button></>}
              <button type="button" onClick={() => void postIntegration("review", { id: finding.id, status: "resolved" })}>Resolve</button>
              <button type="button" onClick={() => void postIntegration("review", { id: finding.id, status: "ignored" })}>Ignore</button>
            </>}
            {finding.status !== "open" && <button type="button" onClick={() => void postIntegration("review", { id: finding.id, status: "open" })}>Reopen</button>}
          </div>
        </article>)}
        {!integration.findings.length && <p>No Microsoft reconciliation findings.</p>}
      </div>

      <details className="integration-links"><summary>Current Microsoft links</summary><div>{integration.employees.filter((item) => item.entraObjectId).map((item) => <span key={item.id}>{item.fullName}<button type="button" onClick={() => void postIntegration("unlinkEmployee", { recordId: item.id })}>Unlink Entra</button></span>)}{integration.assets.filter((item) => item.intuneDeviceId).map((item) => <span key={item.id}>{item.assetTag}<button type="button" onClick={() => void postIntegration("unlinkAsset", { recordId: item.id })}>Unlink Intune</button></span>)}</div></details>
      {status && <p className="form-status" role="status">{status}</p>}
    </section>
  );
}
