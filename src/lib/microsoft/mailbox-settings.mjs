export function migrateMailboxSettings(db) {
  db.exec(`create table if not exists asset_mailbox_settings (
    company_id text not null,kind text not null,address text not null,enabled integer not null default 0,
    tenant_id text not null default '',client_id text not null default '',version integer not null default 1,
    last_sync_at text,last_error text,primary key(company_id,kind))`);
  if (!db.prepare('pragma table_info(asset_mailbox_settings)').all().some(column=>column.name==='send_enabled')) db.exec('alter table asset_mailbox_settings add column send_enabled integer not null default 0');
  if (db.prepare("select 1 from sqlite_master where name='asset_notification_outbox'").get() && !db.prepare('pragma table_info(asset_notification_outbox)').all().some(column=>column.name==='mail_kind')) db.exec("alter table asset_notification_outbox add column mail_kind text not null default ''");
}
export function mailboxConfig(db,companyId,kind) {
  if (!['onboarding', 'offboarding'].includes(kind)) throw new Error('Invalid workflow mailbox.');
  migrateMailboxSettings(db);
  const prefix=kind.toUpperCase();
  const saved=db.prepare('select * from asset_mailbox_settings where company_id=? and kind=?').get(companyId,kind);
  const company=db.prepare('select slug from companies where id=?').get(companyId);
  const ownsEnvironment=!!company?.slug && company.slug===process.env[`${prefix}_COMPANY_SLUG`];
  return {kind,companyId,address:saved?.address||(ownsEnvironment?process.env[`${prefix}_MAILBOX`]:'')||'',
    sendEnabled:process.env.WORKFLOW_MAIL_TRANSPORT === 'smtp'
      ? company?.slug === process.env.SMTP_COMPANY_SLUG && process.env[`SMTP_${prefix}_ENABLED`] === 'true'
      : ownsEnvironment && !!saved?.send_enabled,
    enabled:ownsEnvironment && (saved?!!saved.enabled:process.env[`${prefix}_MAIL_ENABLED`]==='true'),
    tenantId:saved?.tenant_id||(ownsEnvironment?process.env.MICROSOFT_TENANT_ID:'')||'',clientId:saved?.client_id||(ownsEnvironment?process.env[`${prefix}_CLIENT_ID`]:'')||'',
    clientSecret:(ownsEnvironment?process.env[`${prefix}_CLIENT_SECRET`]:'')||'',version:saved?.version||0,lastSyncAt:saved?.last_sync_at||'',lastError:saved?.last_error||''};
}
export function mailboxStatus(db,companyId,kind) {
  const {clientSecret,...config}=mailboxConfig(db,companyId,kind);
  return {...config,secretConfigured:!!clientSecret,configured:!!config.tenantId&&!!config.clientId&&!!clientSecret};
}
export function activeMailboxes(db,kind) {
  migrateMailboxSettings(db);
  return db.prepare("select id from companies where status='active'").all().map(company=>mailboxConfig(db,company.id,kind)).filter(config=>config.enabled);
}
