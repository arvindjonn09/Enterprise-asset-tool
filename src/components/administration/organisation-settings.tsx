"use client";

import "./user-administration.css";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Settings } from "lucide-react";
import { ScheduledInventoryReport } from "@/components/reporting/scheduled-inventory-report";
import { useAdminConfirmation } from "./use-admin-confirmation";

type SettingsData = { name: string; timezone: string; warrantyReminderDays: string; dailyDigestTime: string; reminderCadenceDays: number; emailAlertsEnabled: number; assignmentEmailsEnabled: number; inAppAlertsEnabled: number; itSupportEmail: string; version: number; welcomeVideoUpdatedAt: string | null; welcomeVideoSize: number | null };

export function OrganisationSettingsPage({ organisationName }: { organisationName: string }) {
  const { confirmAction, confirmation } = useAdminConfirmation();
  const router = useRouter();
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [status, setStatus] = useState("Loading settings…");
  const [restoring, setRestoring] = useState(false);
  const [welcomeVideoFile, setWelcomeVideoFile] = useState<File | null>(null);
  const [welcomeVideoBusy, setWelcomeVideoBusy] = useState(false);
  const [welcomeVideoStatus, setWelcomeVideoStatus] = useState("");
  const welcomeVideoInput = useRef<HTMLInputElement>(null);
  const load = useCallback(async () => {
    const response = await fetch("/api/settings", { cache: "no-store" });
    const result = await response.json().catch(() => ({}));
    setSettings(result.settings || null);
    setStatus(response.ok ? "" : result.error || "Unable to load settings.");
  }, []);
  useEffect(() => { const timer = window.setTimeout(() => void load()); return () => window.clearTimeout(timer); }, [load]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings) return;
    setStatus("Saving settings…");
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const response = await fetch("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      ...values, expectedVersion: settings.version, emailAlertsEnabled: values.emailAlertsEnabled === "on",
      inAppAlertsEnabled: values.inAppAlertsEnabled === "on",
      assignmentEmailsEnabled: values.assignmentEmailsEnabled === "on",
    }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) { setStatus(result.error || "Unable to save settings."); if (response.status === 409) await load(); return; }
    setSettings(result.settings);
    setStatus("Organisation settings saved.");
  }
  async function restore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const backup = new FormData(event.currentTarget);
    if (!await confirmAction("Restore backup", "Current application data will be replaced and other users will be signed out.")) return;
    setRestoring(true);
    setStatus("Uploading and validating backup…");
    const response = await fetch("/api/settings/restore", { method: "POST", body: backup }).catch(() => undefined);
    if (!response) {
      setRestoring(false);
      setStatus("Unable to upload the backup. Check your connection and try again.");
      return;
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      setRestoring(false);
      setStatus(result.error || "Unable to restore the database backup.");
      return;
    }
    setStatus("Backup validated. Waiting for the application to restart…");
    let unavailable = false;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
      try {
        const health = await fetch("/api/health/ready", { cache: "no-store" });
        if (!health.ok) unavailable = true;
        else if (unavailable) {
          router.push("/overview");
          router.refresh();
          return;
        }
      } catch {
        unavailable = true;
      }
    }
    setRestoring(false);
    setStatus("The restore was staged, but the restart is taking longer than expected. Refresh this page shortly.");
  }
  async function saveWelcomeVideo() {
    if (!welcomeVideoFile) return;
    setWelcomeVideoBusy(true);
    setWelcomeVideoStatus("Uploading welcome video…");
    try {
      const response = await fetch("/api/settings/welcome-video", { method: "PUT", headers: { "Content-Type": "video/mp4" }, body: welcomeVideoFile });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { setWelcomeVideoStatus(result.error || "Unable to upload the welcome video."); return; }
      setSettings(current => current ? { ...current, welcomeVideoUpdatedAt: result.video.updatedAt, welcomeVideoSize: result.video.size } : current);
      setWelcomeVideoFile(null);
      if (welcomeVideoInput.current) welcomeVideoInput.current.value = "";
      setWelcomeVideoStatus("Welcome video updated. Users will see it the next time they sign in.");
    } catch {
      setWelcomeVideoStatus("Unable to upload the welcome video. Check your connection and try again.");
    } finally {
      setWelcomeVideoBusy(false);
    }
  }
  async function restoreBuiltInWelcomeVideo() {
    if (!await confirmAction("Restore welcome video", "Restore the built-in welcome video for this organisation?")) return;
    setWelcomeVideoBusy(true);
    setWelcomeVideoStatus("Restoring the built-in video…");
    try {
      const response = await fetch("/api/settings/welcome-video", { method: "DELETE" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { setWelcomeVideoStatus(result.error || "Unable to restore the built-in video."); return; }
      setSettings(current => current ? { ...current, welcomeVideoUpdatedAt: null, welcomeVideoSize: null } : current);
      setWelcomeVideoFile(null);
      if (welcomeVideoInput.current) welcomeVideoInput.current.value = "";
      setWelcomeVideoStatus("The built-in welcome video is restored.");
    } catch {
      setWelcomeVideoStatus("Unable to restore the built-in video. Check your connection and try again.");
    } finally {
      setWelcomeVideoBusy(false);
    }
  }
  function selectWelcomeVideo(file?: File) {
    if (file && file.size > 10 * 1024 * 1024) {
      setWelcomeVideoFile(null);
      if (welcomeVideoInput.current) welcomeVideoInput.current.value = "";
      setWelcomeVideoStatus("Choose an MP4 video up to 10 MB.");
      return;
    }
    setWelcomeVideoFile(file || null);
    setWelcomeVideoStatus("");
  }
  return <main className="admin-shell organisation-settings">
    {confirmation}
    <header><div><small>{settings?.name || organisationName}</small><h1><Settings size={28} />Organisation Settings</h1><p>Edit organisation details, scheduling and operational alert delivery.</p></div><div className="admin-actions"><Link href="/admin"><ArrowLeft size={16} />Administration</Link></div></header>
    {status && <p className="admin-notice" role="status">{status}</p>}
    {settings && <form key={settings.version} className="admin-form settings-form" onSubmit={save}>
      <label>Organisation name<input name="name" required maxLength={150} defaultValue={settings.name} /></label>
      <label>Organisation timezone<input name="timezone" required defaultValue={settings.timezone} placeholder="Australia/Canberra" /></label>
      <label>Daily digest time<input name="dailyDigestTime" type="time" required defaultValue={settings.dailyDigestTime} /></label>
      <label>Warranty reminder days<input name="warrantyReminderDays" required defaultValue={settings.warrantyReminderDays} /><small>Comma-separated days before expiry, such as 90,30,7.</small></label>
      <label>Reminder cadence (days)<input name="reminderCadenceDays" type="number" min="1" max="30" required defaultValue={settings.reminderCadenceDays} /></label>
      <label>IT support email<input name="itSupportEmail" type="email" maxLength={254} defaultValue={settings.itSupportEmail} /><small>Receives a copy of every equipment handover and handover update.</small></label>
      <label className="settings-check"><input name="inAppAlertsEnabled" type="checkbox" defaultChecked={Boolean(settings.inAppAlertsEnabled)} />In-app operational alerts</label>
      <label className="settings-check"><input name="emailAlertsEnabled" type="checkbox" defaultChecked={Boolean(settings.emailAlertsEnabled)} />Email operational alerts</label>
      <div className="assignment-email-settings">
        <h2>Email notifications</h2>
        <label htmlFor="assignment-emails">Asset assignment emails to employees</label>
        <select id="assignment-emails" name="assignmentEmailsEnabled" aria-describedby="assignment-email-help" defaultValue={settings.assignmentEmailsEnabled ? "on" : "paused"}>
          <option value="on">On</option>
          <option value="paused">Paused</option>
        </select>
        <small id="assignment-email-help">Pausing skips automatic confirmation emails for new assignments. Staff copies continue. You can send a link manually from Handovers. Turning emails back on applies to future assignments only.</small>
      </div>
      <button className="primary">Save settings</button>
    </form>}
    <ScheduledInventoryReport view="delivery" />
    {settings && <section className="admin-form welcome-video-form" aria-labelledby="welcome-video-heading">
      <div><h2 id="welcome-video-heading">Welcome video</h2><p>Upload an MP4 up to 10 MB. A short clip around 3 seconds works well. It will play for your organisation after sign-in.</p></div>
      <video key={settings.welcomeVideoUpdatedAt || "built-in"} className="welcome-video-preview" src="/api/settings/welcome-video" controls muted playsInline preload="metadata" aria-label="Current welcome video preview" />
      <p className="welcome-video-current">{settings.welcomeVideoUpdatedAt ? `Custom video · ${((settings.welcomeVideoSize || 0) / (1024 * 1024)).toFixed(1)} MB · updated ${new Date(settings.welcomeVideoUpdatedAt).toLocaleString()}` : "Using the built-in welcome video."}</p>
      <label>Choose an MP4 video<input ref={welcomeVideoInput} type="file" accept="video/mp4,.mp4" disabled={welcomeVideoBusy} onChange={event => selectWelcomeVideo(event.currentTarget.files?.[0])} /><small>Short videos load faster for users signing in.</small></label>
      {welcomeVideoFile && <p className="welcome-video-current">Selected: {welcomeVideoFile.name} ({(welcomeVideoFile.size / (1024 * 1024)).toFixed(1)} MB)</p>}
      <div className="admin-form-actions">
        <button className="primary" type="button" disabled={!welcomeVideoFile || welcomeVideoBusy} onClick={() => void saveWelcomeVideo()}>{welcomeVideoBusy ? "Updating…" : "Upload and use video"}</button>
        {settings.welcomeVideoUpdatedAt && <button type="button" disabled={welcomeVideoBusy} onClick={() => void restoreBuiltInWelcomeVideo()}>Restore built-in video</button>}
      </div>
      {welcomeVideoStatus && <p role="status">{welcomeVideoStatus}</p>}
    </section>}
    <form className="admin-form restore-form" onSubmit={restore}>
      <div><h2>Restore backup data</h2><p>Upload a complete SQLite backup. The current database is backed up first, then replaced during an automatic restart. Other users will need to sign in again.</p></div>
      <label>SQLite backup<input name="backup" type="file" accept=".sqlite,.db,application/vnd.sqlite3,application/x-sqlite3" required disabled={restoring} /><small>Maximum file size: 100 MB.</small></label>
      <button className="primary" disabled={restoring}>{restoring ? "Restoring…" : "Upload and restore"}</button>
    </form>
  </main>;
}
