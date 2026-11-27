import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { migrateMailboxSettings, mailboxConfig, mailboxStatus, activeMailboxes } from '../src/lib/microsoft/mailbox-settings.mjs';
import { sendMailboxEmail } from '../src/lib/microsoft/microsoft-mail.mjs';

const db = new Database(':memory:');
db.exec("create table companies(id text,slug text,status text); insert into companies values ('igt','organisation','active'),('other','other','active');");
migrateMailboxSettings(db);
const originalFetch = globalThis.fetch;
const originalEnv = { ...process.env };
try {
  for (const key of Object.keys(process.env)) if (/^(ONBOARDING_|OFFBOARDING_|MICROSOFT_|SMTP_|WORKFLOW_MAIL_TRANSPORT$)/.test(key)) delete process.env[key];
  process.env.ONBOARDING_COMPANY_SLUG = 'organisation';
  process.env.OFFBOARDING_COMPANY_SLUG = 'organisation';
  process.env.ONBOARDING_CLIENT_SECRET = 'test-secret';
  process.env.OFFBOARDING_CLIENT_SECRET = 'test-secret';
  let sends = [];
  let authentications = 0;
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('login.microsoftonline.com')) {
      authentications++;
      assert.equal(options.redirect, 'error');
      return Response.json({ access_token: 'test-token' });
    }
    sends.push({ url: String(url), ...JSON.parse(options.body) });
    return new Response(null, { status: 202 });
  };
  const message = { to: 'employee@example.test', subject: 'Test workflow', text: 'Test only' };
  assert.equal(mailboxConfig(db,'igt','onboarding').sendEnabled,false);
  await assert.rejects(sendMailboxEmail(db,'igt','onboarding',message),/disabled/);
  assert.equal(sends.length,0);
  for (const kind of ['onboarding','offboarding']) {
    db.prepare('insert into asset_mailbox_settings(company_id,kind,address,tenant_id,client_id,send_enabled) values (?,?,?,?,?,1)')
      .run('igt',kind,`${kind}@igt.example`,'tenant','client');
    await sendMailboxEmail(db,'igt',kind,message);
    assert.ok(sends.at(-1).url.endsWith(`/users/${kind}%40igt.example/sendMail`));
    assert.equal(sends.at(-1).saveToSentItems,true);
    assert.equal(sends.at(-1).message.toRecipients[0].emailAddress.address,message.to);
  }
  await assert.rejects(sendMailboxEmail(db,'other','onboarding',message),/disabled/);
  for (const kind of ['onboarding','offboarding']) {
    const prefix = kind.toUpperCase();
    process.env[`${prefix}_MAILBOX`] = `${kind}@example.test`;
    process.env[`${prefix}_CLIENT_ID`] = 'server-client';
    process.env.MICROSOFT_TENANT_ID = 'server-tenant';
    db.prepare('update asset_mailbox_settings set enabled=1 where company_id=? and kind=?').run('igt', kind);
    const foreign = mailboxConfig(db,'other',kind);
    assert.equal(foreign.address,'');
    assert.equal(foreign.tenantId,'');
    assert.equal(foreign.clientId,'');
    assert.equal(foreign.clientSecret,'');
    db.prepare('insert into asset_mailbox_settings(company_id,kind,address,tenant_id,client_id,enabled,send_enabled) values (?,?,?,?,?,1,1)')
      .run('other',kind,`${kind}@example.test`,'server-tenant','server-client');
    const attempts = authentications;
    await assert.rejects(sendMailboxEmail(db,'other',kind,message),/disabled/);
    assert.equal(authentications,attempts,'Foreign settings must not use server credentials');
    assert.equal(mailboxConfig(db,'other',kind).clientSecret,'');
    assert.deepEqual(activeMailboxes(db,kind).map(config=>config.companyId),['igt']);
    const status = mailboxStatus(db,'igt',kind);
    assert.equal(status.secretConfigured,true);
    assert.equal(Object.hasOwn(status,'clientSecret'),false);
    delete process.env[`${prefix}_COMPANY_SLUG`];
    assert.equal(mailboxStatus(db,'igt',kind).configured,false);
    assert.equal(mailboxConfig(db,'igt',kind).sendEnabled,false);
    assert.deepEqual(activeMailboxes(db,kind),[]);
    process.env[`${prefix}_COMPANY_SLUG`] = 'organisation';
  }
  assert.throws(()=>mailboxConfig(db,'igt','invalid'),/Invalid workflow/);
  globalThis.fetch = async url => String(url).includes('login.microsoftonline.com') ? Response.json({access_token:'test'}) : new Response(null,{status:403});
  await assert.rejects(sendMailboxEmail(db,'igt','onboarding',message),/Mail.Send/);
  globalThis.fetch = async () => new Response(null,{status:401});
  await assert.rejects(sendMailboxEmail(db,'igt','onboarding',message),/authentication failed/);
  console.log('Microsoft workflow mail passed: disabled sends, matching mailbox, Sent Items, tenant isolation, and authentication/permission errors.');
} finally {
  globalThis.fetch = originalFetch;
  for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
  Object.assign(process.env,originalEnv);
  db.close();
}
