import { syncOnboardingMailbox } from '../src/lib/onboarding/onboarding-core.mjs';
import { generateOffboardingAlerts, syncOffboardingMailbox } from '../src/lib/offboarding/offboarding-core.mjs';
import { mailboxConfig, migrateMailboxSettings } from '../src/lib/microsoft/mailbox-settings.mjs';
import { sendMailboxEmail, sendSmtpEmail, smtpSettings } from '../src/lib/microsoft/microsoft-mail.mjs';
import { deliverScheduledInventoryReports } from '../src/lib/reporting/scheduled-inventory-delivery.mjs';
import Database from "better-sqlite3";

import crypto from "node:crypto";

const database = new Database(process.env.ASSETS_DB_PATH || "data/assets.sqlite");
database.pragma("journal_mode = WAL");
database.pragma("busy_timeout = 5000");
const id = (prefix) => `${prefix}_${crypto.randomBytes(16).toString("hex")}`;
function dateAfter(days) { const date = new Date(); date.setUTCDate(date.getUTCDate() + days); return date.toISOString().slice(0, 10); }

function createOwnerAlert(company, owner, kind, title, body, href, dedupeKey, sendEmail = true) {
  const notificationId = id("notification");
  const inserted = database.prepare("insert or ignore into asset_notifications (id,company_id,recipient_user_id,kind,title,body,href,dedupe_key,created_at) values (?,?,?,?,?,?,?,?,?)").run(notificationId, company.id, owner.id, kind, title, body, href, `${dedupeKey}:${owner.id}`, new Date().toISOString());
  if (!inserted.changes) return 0;
  if (sendEmail && company.email && owner.email) database.prepare("insert into asset_notification_outbox (id,company_id,notification_id,recipient_email,subject,body,status,next_attempt_at,created_at) values (?,?,?,?,?,?,'pending',?,?)").run(id("outbox"), company.id, notificationId, owner.email, title, body, new Date().toISOString(), new Date().toISOString());
  if (company.teams && database.prepare("select 1 from sqlite_master where type='table' and name='asset_teams_outbox'").get()) {
    database.prepare(`insert or ignore into asset_teams_outbox
      (id,company_id,notification_id,dedupe_key,title,body,href,status,next_attempt_at,created_at)
      values (?,?,?,?,?,?,?,'pending',?,?)`).run(id("teams"), company.id, notificationId, dedupeKey, title, body, href, new Date().toISOString(), new Date().toISOString());
  }
  return 1;
}

function generateWarrantyAlerts() {
  if (!database.prepare("select 1 from sqlite_master where type='table' and name='asset_notifications'").get()) return 0;
  const companies = database.prepare("select id,warranty_reminder_days as days,in_app_alerts_enabled as inApp,email_alerts_enabled as email,teams_alerts_enabled as teams,timezone,daily_digest_time as digestTime,reminder_cadence_days as cadence from companies where status='active'").all();
  let created = 0;
  for (const company of companies) {
    let localTime;
    try { localTime = new Intl.DateTimeFormat("en-AU", { timeZone: company.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date()); }
    catch { localTime = ""; }
    if (localTime !== company.digestTime) continue;
    const owners = database.prepare("select id,email from users where company_id=? and role in ('company_admin','lead') and status='active'").all(company.id);
    for (const days of String(company.days).split(",").map(Number).filter(Number.isInteger)) {
      const due = dateAfter(days);
      const assets = database.prepare("select id,name,warranty_end_date as warrantyEndDate from assets where company_id=? and warranty_end_date=? and status not in ('Retired','Disposed','Decommissioned')").all(company.id, due);
      for (const asset of assets) for (const owner of owners) {
        const title = `Warranty expires in ${days} days`;
        const body = `${asset.name} warranty ends ${asset.warrantyEndDate}.`;
        created += createOwnerAlert(company, owner, "warranty", title, body, `/assets/${asset.id}`, `warranty:${asset.id}:${due}:${days}`);
      }
    }
    const handovers = database.prepare(`select handovers.id,handovers.created_at as createdAt,handovers.expires_at as expiresAt,
      assets.name as assetTag,employees.full_name as employeeName from asset_handovers handovers
      join asset_allocations allocations on allocations.id=handovers.allocation_id join assets on assets.id=allocations.asset_id
      join asset_employees employees on employees.id=handovers.employee_id where handovers.company_id=? and handovers.status='pending' and allocations.company_id=handovers.company_id and allocations.returned_at is null`).all(company.id);
    for (const handover of handovers) {
      const elapsed = Math.max(0, Math.floor((Date.now() - new Date(handover.createdAt).getTime()) / 86400000));
      if (elapsed % Math.max(1, Number(company.cadence) || 1)) continue;
      const expired = handover.expiresAt < new Date().toISOString();
      const title = `${expired ? "Expired" : "Pending"} handover: ${handover.assetTag}`;
      const body = `${handover.employeeName} has not acknowledged the asset handover${expired ? " and the secure link has expired" : ""}.`;
      // ponytail: keep handover reminders in-app while reminder emails are paused.
      for (const owner of owners) created += createOwnerAlert(company, owner, "handover", title, body, "/handovers", `handover-reminder:${handover.id}:${dateAfter(0)}`, false);
    }
    const groupedHandovers = Boolean(database.prepare("select 1 from sqlite_master where type='table' and name='asset_handover_items'").get());
    if (groupedHandovers) {
      const requests = database.prepare(`select requests.id,requests.status,requests.created_at as createdAt,requests.expires_at as expiresAt,employees.full_name as employeeName
        from asset_handover_requests requests join asset_employees employees on employees.id=requests.employee_id and employees.company_id=requests.company_id
        where requests.company_id=? and requests.status in ('awaiting','problem')
        and exists (select 1 from asset_handover_items i
          join asset_allocations a on a.company_id=i.company_id and a.id=i.allocation_id
          where i.company_id=requests.company_id and i.request_id=requests.id and a.returned_at is null)`).all(company.id);
      for (const request of requests) {
        const elapsed = Math.max(0, Math.floor((Date.now() - new Date(request.createdAt).getTime()) / 86400000));
        if (elapsed % Math.max(1, Number(company.cadence) || 1)) continue;
        const expired = request.expiresAt && request.expiresAt < new Date().toISOString();
        const problem = request.status === "problem";
        const title = `${problem ? "Handover problem unresolved" : "Unconfirmed handover"}: ${request.employeeName}`;
        const body = problem ? `${request.employeeName} reported a problem with the handover. Add a resolution note to resend the link or record receipt in person.`
          : `${request.employeeName} has not confirmed receipt${expired ? " and the confirmation link has expired. Resend the link or record receipt in person" : ""}.`;
        for (const owner of owners) created += createOwnerAlert(company, owner, "handover", title, body, "/handovers", `handover-request-reminder:${request.id}:${dateAfter(0)}`, false);
      }
    }
    // Temporary devices are active allocations with an expected return date.
    const overdue = database.prepare(`select allocations.id,allocations.asset_id as assetId,${groupedHandovers ? "exists(select 1 from asset_handover_items items where items.company_id=allocations.company_id and items.allocation_id=allocations.id)" : "0"} as onHandover,allocations.expected_return_at as dueAt,assets.name as assetTag,employees.full_name as employeeName
      from asset_allocations allocations join assets on assets.id=allocations.asset_id and assets.company_id=allocations.company_id
      join asset_employees employees on employees.id=allocations.employee_id and employees.company_id=allocations.company_id
      where allocations.company_id=? and allocations.returned_at is null and allocations.expected_return_at is not null and allocations.expected_return_at<?`).all(company.id, dateAfter(0));
    for (const item of overdue) {
      const late = Math.floor((Date.now() - new Date(`${item.dueAt}T00:00:00Z`).getTime()) / 86400000);
      if (late % Math.max(1, Number(company.cadence) || 1)) continue;
      const title = `Temporary device overdue: ${item.assetTag}`;
      // Allocations made before grouped handovers can only be returned from the asset page.
      const href = item.onHandover ? "/handovers" : `/assets/${item.assetId}`;
      const body = `${item.employeeName} was due to return ${item.assetTag} on ${item.dueAt}. ${item.onHandover ? "Record its return or make it permanent under Handovers." : "Record its return from the asset page."}`;
      for (const owner of owners) created += createOwnerAlert(company, owner, "handover", title, body, href, `temporary-overdue:${item.id}:${dateAfter(0)}`, false);
    }
  }
  return created;
}

async function deliverOutbox() {
  let smtpConfigured = false;
  try { smtpSettings(); smtpConfigured = true; } catch { /* Disabled until configuration is complete. */ }
  migrateMailboxSettings(database);
  const rows = database.prepare(`select * from asset_notification_outbox outbox where status='pending' and next_attempt_at<=?
    and not exists (select 1 from asset_notifications notification where notification.id=outbox.notification_id and notification.kind='handover')
    and ((mail_kind='' and ?=1) or (?!='smtp' and exists (select 1 from asset_mailbox_settings settings
      where settings.company_id=outbox.company_id and settings.kind=outbox.mail_kind and settings.send_enabled=1))
      or (?='smtp' and exists (select 1 from companies company where company.id=outbox.company_id and company.slug=?)
        and ((outbox.mail_kind='onboarding' and ?='true') or (outbox.mail_kind='offboarding' and ?='true'))))
    order by created_at limit 50`).all(new Date().toISOString(), smtpConfigured ? 1 : 0, process.env.WORKFLOW_MAIL_TRANSPORT || '', process.env.WORKFLOW_MAIL_TRANSPORT || '', process.env.SMTP_COMPANY_SLUG || '', process.env.SMTP_ONBOARDING_ENABLED || '', process.env.SMTP_OFFBOARDING_ENABLED || '');
  let sent = 0;
  for (const row of rows) {
    if (row.mail_kind ? !mailboxConfig(database,row.company_id,row.mail_kind).sendEnabled : !smtpConfigured) continue;
    try {
      const message = { to: row.recipient_email, subject: row.subject, text: `${row.body}\n\nAsset Management` };
      if (row.mail_kind) await sendMailboxEmail(database,row.company_id,row.mail_kind,message);
      else await sendSmtpEmail(message);
      database.prepare("update asset_notification_outbox set status='sent',attempts=attempts+1,sent_at=?,last_error=null where id=? and status='pending'").run(new Date().toISOString(), row.id);
      sent++;
    } catch (error) {
      const attempts = row.attempts + 1;
      const next = new Date(Date.now() + Math.min(3600, 2 ** attempts * 60) * 1000).toISOString();
      database.prepare("update asset_notification_outbox set status=?,attempts=?,next_attempt_at=?,last_error=? where id=?").run(attempts >= 5 ? "failed" : "pending", attempts, next, String(error instanceof Error ? error.message : error).slice(0, 500), row.id);
      if (attempts >= 5 && database.prepare("select teams_alerts_enabled as enabled from companies where id=?").get(row.company_id)?.enabled) {
        const stamp = new Date().toISOString();
        database.prepare(`insert or ignore into asset_teams_outbox
          (id,company_id,dedupe_key,title,body,href,status,next_attempt_at,created_at)
          values (?,?,?,?,?,?,'pending',?,?)`).run(id('teams'), row.company_id, `email-delivery-failed:${row.id}`,
          'Email notification delivery failed', `Delivery to ${row.recipient_email} failed after five attempts.`, '/notifications', stamp, stamp);
      }
    }
  }
  return sent;
}

async function deliverTeamsOutbox() {
  const workflowUrl = process.env.MICROSOFT_TEAMS_WORKFLOW_URL?.trim();
  if (!workflowUrl || !database.prepare("select 1 from sqlite_master where type='table' and name='asset_teams_outbox'").get()) return 0;
  const rows = database.prepare("select * from asset_teams_outbox where status='pending' and next_attempt_at<=? order by created_at limit 50").all(new Date().toISOString());
  let sent = 0;
  for (const row of rows) {
    try {
      const href = row.href ? new URL(row.href, process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3210').toString() : '';
      const response = await fetch(workflowUrl, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ eventId: row.dedupe_key, title: row.title, text: row.body, href }),
      });
      if (!response.ok) throw new Error(`Teams workflow returned HTTP ${response.status}`);
      database.prepare("update asset_teams_outbox set status='sent',attempts=attempts+1,sent_at=?,last_error=null where id=? and status='pending'").run(new Date().toISOString(), row.id);
      sent++;
    } catch (error) {
      const attempts = row.attempts + 1;
      const next = new Date(Date.now() + Math.min(3600, 2 ** attempts * 60) * 1000).toISOString();
      database.prepare("update asset_teams_outbox set status=?,attempts=?,next_attempt_at=?,last_error=? where id=?").run(attempts >= 5 ? 'failed' : 'pending', attempts, next, String(error instanceof Error ? error.message : error).slice(0, 500), row.id);
      if (attempts >= 5 && database.prepare("select 1 from sqlite_master where type='table' and name='microsoft_integration_findings'").get()) {
        const stamp = new Date().toISOString();
        database.prepare(`insert into microsoft_integration_findings
          (id,company_id,kind,severity,external_id,title,details,status,detected_at,updated_at)
          values (?,?,?,?,?,?,?,'open',?,?) on conflict(company_id,kind,external_id) do update set
          details=excluded.details,status='open',detected_at=excluded.detected_at,updated_at=excluded.updated_at`)
          .run(id('ms_finding'), row.company_id, 'teams_delivery_failed', 'high', row.id, 'Teams notification delivery failed',
            String(error instanceof Error ? error.message : error).slice(0, 500), stamp, stamp);
      }
    }
  }
  return sent;
}

try {
  let onboardingMail;
  try { onboardingMail = await syncOnboardingMailbox(database); } catch (error) { onboardingMail = { error: error.message }; console.error('Onboarding mailbox:', error.message); process.exitCode = 1; }
  let offboardingMail;
  try { offboardingMail = await syncOffboardingMailbox(database); } catch (error) { offboardingMail = { error: error.message }; console.error('Offboarding mailbox:', error.message); process.exitCode = 1; }
  const offboardingAlerts = generateOffboardingAlerts(database);
  const generated = generateWarrantyAlerts();
  const emailSent = await deliverOutbox();
  const teamsSent = await deliverTeamsOutbox();
  const scheduledInventory = await deliverScheduledInventoryReports(database).catch(() => {
    console.error('Unable to process scheduled inventory reports.');
    return { error: true };
  });
  console.log(JSON.stringify({ onboardingMail, offboardingMail, offboardingAlerts, generated, emailSent, teamsSent, scheduledInventory, at: new Date().toISOString() }));
} finally { database.close(); }
