import nodemailer from 'nodemailer';
import { mailboxConfig } from './mailbox-settings.mjs';

function inMemoryAttachment(attachment) {
  if (attachment == null) return undefined;
  const { filename, content, contentType } = attachment;
  if (typeof filename !== 'string' || !/^[a-z0-9][a-z0-9_.-]{0,120}$/i.test(filename)
      || !Buffer.isBuffer(content) || content.length === 0
      || typeof contentType !== 'string' || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(contentType)) {
    throw new Error('Invalid email attachment.');
  }
  return { filename, content, contentType };
}

export async function microsoftMailboxToken(config) {
  if (!config.tenantId || !config.clientId || !config.clientSecret) throw new Error('Configure Microsoft mailbox credentials.');
  const response = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'error', signal: AbortSignal.timeout(30000),
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }),
  });
  if (!response.ok) throw new Error(`Microsoft mailbox authentication failed (${response.status}).`);
  const token = await response.json();
  if (!token.access_token) throw new Error('Microsoft did not return a mailbox access token.');
  return token.access_token;
}

export async function sendMailboxEmail(db, companyId, kind, input) {
  if (!['onboarding', 'offboarding'].includes(kind)) throw new Error('Invalid workflow mailbox.');
  const config = mailboxConfig(db, companyId, kind);
  if (!config.sendEnabled) throw new Error(`${kind} email sending is disabled in Administration.`);
  if (!db.prepare("select 1 from companies where id=? and status='active'").get(companyId)) throw new Error('Organisation is not active.');
  if (process.env.WORKFLOW_MAIL_TRANSPORT === 'smtp') {
    const workflow = input.workflow || kind;
    if (!['onboarding', 'offboarding', 'dispatch', 'handover'].includes(workflow)) throw new Error('Invalid email workflow.');
    return sendSmtpEmail(input, workflow);
  }
  const attachment = inMemoryAttachment(input.attachment);
  // Leave room for base64 encoding and message metadata within Graph's inline attachment request.
  if (attachment && attachment.content.length > 2.5 * 1024 * 1024) throw new Error('Attachment exceeds the inline Graph mail limit.');
  const token = await microsoftMailboxToken(config);
  const response = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(config.address)}/sendMail`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ message: {
      subject: input.subject,
      body: { contentType: input.html ? 'HTML' : 'Text', content: input.html || input.text },
      toRecipients: [{ emailAddress: { address: input.to } }],
      ccRecipients: (input.cc || []).map(address => ({ emailAddress: { address } })),
      ...(attachment ? { attachments: [{
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: attachment.filename,
        contentType: attachment.contentType,
        contentBytes: attachment.content.toString('base64'),
      }] } : {}),
    }, saveToSentItems: true }),
  });
  if (!response.ok) throw new Error(`Microsoft mailbox send failed (${response.status}). Check Mail.Send and access to ${config.address}.`);
}

// Shared by the web application and notification worker; no database or network access during configuration.
export function smtpSettings(workflow = '') {
  const host = process.env.SMTP_HOST?.trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS;
  const from = (workflow && process.env[`SMTP_${workflow.toUpperCase()}_FROM`]?.trim()) || process.env.SMTP_FROM?.trim() || user;
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !from) throw new Error('Configure SMTP_HOST, SMTP_PORT and the SMTP sender address.');
  if (/[\r\n]/.test(from) || !/^[^\s<>@,;]+@[^\s<>@,;]+$/.test(from)) throw new Error('Configure one valid SMTP sender address.');
  if (!['', 'true', 'false'].includes(process.env.SMTP_AUTH || '')) throw new Error('SMTP_AUTH must be true or false.');
  const authenticate = process.env.SMTP_AUTH !== 'false';
  if (authenticate && (!user || !pass)) throw new Error('Configure SMTP_USER and SMTP_PASS, or explicitly set SMTP_AUTH=false for your authorised relay.');
  if (!['', 'true', 'false'].includes(process.env.SMTP_REQUIRE_TLS || '')) throw new Error('SMTP_REQUIRE_TLS must be true or false.');
  const requireTLS = process.env.SMTP_REQUIRE_TLS !== 'false';
  if (authenticate && !requireTLS && port !== 465) throw new Error('Authenticated SMTP requires TLS.');
  return { from, options: { host, port, secure: port === 465, requireTLS, ignoreTLS: !requireTLS,
    ...(authenticate ? { auth: { user, pass } } : {}),
    dnsTimeout: 10000, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000 } };
}

export async function sendSmtpEmail(input, workflow = '') {
  const { from, options } = smtpSettings(workflow);
  const attachment = inMemoryAttachment(input.attachment);
  const transport = nodemailer.createTransport(options);
  try {
    return await transport.sendMail({ from, to: input.to, cc: input.cc || [], subject: input.subject, text: input.text, ...(input.html ? { html: input.html } : {}),
      ...(attachment ? { attachments: [attachment], disableFileAccess: true, disableUrlAccess: true } : {}) });
  } finally { transport.close(); }
}
