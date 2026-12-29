import "server-only";
import { migrateMailboxSettings } from "../microsoft/mailbox-settings.mjs";

import crypto from "node:crypto";
import { singleEmail, type getSessionUser } from "@/lib/auth/auth-store";
import { getDb, randomId } from "@/lib/database/assets-db";
import { AssetManagementConflictError, AssetManagementError, AssetManagementNotFoundError, assignAsset, migrateAssetManagementSchema, returnAsset } from "@/lib/assets/asset-management";
import { notifyOwners } from "@/lib/operations/asset-operations";
import { sendHandoverEmail, type HandoverEmailDevice, type WorkflowEmailDraft } from "@/lib/email/mailer";

// Grouped equipment handovers: one record, one confirmation link and one issue email per set of devices.
// Temporary = the allocation has an expected return date; "make permanent" clears it.
type SessionUser = NonNullable<ReturnType<typeof getSessionUser>>;
type RequestRow = { id: string; status: string; version: number };
export type HandoverEmailDraft = WorkflowEmailDraft & { directSend?: { id: string; expectedVersion: number; token: string } };
const statusLabels: Record<string, string> = { awaiting: "Awaiting confirmation", returned: "Returned without confirmation", returned_problem: "Returned after problem reported", received: "Received", problem: "Problem reported", cancelled: "Cancelled" };
const deliveryLabels: Record<string, string> = { posted: "Posted / courier", in_person: "In person" };
const invalidLink = "This handover link is invalid or has expired.";

function company(actor: SessionUser) {
  if (!actor.companyId) throw new AssetManagementError("Organisation context is required.");
  return actor.companyId;
}

function clean(value: unknown, limit = 500) {
  const result = typeof value === "string" ? value.trim() : "";
  if (result.length > limit) throw new AssetManagementError(`Text must be ${limit} characters or fewer.`);
  return result;
}

function expectedVersion(value: unknown) {
  if (!Number.isInteger(value) || Number(value) < 1) throw new AssetManagementError("Refresh the handover before saving it.");
  return Number(value);
}

const hash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
const staffName = (actor: SessionUser) => `${actor.firstName || ""} ${actor.lastName || ""}`.trim() || actor.email;
const nowIso = () => new Date().toISOString();

function newToken() {
  const token = crypto.randomBytes(32).toString("base64url");
  return { token, tokenHash: hash(token), expiresAt: new Date(Date.now() + 7 * 86400000).toISOString() };
}

function logEvent(companyId: string, requestId: string, action: string, notes: string, actorUserId: string | null, actorName: string, allocationId: string | null = null) {
  getDb().prepare(`insert into asset_handover_events
    (id,company_id,request_id,allocation_id,action,notes,actor_user_id,actor_name,created_at) values (?,?,?,?,?,?,?,?,?)`)
    .run(randomId("handover_event"), companyId, requestId, allocationId, action, notes, actorUserId, actorName, nowIso());
}

function devices(companyId: string, requestId: string) {
  return getDb().prepare(`select items.allocation_id as allocationId,assets.id as assetId,assets.name as assetTag,assets.type as assetType,
    coalesce(assets.brand,'') as brand,coalesce(assets.model,'') as model,upper(coalesce(assets.serial_number,'')) as serialNumber,
    coalesce(allocations.expected_return_at,'') as expectedReturnAt,coalesce(allocations.returned_at,'') as returnedAt
    from asset_handover_items items
    join asset_allocations allocations on allocations.id=items.allocation_id and allocations.company_id=items.company_id
    join assets on assets.id=allocations.asset_id and assets.company_id=allocations.company_id
    where items.company_id=? and items.request_id=? order by lower(assets.name)`).all(companyId, requestId) as Array<HandoverEmailDevice & { allocationId: string; assetId: string }>;
}

// Derive the current state for every return route, including historical returns.
// Keep the original acknowledgement and any complaint in the audit record.
const activeDevices = `exists (
  select 1 from asset_handover_items i
  join asset_allocations a on a.company_id=i.company_id and a.id=i.allocation_id
  where i.company_id=requests.company_id and i.request_id=requests.id and a.returned_at is null
)`;
const effectiveStatus = `case when requests.status in ('awaiting','problem') and not ${activeDevices}
  then case requests.status when 'problem' then 'returned_problem' else 'returned' end
  else requests.status end`;

function loadRequest(companyId: string, id: string) {
  const row = getDb().prepare(`select id,${effectiveStatus} as status,version from asset_handover_requests requests where id=? and company_id=?`).get(id, companyId) as RequestRow | undefined;
  if (!row) throw new AssetManagementNotFoundError("Handover not found.");
  return row;
}

function bump(companyId: string, id: string, version: number, sets = "", params: unknown[] = [], guard = "") {
  const changed = getDb().prepare(`update asset_handover_requests as requests set ${sets}${sets ? "," : ""}updated_at=?,version=version+1
    where id=? and company_id=? and version=?${guard ? ` and ${guard}` : ""}`).run(...params, nowIso(), id, companyId, version);
  if (!changed.changes) throw new AssetManagementConflictError({ id });
}

function requestDevice(companyId: string, requestId: string, allocationId: string) {
  const item = devices(companyId, requestId).find((device) => device.allocationId === allocationId);
  if (!item) throw new AssetManagementNotFoundError("That device is not on this handover.");
  return item;
}

/** Groups active allocations of one employee into a new handover. Runs inside the caller's transaction. */
export function issueHandover(employeeId: string, allocationIds: string[], options: { delivery: string; location: string; notes: string }, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const database = getDb();
  const ids = [...new Set(allocationIds)];
  if (!Object.hasOwn(deliveryLabels, options.delivery)) throw new AssetManagementError("Choose posted or in-person delivery.");
  if (!ids.length) throw new AssetManagementError("Add at least one device to the handover.");
  return database.transaction(() => {
    const valid = database.prepare(`select 1 from asset_allocations allocations where allocations.id=? and allocations.company_id=?
      and allocations.employee_id=? and allocations.returned_at is null and not exists
      (select 1 from asset_handover_items items where items.company_id=allocations.company_id and items.allocation_id=allocations.id)`);
    if (ids.some((id) => !valid.get(id, companyId, employeeId)))
      throw new AssetManagementError("Every device must be an active assignment for this employee and not already on a handover.");
    const id = randomId("handover_request");
    const { token, tokenHash, expiresAt } = newToken();
    const now = nowIso();
    const location = options.location || String(database.prepare(`select coalesce(assets.location,'') from asset_allocations allocations
      join assets on assets.id=allocations.asset_id and assets.company_id=allocations.company_id where allocations.id=? and allocations.company_id=?`).pluck().get(ids[0], companyId) || "");
    database.prepare(`insert into asset_handover_requests
      (id,company_id,employee_id,delivery,location,notes,status,token_hash,expires_at,created_by,created_at,updated_at)
      values (?,?,?,?,?,?,'awaiting',?,?,?,?,?)`).run(id, companyId, employeeId, options.delivery, location, options.notes, tokenHash, expiresAt, actor.id, now, now);
    const item = database.prepare("insert into asset_handover_items (request_id,company_id,allocation_id) values (?,?,?)");
    for (const allocationId of ids) item.run(id, companyId, allocationId);
    logEvent(companyId, id, "issued", `${ids.length} device${ids.length === 1 ? "" : "s"} · ${deliveryLabels[options.delivery]}${location ? ` · ${location}` : ""}${options.notes ? ` · ${options.notes}` : ""}`, actor.id, staffName(actor));
    return { id, token };
  })();
}

function createHandoverRecord(input: Record<string, unknown>, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const employeeId = clean(input.employeeId);
  const delivery = clean(input.delivery);
  const location = clean(input.location, 120);
  const notes = clean(input.notes, 2000);
  const rows = Array.isArray(input.devices) ? input.devices : [];
  if (!employeeId) throw new AssetManagementError("Choose the employee receiving the devices.");
  if (!rows.length || rows.length > 50) throw new AssetManagementError("Add between 1 and 50 devices.");
  if (!location || !getDb().prepare("select 1 from company_reference_items where company_id=? and type='location' and name=? collate nocase").get(companyId, location))
    throw new AssetManagementError("Choose a location configured in Administration.");
  const today = nowIso().slice(0, 10);
  const selected = rows.map((row) => {
    const value = row && typeof row === "object" ? row as Record<string, unknown> : {};
    const assetId = clean(value.assetId);
    const expectedReturnAt = clean(value.expectedReturnAt);
    if (!assetId) throw new AssetManagementError("Choose a valid device.");
    if (expectedReturnAt && (!/^\d{4}-\d{2}-\d{2}$/.test(expectedReturnAt) || !Number.isFinite(Date.parse(`${expectedReturnAt}T00:00:00Z`)) || new Date(`${expectedReturnAt}T00:00:00Z`).toISOString().slice(0, 10) !== expectedReturnAt))
      throw new AssetManagementError("Enter a valid return date for each temporary device.");
    if (expectedReturnAt && expectedReturnAt < today) throw new AssetManagementError("A temporary device's return date cannot be in the past.");
    return { assetId, expectedReturnAt };
  });
  if (new Set(selected.map((row) => row.assetId)).size !== selected.length) throw new AssetManagementError("Each device can be added once.");
  return getDb().transaction(() => {
    const allocationIds = selected.map((row) => assignAsset({ employeeId, assetId: row.assetId, expectedReturnAt: row.expectedReturnAt, handoverNotes: notes }, actor).id);
    return issueHandover(employeeId, allocationIds, { delivery, location, notes }, actor);
  })();
}

function emailContext(companyId: string, requestId: string) {
  const row = getDb().prepare(`select requests.delivery,requests.location,requests.notes,${effectiveStatus} as status,requests.created_at as createdAt,
    employees.full_name as employeeName,coalesce(employees.employee_id,'') as employeeNumber,
    lower(coalesce(employees.work_email,'')) as employeeEmail,lower(coalesce(managers.email,legacy.work_email,'')) as managerEmail,
    lower(coalesce(companies.it_support_email,'')) as itSupportEmail,
    coalesce(nullif(trim(coalesce(users.first_name,'')||' '||coalesce(users.last_name,'')),''),users.email,'') as issuedBy
    from asset_handover_requests requests
    join asset_employees employees on employees.id=requests.employee_id and employees.company_id=requests.company_id
    left join asset_reporting_managers managers on managers.id=employees.reporting_manager_id and managers.company_id=employees.company_id
    left join asset_employees legacy on legacy.id=employees.manager_employee_id and legacy.company_id=employees.company_id
    join companies on companies.id=requests.company_id left join users on users.id=requests.created_by
    where requests.id=? and requests.company_id=?`).get(requestId, companyId) as Record<string, string> | undefined;
  if (!row) throw new AssetManagementNotFoundError("Handover not found.");
  const valid = (email: string) => (email && singleEmail(email) ? email : "");
  return {
    employeeName: row.employeeName,
    employeeEmail: valid(row.employeeEmail),
    staff: [valid(row.itSupportEmail), valid(row.managerEmail)].filter(Boolean),
    details: [
      ["Employee", row.employeeNumber ? `${row.employeeName} (${row.employeeNumber})` : row.employeeName],
      ["Delivery", deliveryLabels[row.delivery] || row.delivery],
      ["Location", row.location],
      ["Issued by", row.issuedBy],
      ["Issued on", row.createdAt.slice(0, 10)],
      ["Status", statusLabels[row.status] || row.status],
      ["Notes", row.notes],
    ] as Array<[string, string]>,
    devices: devices(companyId, requestId),
  };
}

function queueEmail(companyId: string, to: string, subject: string, body: string) {
  migrateMailboxSettings(getDb());
  getDb().prepare(`insert into asset_notification_outbox
    (id,company_id,recipient_email,subject,body,status,next_attempt_at,created_at,mail_kind)
    values (?,?,?,?,?,'pending',?,?,'onboarding')`).run(randomId("outbox"), companyId, to, subject, body, nowIso(), nowIso());
}

function handoverLinkMessage(companyId: string, context: ReturnType<typeof emailContext>, token: string) {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
  return { companyId, to: context.employeeEmail, cc: [], subject: `Equipment handover: please confirm receipt`,
      heading: "Equipment handover", intro: `Hello ${context.employeeName},\n\nIT has issued the devices below to you. Please confirm whether you received them.`,
      details: context.details, devices: context.devices, link: `${appUrl}/handover?token=${encodeURIComponent(token)}` };
}

/** Emails the one-time link to the employee only. Never queued, so the raw token is not stored. */
async function sendLink(companyId: string, requestId: string, token: string, actorId: string | null, actorName: string, context?: ReturnType<typeof emailContext>) {
  try { context ??= emailContext(companyId, requestId); }
  catch { logEvent(companyId, requestId, "link_failed", "The confirmation link could not be prepared. Use Prepare new confirmation email.", actorId, actorName); return false; }
  if (!context.employeeEmail) {
    logEvent(companyId, requestId, "link_not_sent", "The employee has no work email. Record receipt in person.", actorId, actorName);
    return false;
  }
  try {
    await sendHandoverEmail(handoverLinkMessage(companyId, context, token));
    logEvent(companyId, requestId, "link_sent", `Confirmation link emailed to ${context.employeeEmail}.`, actorId, actorName);
    return true;
  } catch {
    logEvent(companyId, requestId, "link_failed", `The confirmation link could not be emailed to ${context.employeeEmail}. Use Prepare new confirmation email.`, actorId, actorName);
    return false;
  }
}

/** Sends details without the link to the employee, IT support and manager. Failed sends are queued (no token in the body). */
async function sendNotice(companyId: string, requestId: string, headline: string, detail: string, includeEmployee: boolean, actorId: string | null, actorName: string) {
  // Runs after the change is committed: never let an email problem turn a saved change into an error response.
  try { await deliverNotice(companyId, requestId, headline, detail, includeEmployee, actorId, actorName); }
  catch { logEvent(companyId, requestId, "notice_failed", `${headline}: the email copy could not be prepared or queued.`, actorId, actorName); }
}

async function deliverNotice(companyId: string, requestId: string, headline: string, detail: string, includeEmployee: boolean, actorId: string | null, actorName: string) {
  const context = emailContext(companyId, requestId);
  const recipients = [...new Set([context.employeeEmail, ...context.staff].filter(email => email && (includeEmployee || email !== context.employeeEmail)))];
  if (!recipients.length) return logEvent(companyId, requestId, "notice_not_sent", `${headline}: no recipient email addresses are configured.`, actorId, actorName);
  const subject = `Equipment handover: ${context.employeeName} · ${headline}`;
  const intro = detail ? `${headline}.\n\n${detail}` : `${headline}.`;
  try {
    await sendHandoverEmail({ companyId, to: recipients[0], cc: recipients.slice(1), subject, heading: "Equipment handover", intro, details: context.details, devices: context.devices });
    logEvent(companyId, requestId, "notice_sent", `${headline}: emailed ${recipients.join(", ")}.`, actorId, actorName);
  } catch {
    // ponytail: the outbox has no cc, so the fallback queues one plain-text copy per recipient.
    const deviceDetails = context.devices.map((item) => {
      const details = [item.assetType, [item.brand, item.model].filter(Boolean).join(" "), item.serialNumber && `Serial ${item.serialNumber}`, item.returnedAt ? `Returned ${item.returnedAt}` : item.expectedReturnAt ? `Temporary until ${item.expectedReturnAt}` : "Permanent"].filter(Boolean).join(" · ");
      return `- ${item.assetTag}${details ? `: ${details}` : ""}`;
    }).join("\n") || "- No device details recorded.";
    const body = `${intro}\n\n${context.details.map(([label, value]) => `${label}: ${value || "—"}`).join("\n")}\n\nDevices:\n${deviceDetails}`;
    for (const to of recipients) queueEmail(companyId, to, subject.replace(/[\r\n]+/g, " "), body);
    logEvent(companyId, requestId, "notice_queued", `${headline}: email delivery failed and was queued for ${recipients.join(", ")}.`, actorId, actorName);
  }
}

/** Issue emails for a newly created handover: link to the employee, details to IT support and the manager. */
export async function notifyIssuedHandover(actor: SessionUser, requestId: string, token: string) {
  const companyId = company(actor);
  const enabled = getDb().prepare("select assignment_emails_enabled from companies where id=?").pluck().get(companyId);
  const linkEmailed = enabled === 1 && await sendLink(companyId, requestId, token, actor.id, staffName(actor));
  if (!enabled) logEvent(companyId, requestId, "link_not_sent", "Automatic asset assignment emails are paused for this organisation.", actor.id, staffName(actor));
  await sendNotice(companyId, requestId, "Devices issued", "", false, actor.id, staffName(actor));
  return linkEmailed;
}

export async function draftIssuedHandover(actor: SessionUser, requestId: string, token: string, includeStaff = true, draftVersion?: number) {
  const companyId = company(actor);
  const context = emailContext(companyId, requestId);
  const drafts: HandoverEmailDraft[] = [];
  if (context.employeeEmail) {
    const draft = await sendHandoverEmail(handoverLinkMessage(companyId, context, token), true);
    drafts.push(draftVersion === undefined ? draft : { ...draft, directSend: { id: requestId, expectedVersion: draftVersion, token } });
    logEvent(companyId, requestId, "link_prepared", "Confirmation email prepared for Outlook.", actor.id, staffName(actor));
  }
  if (includeStaff) drafts.push(...await handoverStaffDrafts(companyId, context));
  return drafts;
}

async function handoverStaffDrafts(companyId: string, context: ReturnType<typeof emailContext>) {
  const staff = [...new Set(context.staff)].filter((email) => email !== context.employeeEmail);
  if (!staff.length) return [];
  return [await sendHandoverEmail({
    companyId, to: staff[0], cc: staff.slice(1), subject: "Equipment handover: " + context.employeeName + " · Devices issued",
    heading: "Equipment handover", intro: "Devices issued.", details: context.details, devices: context.devices,
  }, true)];
}

export async function reviewHandoverStaffEmail(input: Record<string, unknown>, actor: SessionUser) {
  const companyId = company(actor);
  const id = clean(input.id);
  const request = loadRequest(companyId, id);
  if (request.status !== "awaiting" && request.status !== "problem") throw new AssetManagementError("Only an open handover has a staff issue email.");
  return { emailDrafts: await handoverStaffDrafts(companyId, emailContext(companyId, id)) };
}

export async function createHandover(input: Record<string, unknown>, actor: SessionUser) {
  const created = createHandoverRecord(input, actor);
  if (input.draftOnly === true) return { id: created.id, emailDrafts: await draftIssuedHandover(actor, created.id, created.token, true, 1) };
  return { id: created.id, linkEmailed: await notifyIssuedHandover(actor, created.id, created.token) };
}

export async function recordHandoverInPerson(input: Record<string, unknown>, actor: SessionUser) {
  const companyId = company(actor);
  const id = clean(input.id);
  const version = expectedVersion(input.expectedVersion);
  const typedName = clean(input.typedName, 120);
  const notes = clean(input.notes, 1000);
  const request = loadRequest(companyId, id);
  if (!["awaiting", "problem"].includes(request.status)) throw new AssetManagementError("Only an open handover can be marked received.");
  if (!typedName) throw new AssetManagementError("Enter the employee's full name as confirmed in person.");
  if (request.status === "problem" && !notes) throw new AssetManagementError("Add a resolution note for the reported problem.");
  getDb().transaction(() => {
    bump(companyId, id, version, "status='received',typed_name=?,responded_at=?,token_hash=null", [typedName, nowIso()], activeDevices);
    if (request.status === "problem") logEvent(companyId, id, "problem_resolved", notes, actor.id, staffName(actor));
    logEvent(companyId, id, "received_in_person", `${typedName} confirmed receipt in person.${notes && request.status !== "problem" ? ` ${notes}` : ""}`, actor.id, staffName(actor));
  })();
  await sendNotice(companyId, id, "Receipt confirmed in person", `${typedName} confirmed receipt in person with ${staffName(actor)}.`, true, actor.id, staffName(actor));
  return { id, version: version + 1 };
}

export async function resendHandoverLink(input: Record<string, unknown>, actor: SessionUser) {
  const companyId = company(actor);
  const id = clean(input.id);
  const version = expectedVersion(input.expectedVersion);
  const notes = clean(input.notes, 1000);
  const request = loadRequest(companyId, id);
  if (!["awaiting", "problem"].includes(request.status)) throw new AssetManagementError("Only an open handover can be resent.");
  if (request.status === "problem" && !notes) throw new AssetManagementError("Add a resolution note for the reported problem.");
  if (!emailContext(companyId, id).employeeEmail) throw new AssetManagementError("This employee has no work email. Record receipt in person instead.");
  const { token, tokenHash, expiresAt } = newToken();
  getDb().transaction(() => {
    bump(companyId, id, version, "status='awaiting',token_hash=?,expires_at=?", [tokenHash, expiresAt], activeDevices);
    if (request.status === "problem") logEvent(companyId, id, "problem_resolved", notes, actor.id, staffName(actor));
    logEvent(companyId, id, "link_reissued", "A new confirmation link was issued; earlier links no longer work.", actor.id, staffName(actor));
  })();
  if (input.draftOnly === true) return { id, version: version + 1, emailDrafts: await draftIssuedHandover(actor, id, token, false, version + 1) };
  return { id, version: version + 1, linkEmailed: await sendLink(companyId, id, token, actor.id, staffName(actor)) };
}

export async function sendPreparedHandoverLink(input: Record<string, unknown>, actor: SessionUser) {
  const companyId = company(actor);
  const id = clean(input.id);
  const version = expectedVersion(input.expectedVersion);
  const token = clean(input.token, 43);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new AssetManagementError(invalidLink);
  const database = getDb();
  const context = database.transaction(() => {
    const request = loadRequest(companyId, id);
    if (request.status !== "awaiting") throw new AssetManagementError(invalidLink);
    if (request.version !== version) throw new AssetManagementConflictError({ id, version: request.version });
    const valid = database.prepare(`select 1 from asset_handover_requests
      where company_id=? and id=? and status='awaiting' and token_hash=? and expires_at>?`).get(companyId, id, hash(token), nowIso());
    if (!valid) throw new AssetManagementError("This confirmation link has expired or is no longer current. Prepare a new confirmation email.");
    const draftContext = emailContext(companyId, id);
    if (!draftContext.employeeEmail || draftContext.employeeEmail !== clean(input.expectedRecipient))
      throw new AssetManagementError("The employee's work email has changed or is missing. Prepare a new confirmation email.");
    const lastLinkEvent = database.prepare(`select action from asset_handover_events where company_id=? and request_id=?
      and action in ('link_reissued', 'link_direct_send_started') order by rowid desc limit 1`).pluck().get(companyId, id);
    if (lastLinkEvent === "link_direct_send_started")
      throw new AssetManagementError("Direct sending was already attempted for this link. Check the handover history.");
    logEvent(companyId, id, "link_direct_send_started", "Direct confirmation email requested.", actor.id, staffName(actor));
    return draftContext;
  }).immediate();
  return { linkEmailed: await sendLink(companyId, id, token, actor.id, staffName(actor), context) };
}

export async function cancelHandover(input: Record<string, unknown>, actor: SessionUser) {
  const companyId = company(actor);
  const id = clean(input.id);
  const version = expectedVersion(input.expectedVersion);
  const notes = clean(input.notes, 1000);
  const request = loadRequest(companyId, id);
  if (!["returned", "returned_problem"].includes(request.status)) throw new AssetManagementError("Only an unconfirmed handover with all devices returned can be cancelled.");
  if (!notes) throw new AssetManagementError("Explain why the handover is being cancelled.");
  if (devices(companyId, id).some((device) => !device.returnedAt))
    throw new AssetManagementError("Record the return of every device before cancelling. Cancelling does not return devices to stock.");
  getDb().transaction(() => {
    bump(companyId, id, version, "status='cancelled',token_hash=null");
    logEvent(companyId, id, "cancelled", notes, actor.id, staffName(actor));
  })();
  await sendNotice(companyId, id, "Handover cancelled", notes, true, actor.id, staffName(actor));
  return { id, version: version + 1 };
}

export async function makeHandoverDevicePermanent(input: Record<string, unknown>, actor: SessionUser) {
  const companyId = company(actor);
  const id = clean(input.id);
  const version = expectedVersion(input.expectedVersion);
  const notes = clean(input.notes, 1000);
  loadRequest(companyId, id);
  const device = requestDevice(companyId, id, clean(input.allocationId));
  if (device.returnedAt || !device.expectedReturnAt) throw new AssetManagementError("Only an active temporary device can be made permanent.");
  getDb().transaction(() => {
    const changed = getDb().prepare(`update asset_allocations set expected_return_at=null,updated_at=?
      where id=? and company_id=? and returned_at is null and expected_return_at is not null`).run(nowIso(), device.allocationId, companyId);
    if (!changed.changes) throw new AssetManagementConflictError({ id });
    bump(companyId, id, version);
    logEvent(companyId, id, "made_permanent", `${device.assetTag}: temporary until ${device.expectedReturnAt}, now permanent.${notes ? ` ${notes}` : ""}`, actor.id, staffName(actor), device.allocationId);
  })();
  await sendNotice(companyId, id, `${device.assetTag} is now a permanent device`, notes, true, actor.id, staffName(actor));
  return { id, version: version + 1 };
}

export async function returnHandoverDevice(input: Record<string, unknown>, actor: SessionUser) {
  const companyId = company(actor);
  const id = clean(input.id);
  const version = expectedVersion(input.expectedVersion);
  loadRequest(companyId, id);
  const device = requestDevice(companyId, id, clean(input.allocationId));
  if (device.returnedAt) throw new AssetManagementError("This device has already been returned.");
  const notes = clean(input.returnNotes, 1000);
  getDb().transaction(() => {
    const returned = returnAsset({ allocationId: device.allocationId, resultingStatus: input.resultingStatus, conditionAtReturn: input.conditionAtReturn, returnedLocation: input.returnedLocation, returnNotes: notes }, actor);
    bump(companyId, id, version);
    logEvent(companyId, id, "device_returned", `${device.assetTag} received back by IT · condition ${returned.condition} · now ${returned.resultingStatus}${clean(input.returnedLocation) ? ` at ${clean(input.returnedLocation)}` : ""}.${notes ? ` ${notes}` : ""}`, actor.id, staffName(actor), device.allocationId);
  })();
  await sendNotice(companyId, id, `${device.assetTag} returned to IT`, notes, true, actor.id, staffName(actor));
  return { id, version: version + 1 };
}

export function listHandoverWorkspace(actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const database = getDb();
  const recent = "select id from asset_handover_requests where company_id=? order by datetime(updated_at) desc limit 500";
  return {
    requests: database.prepare(`select requests.id,requests.employee_id as employeeId,employees.full_name as employeeName,
      coalesce(employees.work_email,'') as employeeEmail,requests.delivery,requests.location,requests.notes,${effectiveStatus} as status,
      coalesce(requests.expires_at,'') as expiresAt,coalesce(requests.typed_name,'') as typedName,
      coalesce(requests.problem_reason,'') as problemReason,coalesce(requests.responded_at,'') as respondedAt,
      requests.created_at as createdAt,requests.version
      from asset_handover_requests requests join asset_employees employees on employees.id=requests.employee_id and employees.company_id=requests.company_id
      where requests.company_id=? and requests.id in (${recent}) order by datetime(requests.updated_at) desc`).all(companyId, companyId),
    items: database.prepare(`select items.request_id as requestId,items.allocation_id as allocationId,assets.id as assetId,assets.name as assetTag,
      assets.type as assetType,coalesce(nullif(assets.health,''),allocations.condition_at_assignment,'') as condition,coalesce(assets.brand,'') as brand,coalesce(assets.model,'') as model,upper(coalesce(assets.serial_number,'')) as serialNumber,
      coalesce(allocations.expected_return_at,'') as expectedReturnAt,coalesce(allocations.returned_at,'') as returnedAt
      from asset_handover_items items join asset_allocations allocations on allocations.id=items.allocation_id and allocations.company_id=items.company_id
      join assets on assets.id=allocations.asset_id and assets.company_id=allocations.company_id
      where items.company_id=? and items.request_id in (${recent}) order by lower(assets.name)`).all(companyId, companyId),
    events: database.prepare(`select id,request_id as requestId,action,notes,actor_name as actorName,created_at as createdAt
      from asset_handover_events where company_id=? and request_id in (${recent}) order by datetime(created_at) desc`).all(companyId, companyId),
    employees: database.prepare(`select employees.id,employees.full_name as fullName,coalesce(employees.employee_id,'') as employeeNumber,
      coalesce(employees.work_email,'') as email,coalesce(managers.full_name,legacy.full_name,'') as managerName,
      coalesce(managers.email,legacy.work_email,'') as managerEmail
      from asset_employees employees
      left join asset_reporting_managers managers on managers.id=employees.reporting_manager_id and managers.company_id=employees.company_id
      left join asset_employees legacy on legacy.id=employees.manager_employee_id and legacy.company_id=employees.company_id
      where employees.company_id=? and employees.status='Active' order by lower(employees.full_name)`).all(companyId),
    currentDevices: database.prepare(`select allocations.id as allocationId,allocations.employee_id as employeeId,assets.name as assetTag,
      assets.type as assetType,coalesce(allocations.expected_return_at,'') as expectedReturnAt,allocations.assigned_at as assignedAt
      from asset_allocations allocations join assets on assets.id=allocations.asset_id and assets.company_id=allocations.company_id
      where allocations.company_id=? and allocations.returned_at is null order by lower(assets.name)`).all(companyId),
  };
}

/** Public view for a valid link: an explicit allowlist, no emails, serials or company identifiers. */
export function getPublicHandoverRequest(token: string) {
  migrateAssetManagementSchema();
  const row = getDb().prepare(`select requests.id,requests.company_id as companyId,requests.delivery,requests.location,requests.notes,
    requests.created_at as issuedAt,employees.full_name as employeeName,
    coalesce(nullif(trim(coalesce(users.first_name,'')||' '||coalesce(users.last_name,'')),''),'IT') as issuedBy
    from asset_handover_requests requests
    join asset_employees employees on employees.id=requests.employee_id and employees.company_id=requests.company_id
    left join users on users.id=requests.created_by
    where requests.token_hash=? and requests.status='awaiting' and requests.expires_at>? and ${activeDevices}`).get(hash(token), nowIso()) as Record<string, string> | undefined;
  if (!row) return null;
  return {
    employeeName: row.employeeName,
    delivery: deliveryLabels[row.delivery] || row.delivery,
    location: row.location,
    notes: row.notes,
    issuedAt: row.issuedAt,
    issuedBy: row.issuedBy,
    devices: devices(row.companyId, row.id).map((device) => ({
      assetTag: device.assetTag, assetType: device.assetType, brand: device.brand, model: device.model, temporaryUntil: device.expectedReturnAt,
    })),
  };
}

/** Records Yes / No from the public link in one guarded update. Returns null when the token is not a grouped handover. */
export async function respondToHandoverRequest(token: string, input: Record<string, unknown>) {
  migrateAssetManagementSchema();
  const database = getDb();
  const tokenHash = hash(token);
  const now = nowIso();
  const row = database.prepare(`select requests.id,requests.company_id as companyId,requests.version,employees.full_name as employeeName
    from asset_handover_requests requests join asset_employees employees on employees.id=requests.employee_id and employees.company_id=requests.company_id
    where requests.token_hash=? and requests.status='awaiting' and requests.expires_at>? and ${activeDevices}`).get(tokenHash, now) as { id: string; companyId: string; version: number; employeeName: string } | undefined;
  if (!row) return null;
  const decision = clean(input.decision);
  const typedName = clean(input.typedName, 120);
  const reason = clean(input.reason, 1000);
  if (!typedName) throw new AssetManagementError("Type your full name to confirm your response.");
  if (!["accepted", "disputed"].includes(decision)) throw new AssetManagementError("Choose Yes or No.");
  if (decision === "disputed" && !reason) throw new AssetManagementError("Tell IT what is wrong.");
  const status = decision === "accepted" ? "received" : "problem";
  database.transaction(() => {
    // A later Yes keeps the earlier complaint on the record (problem_reason is only ever added).
    const changed = database.prepare(`update asset_handover_requests as requests set status=?,typed_name=?,problem_reason=coalesce(?,problem_reason),responded_at=?,token_hash=null,
      updated_at=?,version=version+1 where id=? and token_hash=? and status='awaiting' and expires_at>? and ${activeDevices}`)
      .run(status, typedName, reason || null, now, now, row.id, tokenHash, now);
    if (!changed.changes) throw new AssetManagementError(invalidLink);
    logEvent(row.companyId, row.id, status === "received" ? "confirmed" : "problem_reported",
      status === "received" ? `${typedName} confirmed receipt using the email link.` : reason, null, typedName);
  })();
  if (status === "problem") notifyOwners(row.companyId, "handover", `Handover problem reported: ${row.employeeName}`, reason, "/handovers", `handover-problem:${row.id}:${row.version}`);
  await sendNotice(row.companyId, row.id, status === "received" ? "Receipt confirmed" : "Problem reported",
    status === "received" ? `${typedName} confirmed receipt using the email link.` : `${typedName} reported: ${reason}`, true, null, typedName);
  return { status: status === "received" ? "accepted" : "disputed" };
}
