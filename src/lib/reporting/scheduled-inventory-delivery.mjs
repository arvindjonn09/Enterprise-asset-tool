import { sendMailboxEmail, sendSmtpEmail } from '../microsoft/microsoft-mail.mjs';
import { eligibleInventoryRecipients } from './scheduled-inventory-settings.mjs';
import { buildInventoryWorkbook, inventoryWorkbookBuffer } from './scheduled-inventory-workbook.mjs';

const contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function localCalendarTime(timezone, date) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, calendar: 'gregory', numberingSystem: 'latn',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const { year, month, day, hour, minute } = Object.fromEntries(
    formatter.formatToParts(date).map(({ type, value }) => [type, value]),
  );
  return { date: `${year}-${month}-${day}`, time: `${hour}:${minute}` };
}

export function scheduledInventorySlot(delivery, now, updatedAt) {
  if (!delivery?.enabled || !['daily', 'weekly', 'monthly'].includes(delivery.frequency)) return null;
  const local = localCalendarTime(delivery.timezone, now);
  if (local.time < delivery.time) return null;
  if (updatedAt) {
    const updated = localCalendarTime(delivery.timezone, new Date(updatedAt));
    if (updated.date === local.date && updated.time > delivery.time) return null;
  }
  const calendarDate = new Date(`${local.date}T00:00:00Z`);
  const weekday = calendarDate.getUTCDay() || 7;
  if (delivery.frequency === 'weekly' && weekday !== delivery.weekday) return null;
  const lastDay = new Date(Date.UTC(calendarDate.getUTCFullYear(), calendarDate.getUTCMonth() + 1, 0)).getUTCDate();
  if (delivery.frequency === 'monthly' && calendarDate.getUTCDate() !== Math.min(delivery.monthday, lastDay)) return null;
  return local.date;
}

export function inventoryMessage(companyId, to, report, content, slot) {
  return {
    companyId, to, subject: 'Asset inventory report',
    text: `The latest inventory snapshot is attached.\n\nIncluded statuses: ${report.statuses.join(', ')}\n\nAsset Management`,
    attachment: { filename: `inventory-report-${slot}.xlsx`, content, contentType },
  };
}

export async function sendInventoryReport(db, message) {
  const company = db.prepare("select slug from companies where id=? and status='active'").get(message.companyId);
  if (!company) throw new Error('Organisation is not active.');
  if (process.env.WORKFLOW_MAIL_TRANSPORT === 'smtp') {
    if (company.slug !== process.env.SMTP_COMPANY_SLUG) throw new Error('SMTP is not configured for this organisation.');
    const result = await sendSmtpEmail(message, 'inventory');
    if (!result.accepted?.length) throw new Error('The SMTP relay did not accept this message.');
    return;
  }
  await sendMailboxEmail(db, message.companyId, 'onboarding', message);
}

export async function deliverScheduledInventoryReports(db, {
  now = new Date(), send = message => sendInventoryReport(db, message), maxAttempts = 2,
} = {}) {
  const tally = { sent: 0, failed: 0, skipped: 0 };
  const schema = db.prepare(`select count(*) as tables from sqlite_schema where type='table'
    and name in ('scheduled_inventory_reports','scheduled_inventory_deliveries')`).get();
  if (schema.tables !== 2) return tally;
  const schedules = db.prepare(`select reports.* from scheduled_inventory_reports reports
    join companies on companies.id=reports.company_id where companies.status='active'`).all();
  const activeRevision = db.prepare(`select 1 from scheduled_inventory_reports reports
    join companies on companies.id=reports.company_id
    where reports.company_id=? and reports.revision=? and companies.status='active'`);
  const prior = db.prepare('select recipient_email from scheduled_inventory_deliveries where company_id=? and slot=?');
  const claim = db.prepare(`insert into scheduled_inventory_deliveries (company_id,slot,recipient_email,status,attempted_at)
    values (?,?,?,'sending',?) on conflict(company_id,slot,recipient_email) do nothing`);
  const finish = db.prepare(`update scheduled_inventory_deliveries set status=?
    where company_id=? and slot=? and recipient_email=? and status='sending'`);
  const tryClaim = db.transaction((companyId, revision, slot, email, report) => {
    if (!activeRevision.get(companyId, revision)) return false;
    if (!eligibleInventoryRecipients(db, companyId, report).some(recipient => recipient.email === email)) return false;
    return claim.run(companyId, slot, email, now.toISOString()).changes === 1;
  });
  for (const row of schedules) {
    const companyId = row.company_id;
    let delivery, report, slot;
    try {
      delivery = JSON.parse(row.delivery_json);
      slot = scheduledInventorySlot(delivery, now, row.updated_at);
      if (!slot) continue;
      report = JSON.parse(row.report_json);
      if (!Array.isArray(delivery.recipients) || !Array.isArray(report?.columns)) throw new Error('Invalid saved report.');
    } catch {
      tally.skipped++;
      continue;
    }
    const attempted = new Set(prior.all(companyId, slot).map(item => item.recipient_email));
    const eligible = new Set(eligibleInventoryRecipients(db, companyId, report).map(item => item.email));
    const recipients = [...new Set(delivery.recipients)].filter(email => !attempted.has(email) && eligible.has(email));
    if (!recipients.length) continue;
    let content;
    try {
      const workbook = buildInventoryWorkbook(db, companyId, report);
      content = await inventoryWorkbookBuffer(workbook);
    } catch {
      // Record the failure against each due recipient so an oversized or invalid workbook does not repeat every cycle.
    }
    for (const to of recipients) {
      if (tally.sent + tally.failed >= maxAttempts) return tally;
      if (!tryClaim.immediate(companyId, row.revision, slot, to, report)) continue;
      // Do not automatically repeat an attempted send. A network failure can occur after the relay accepts it.
      let status = 'failed';
      try {
        if (!content) throw new Error('Unable to build the inventory attachment.');
        await send(inventoryMessage(companyId, to, report, content, slot));
        status = 'sent';
      } catch { /* Report the delivery outcome without writing recipient or transport details to worker logs. */ }
      finish.run(status, companyId, slot, to);
      tally[status]++;
    }
  }
  return tally;
}
