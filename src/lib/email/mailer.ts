import "server-only";

import { getDb } from "@/lib/database/assets-db";
import { sendMailboxEmail, sendSmtpEmail, smtpSettings } from "../microsoft/microsoft-mail.mjs";

export function invitationEmailConfigured() {
  try { smtpSettings(); return true; } catch { return false; }
}

export function accountSetupUrl(token: string) {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://localhost").replace(/\/$/, "");
  return `${appUrl}/verify-email?token=${encodeURIComponent(token)}`;
}

export async function sendOperationalEmail(input: { to: string; subject: string; text: string; companyId?: string; mailKind?: "onboarding" | "offboarding" }) {
  if (input.mailKind) return sendMailboxEmail(getDb(), input.companyId, input.mailKind, input);
  await sendSmtpEmail(input);
}

export async function sendVerificationEmail(input: {
  to: string;
  name: string;
  token: string;
}) {
  const verificationUrl = accountSetupUrl(input.token);
  await sendSmtpEmail({
    to: input.to,
    subject: "Complete your Asset Management account setup",
    text: `Hello ${input.name},\n\nYour Asset Management account is ready. Open the secure link below and enter the temporary password supplied by your administrator:\n\n${verificationUrl}\n\nThe link expires in 24 hours. If you were not expecting this invitation, you can ignore this email.\n\nAsset Management`,
    html: verificationEmailHtml(input.name, verificationUrl),
  });
}

export async function sendPasswordResetEmail(input: { to: string; name: string; token: string }) {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://localhost").replace(/\/$/, "");
  const resetUrl = `${appUrl}/reset-password?token=${encodeURIComponent(input.token)}`;
  await sendOperationalEmail({
    to: input.to,
    subject: "Reset your Asset Management password",
    text: `Hello ${input.name},\n\nYour administrator sent you a password-reset link:\n\n${resetUrl}\n\nThe link expires in one hour and can only be used once. If you were not expecting this email, contact your administrator.\n\nAsset Management`,
  });
}

export async function sendOffboardingEmail(input: {
  companyId: string;
  to: string;
  managerName: string;
  employeeName: string;
  employeeId: string;
  exitDate: string;
  notes: string;
  ticketNumber: string;
  requestedBy: string;
  assets: string[];
}) {

  const assets = input.assets.length
    ? input.assets.join(", ")
    : "No assets currently assigned";
  const notes = input.notes || "No additional notes";
  await sendMailboxEmail(getDb(), input.companyId, "offboarding", {
    to: input.to,
    subject: `Employee offboarding: ${input.employeeName} (${input.employeeId})`,
    text: `Hello ${input.managerName},\n\nOffboarding has started for ${input.employeeName} (${input.employeeId}).\n\nTicket: ${input.ticketNumber}\nRequested by: ${input.requestedBy}\nDate of exit: ${input.exitDate}\nAssets to recover: ${assets}\nNotes: ${notes}\n\nPlease coordinate the required handover and asset recovery.\n\nAsset Management`,
    html: `<!doctype html><html lang="en"><body style="font-family:Arial,Helvetica,sans-serif;color:#172033"><h2>Employee offboarding started</h2><p>Hello ${escapeHtml(input.managerName)},</p><p>Offboarding has started for <strong>${escapeHtml(input.employeeName)} (${escapeHtml(input.employeeId)})</strong>.</p><table cellspacing="0" cellpadding="7"><tr><td><strong>Ticket</strong></td><td>${escapeHtml(input.ticketNumber)}</td></tr><tr><td><strong>Requested by</strong></td><td>${escapeHtml(input.requestedBy)}</td></tr><tr><td><strong>Date of exit</strong></td><td>${escapeHtml(input.exitDate)}</td></tr><tr><td><strong>Assets to recover</strong></td><td>${escapeHtml(assets)}</td></tr><tr><td><strong>Notes</strong></td><td style="white-space:pre-wrap">${escapeHtml(notes)}</td></tr></table><p>Please coordinate the required handover and asset recovery.</p><p>Asset Management</p></body></html>`,
  });
}

export async function sendManagerLifecycleEmail(input: {
  companyId: string;
  to: string;
  managerName: string;
  employeeName: string;
  employeeId: string;
  event: "onboarding" | "assignment";
  assetTag?: string;
}) {

  const action =
    input.event === "onboarding"
      ? "has been added to Asset Management"
      : `has been assigned device ${input.assetTag || ""}`;
  await sendMailboxEmail(getDb(), input.companyId, "onboarding", {
    to: input.to,
    subject: `${input.event === "onboarding" ? "Employee onboarding" : "Device assignment"}: ${input.employeeName}`,
    text: `Hello ${input.managerName},\n\n${input.employeeName} (${input.employeeId}) ${action}.\n\nAsset Management`,
    html: `<!doctype html><html lang="en"><body style="font-family:Arial,Helvetica,sans-serif;color:#172033"><h2>${input.event === "onboarding" ? "Employee onboarding" : "Device assignment"}</h2><p>Hello ${escapeHtml(input.managerName)},</p><p><strong>${escapeHtml(input.employeeName)} (${escapeHtml(input.employeeId)})</strong> ${escapeHtml(action)}.</p><p>Asset Management</p></body></html>`,
  });
}

type DispatchDevice = {
  assetTag: string;
  assetType: string;
  brand: string;
  model: string;
  processor: string;
  ram: string;
  ssd: string;
};

function dispatchDeviceLines(devices: DispatchDevice[]) {
  return devices.map((device) => {
    const model = [device.brand, device.model].filter(Boolean).join(" ");
    const configuration = [
      device.processor && `Processor: ${device.processor}`,
      device.ram && `RAM: ${device.ram}`,
      device.ssd && `Storage: ${device.ssd}`,
    ].filter(Boolean).join("; ");
    return `- ${device.assetTag} — ${device.assetType}${model ? ` — ${model}` : ""}${configuration ? ` — ${configuration}` : ""}`;
  }).join("\n");
}

function dispatchDeviceHtml(devices: DispatchDevice[]) {
  return devices.map((device) => {
    const model = [device.brand, device.model].filter(Boolean).join(" ");
    const configuration = [
      device.processor && `Processor: ${device.processor}`,
      device.ram && `RAM: ${device.ram}`,
      device.ssd && `Storage: ${device.ssd}`,
    ].filter(Boolean).join(" · ");
    return `<li style="margin-bottom:12px"><strong>${escapeHtml(device.assetTag)}</strong> — ${escapeHtml(device.assetType)}${model ? `<br>${escapeHtml(model)}` : ""}${configuration ? `<br><span style="color:#4b5563">${escapeHtml(configuration)}</span>` : ""}</li>`;
  }).join("");
}

export type WorkflowEmailDraft = { to: string; cc: string[]; subject: string; text: string };

export async function sendDispatchRequestEmail(input: {
  companyId: string;
  to: string;
  cc: string[];
  employeeName: string;
  employeeId: string;
  employeeEmail: string;
  sourceLocation: string;
  shippingAddress: string;
  managerName: string;
  managerEmail: string;
  requestedBy: string;
  devices: DispatchDevice[];
}, draftOnly = false): Promise<WorkflowEmailDraft> {

  const deviceText = dispatchDeviceLines(input.devices);
  const deviceHtml = dispatchDeviceHtml(input.devices);
  const draft = {
    to: input.to,
    cc: [...new Set(input.cc.filter((email) => email && email !== input.to))],
    subject: `Dispatch request: ${input.employeeName} (${input.employeeId})`,
    text: `A device dispatch has been requested.\n\nEmployee: ${input.employeeName} (${input.employeeId})\nEmployee email: ${input.employeeEmail}\nSource location: ${input.sourceLocation}\nShipping address:\n${input.shippingAddress}\nReporting manager: ${input.managerName} (${input.managerEmail})\nRequested by: ${input.requestedBy}\n\nDevices:\n${deviceText}\n\nPlease arrange shipment and provide the courier and tracking details to IT.\n\nAsset Management`,
  };
  if (draftOnly) return draft;
  await sendMailboxEmail(getDb(), input.companyId, "onboarding", {
    ...draft,
    workflow: "dispatch",
    html: `<!doctype html><html lang="en"><body style="font-family:Arial,Helvetica,sans-serif;color:#172033"><h2>Device dispatch requested</h2><table cellspacing="0" cellpadding="7"><tr><td><strong>Employee</strong></td><td>${escapeHtml(input.employeeName)} (${escapeHtml(input.employeeId)})</td></tr><tr><td><strong>Employee email</strong></td><td>${escapeHtml(input.employeeEmail)}</td></tr><tr><td><strong>Source location</strong></td><td>${escapeHtml(input.sourceLocation)}</td></tr><tr><td><strong>Shipping address</strong></td><td style="white-space:pre-wrap">${escapeHtml(input.shippingAddress)}</td></tr><tr><td><strong>Reporting manager</strong></td><td>${escapeHtml(input.managerName)} (${escapeHtml(input.managerEmail)})</td></tr><tr><td><strong>Requested by</strong></td><td>${escapeHtml(input.requestedBy)}</td></tr></table><h3>Devices</h3><ul>${deviceHtml}</ul><p>Please arrange shipment and provide the courier and tracking details to IT.</p><p>Asset Management</p></body></html>`,
  });
  return draft;
}

export async function sendDispatchEmail(input: {
  companyId: string;
  to: string;
  cc: string[];
  employeeName: string;
  courierName: string;
  trackingId: string;
  trackingUrl: string;
  dispatchedAt: string;
  shippingAddress: string;
  devices: DispatchDevice[];
}, draftOnly = false): Promise<WorkflowEmailDraft> {

  const deviceText = dispatchDeviceLines(input.devices);
  const deviceHtml = dispatchDeviceHtml(input.devices);
  const draft = {
    to: input.to,
    cc: [...new Set(input.cc.filter((email) => email && email !== input.to))],
    subject: `Device dispatch: ${input.trackingId}`,
    text: `Hello ${input.employeeName},\n\nYour device shipment was dispatched on ${input.dispatchedAt}.\n\nShipping address:\n${input.shippingAddress}\n\nCourier: ${input.courierName}\nTracking ID: ${input.trackingId}\nTrack shipment: ${input.trackingUrl}\n\nDevices:\n${deviceText}\n\nAsset Management`,
  };
  if (draftOnly) return draft;
  await sendMailboxEmail(getDb(), input.companyId, "onboarding", {
    ...draft,
    workflow: "dispatch",
    html: `<!doctype html><html lang="en"><body style="font-family:Arial,Helvetica,sans-serif;color:#172033"><h2>Your devices have been dispatched</h2><p>Hello ${escapeHtml(input.employeeName)},</p><p>Your device shipment was dispatched on <strong>${escapeHtml(input.dispatchedAt)}</strong>.</p><table cellspacing="0" cellpadding="7"><tr><td><strong>Shipping address</strong></td><td style="white-space:pre-wrap">${escapeHtml(input.shippingAddress)}</td></tr><tr><td><strong>Courier</strong></td><td>${escapeHtml(input.courierName)}</td></tr><tr><td><strong>Tracking ID</strong></td><td>${escapeHtml(input.trackingId)}</td></tr></table><p><a href="${escapeHtml(input.trackingUrl)}" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#2563eb;color:#fff;text-decoration:none;font-weight:700">Track shipment</a></p><h3>Devices</h3><ul>${deviceHtml}</ul><p>Asset Management</p></body></html>`,
  });
  return draft;
}

export type HandoverEmailDevice = { assetTag: string; assetType: string; brand: string; model: string; serialNumber: string; expectedReturnAt: string; returnedAt: string };

export async function sendHandoverEmail(input: {
  companyId: string;
  to: string;
  cc: string[];
  subject: string;
  heading: string;
  intro: string;
  details: Array<[string, string]>;
  devices: HandoverEmailDevice[];
  link?: string;
}, draftOnly = false): Promise<WorkflowEmailDraft> {
  const device = (item: HandoverEmailDevice) => [
    item.assetType,
    [item.brand, item.model].filter(Boolean).join(" "),
    item.serialNumber && `Serial ${item.serialNumber}`,
    item.returnedAt ? `Returned ${item.returnedAt}` : item.expectedReturnAt ? `Temporary until ${item.expectedReturnAt}` : "Permanent",
  ].filter(Boolean).join(" · ");
  const linkText = input.link ? `\n\nPlease confirm whether you received these devices (one-time link, valid for 7 days):\n${input.link}` : "";
  const linkHtml = input.link ? `<p>Please confirm whether you received these devices. This one-time link is valid for 7 days.</p><p><a href="${escapeHtml(input.link)}" style="display:inline-block;padding:12px 18px;border-radius:8px;background:#2563eb;color:#fff;text-decoration:none;font-weight:700">Confirm receipt</a></p>` : "";
  const draft = {
    to: input.to,
    cc: [...new Set(input.cc.filter((email) => email && email !== input.to))],
    subject: input.subject.replace(/[\r\n]+/g, " ").trim(),
    text: `${input.heading}\n\n${input.intro}\n\n${input.details.map(([label, value]) => `${label}: ${value || "—"}`).join("\n")}\n\nDevices:\n${input.devices.map((item) => `- ${item.assetTag}: ${device(item)}`).join("\n")}${linkText}\n\nAsset Management`,
  };
  if (draftOnly) return draft;
  await sendMailboxEmail(getDb(), input.companyId, "onboarding", {
    ...draft,
    workflow: "handover",
    html: `<!doctype html><html lang="en"><body style="font-family:Arial,Helvetica,sans-serif;color:#172033"><h2>${escapeHtml(input.heading)}</h2><p style="white-space:pre-wrap">${escapeHtml(input.intro)}</p><table cellspacing="0" cellpadding="7">${input.details.map(([label, value]) => `<tr><td><strong>${escapeHtml(label)}</strong></td><td style="white-space:pre-wrap">${escapeHtml(value || "—")}</td></tr>`).join("")}</table><h3>Devices</h3><ul>${input.devices.map((item) => `<li style="margin-bottom:8px"><strong>${escapeHtml(item.assetTag)}</strong> — ${escapeHtml(device(item))}</li>`).join("")}</ul>${linkHtml}<p>Asset Management</p></body></html>`,
  });
  return draft;
}

function verificationEmailHtml(name: string, verificationUrl: string) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Complete your account setup</title></head>
<body style="margin:0;background:#f3f6fb;color:#172033;font-family:Arial,Helvetica,sans-serif">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">Your Asset Management account is ready. Verify your email to continue.</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f3f6fb;padding:32px 16px"><tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid #dfe5ef;border-radius:16px;overflow:hidden">
      <tr><td style="background:#172554;padding:24px 32px;color:#ffffff"><div style="font-size:20px;font-weight:700">Asset Management</div></td></tr>
      <tr><td style="padding:34px 32px">
        <h1 style="margin:0 0 16px;font-size:26px;line-height:1.25;color:#172033">Welcome, ${escapeHtml(name)}</h1>
        <p style="margin:0 0 18px;color:#4b5563;font-size:16px;line-height:1.6">Your Asset Management account has been created. Verify your email and enter the temporary password supplied by your administrator to continue.</p>
        <table role="presentation" cellspacing="0" cellpadding="0"><tr><td style="border-radius:10px;background:#2563eb"><a href="${escapeHtml(verificationUrl)}" style="display:inline-block;padding:14px 24px;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none">Verify account</a></td></tr></table>
        <p style="margin:22px 0 0;color:#6b7280;font-size:14px;line-height:1.55">This secure link expires in 24 hours. If you were not expecting this invitation, you can safely ignore this email.</p>
        <p style="margin:24px 0 0;color:#9ca3af;font-size:12px;line-height:1.5">Button not working? Copy and paste this address into your browser:<br><a href="${escapeHtml(verificationUrl)}" style="color:#2563eb;word-break:break-all">${escapeHtml(verificationUrl)}</a></p>
      </td></tr>
      <tr><td style="border-top:1px solid #e5e7eb;padding:20px 32px;color:#6b7280;font-size:12px">This is an automated account-security message from Asset Management.</td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}

function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ]!,
  );
}
