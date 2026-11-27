import assert from 'node:assert/strict';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import nodemailer from 'nodemailer';
import { smtpSettings, sendSmtpEmail, sendMailboxEmail } from '../src/lib/microsoft/microsoft-mail.mjs';
import { mailboxConfig } from '../src/lib/microsoft/mailbox-settings.mjs';

// No real configuration, persistent storage or external calls: environment cleared, in-memory DB, mocked transport.
const originalEnv = { ...process.env };
const originalTransport = nodemailer.createTransport;
const originalFetch = globalThis.fetch;
const db = new Database(':memory:');
let closes = 0;
const deliveries = [];
try {
  for (const key of Object.keys(process.env)) if (key.startsWith('SMTP_') || key === 'WORKFLOW_MAIL_TRANSPORT') delete process.env[key];
  globalThis.fetch = async () => { throw new Error('External fetch forbidden in isolated SMTP test'); };
  nodemailer.createTransport = options => ({ sendMail: async message => { deliveries.push({ options, message }); return { accepted: [message.to] }; }, close: () => { closes++; } });
  Object.assign(process.env, { SMTP_HOST: 'relay.example.test', SMTP_PORT: '25', SMTP_AUTH: 'false', SMTP_REQUIRE_TLS: 'false', SMTP_FROM: 'accounts@example.test', WORKFLOW_MAIL_TRANSPORT: 'smtp', SMTP_COMPANY_SLUG: 'organisation', SMTP_ONBOARDING_ENABLED: 'true', SMTP_OFFBOARDING_ENABLED: 'true' });
  db.exec("create table companies(id text,slug text,status text); insert into companies values ('owner','organisation','active'),('other','other','active'),('inactive','organisation','inactive')");
  const input = { to: 'recipient@example.test', cc: ['manager@example.test'], subject: 'Isolated check', text: 'Isolated check', html: '<p>Isolated check</p>' };
  for (const workflow of ['onboarding', 'offboarding', 'dispatch', 'handover']) {
    process.env['SMTP_' + workflow.toUpperCase() + '_FROM'] = workflow + '@example.test';
    await sendMailboxEmail(db, 'owner', workflow === 'offboarding' ? 'offboarding' : 'onboarding', { ...input, workflow });
    assert.equal(deliveries.at(-1).message.from, workflow + '@example.test');
    assert.equal(deliveries.at(-1).options.auth, undefined);
    assert.equal(deliveries.at(-1).options.ignoreTLS, true);
    assert.deepEqual(deliveries.at(-1).message.cc, input.cc);
    assert.equal(deliveries.at(-1).message.html, input.html);
  }
  await sendSmtpEmail(input);
  assert.equal(deliveries.at(-1).message.from, 'accounts@example.test');
  await assert.rejects(sendMailboxEmail(db, 'other', 'onboarding', input), /disabled/);
  await assert.rejects(sendMailboxEmail(db, 'inactive', 'onboarding', input), /not active/);
  process.env.SMTP_ONBOARDING_ENABLED = 'false';
  await assert.rejects(sendMailboxEmail(db, 'owner', 'onboarding', input), /disabled/);
  delete process.env.WORKFLOW_MAIL_TRANSPORT;
  assert.equal(mailboxConfig(db, 'owner', 'onboarding').sendEnabled, false);
  process.env.SMTP_AUTH = 'true';
  assert.throws(() => smtpSettings(), /SMTP_USER/);
  Object.assign(process.env, { SMTP_USER: 'sender@example.test', SMTP_PASS: 'isolated-test-only' });
  assert.throws(() => smtpSettings(), /requires TLS/);
  delete process.env.SMTP_REQUIRE_TLS;
  assert.equal(smtpSettings().options.requireTLS, true);
  assert.equal(smtpSettings().options.auth.user, 'sender@example.test');
  process.env.SMTP_FROM = 'one@example.test,two@example.test';
  assert.throws(() => smtpSettings(), /one valid/);
  process.env.SMTP_FROM = 'accounts@example.test';
  process.env.SMTP_PORT = '70000';
  assert.throws(() => smtpSettings(), /SMTP_PORT/);
  process.env.SMTP_PORT = '587';
  nodemailer.createTransport = () => ({ sendMail: async () => { throw new Error('Simulated failure'); }, close: () => { closes++; } });
  await assert.rejects(sendSmtpEmail(input), /Simulated failure/);
  assert.equal(closes, 6);
  // Exercise the actual worker selection SQL against an isolated schema.
  db.exec("create table asset_notifications(id text,kind text); create table asset_notification_outbox(id text,company_id text,notification_id text,status text,next_attempt_at text,mail_kind text,created_at text); insert into asset_notification_outbox values ('pending','owner','notice','pending','','onboarding','')");
  const worker = fs.readFileSync(new URL('./notification-worker.mjs', import.meta.url), 'utf8');
  const query = worker.match(/const rows = database.prepare\(\x60select \* from asset_notification_outbox([\s\S]*?)\x60\)/);
  assert.ok(query);
  const sql = 'select * from asset_notification_outbox' + query[1];
  assert.equal(db.prepare(sql).all(new Date().toISOString(), 0, 'smtp', 'smtp', 'organisation', 'true', 'true').length, 1);
  assert.equal(db.prepare(sql).all(new Date().toISOString(), 0, 'smtp', 'smtp', 'other', 'true', 'true').length, 0);
  db.prepare("insert into asset_mailbox_settings(company_id,kind,address,send_enabled) values ('other','onboarding','old@example.test',1)").run();
  db.prepare("insert into asset_notification_outbox values ('old','other','old-notice','pending','','onboarding','')").run();
  assert.equal(db.prepare(sql).all(new Date().toISOString(), 0, 'smtp', 'smtp', 'organisation', 'true', 'true').length, 1);
  assert.equal(db.prepare(sql).all(new Date().toISOString(), 0, '', '', '', '', '').length, 1);
  console.log('SMTP workflow checks passed: senders, relay/TLS/auth, isolation, disabled/inactive organisations, delivery failures and worker selection. No external emails sent.');
} finally {
  for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
  Object.assign(process.env, originalEnv);
  nodemailer.createTransport = originalTransport;
  globalThis.fetch = originalFetch;
  db.close();
}
