import 'server-only';

import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { resolveWritableDbPath } from '@/lib/database/db-path';
import { PublicError } from '@/lib/http/http-errors';
import { validateFormat } from '@/lib/help-resources/files.mjs';
import type { UserProfile } from '@/lib/profile/profile-types';
import { accountSetupUrl, invitationEmailConfigured, sendPasswordResetEmail, sendVerificationEmail } from '@/lib/email/mailer';

export type UserRole = 'company_admin' | 'lead' | 'engineer' | 'it_team' | 'financial' | 'read_only' | 'auditor';
export type CompanyStatus = 'pending' | 'active' | 'suspended' | 'blocked';

const db = new Database(resolveWritableDbPath());
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.exec(`
  create table if not exists companies (
    id text primary key, name text not null, slug text not null unique,
    status text not null default 'active', created_at text not null, updated_at text not null
  );
  create table if not exists users (
    id text primary key, company_id text, first_name text not null, last_name text not null,
    email text not null unique, role text not null, status text not null default 'active',
    password_hash text, must_change_password integer not null default 0, email_verified_at text,
    created_at text not null, updated_at text not null
  );
  create table if not exists sessions (
    id text primary key, company_id text, user_id text not null, session_hash text not null unique,
    expires_at text not null, ip_address text, user_agent text, created_at text not null
  );
  create table if not exists audit_logs (
    id text primary key, company_id text, actor_user_id text, action text not null,
    target_type text, target_id text, ip_address text, metadata text, created_at text not null
  );
  create table if not exists email_verifications (
    id text primary key, user_id text not null, token_hash text not null unique,
    expires_at text not null, verified_at text, created_at text not null
  );
  create table if not exists password_resets (
    id text primary key, user_id text not null, token_hash text not null unique,
    expires_at text not null, used_at text, created_at text not null
  );
  create table if not exists login_attempts (
    key_hash text primary key, attempts integer not null,
    window_started_at integer not null, blocked_until integer
  );
  create table if not exists company_data_revisions (
    company_id text primary key, revision integer not null default 0, updated_at text not null
  );
  create table if not exists user_profiles (
    user_id text primary key references users(id) on delete cascade,
    avatar text not null default '', about text not null default '',
    job_title text not null default '', department text not null default '',
    location text not null default '', phone text not null default '',
    welcome_video_enabled integer not null default 1, updated_at text not null
  );
  create table if not exists company_welcome_videos (
    company_id text primary key references companies(id) on delete cascade,
    content blob not null,
    updated_at text not null,
    check(typeof(content) = 'blob' and length(content) between 1 and 10485760)
  );
`);
const profileColumns = db.prepare('pragma table_info(user_profiles)').all() as Array<{ name: string }>;
if (!profileColumns.some((column) => column.name === 'welcome_video_enabled')) {
  db.exec('alter table user_profiles add column welcome_video_enabled integer not null default 1');
}
const userColumns = db.prepare('pragma table_info(users)').all() as Array<{ name: string }>;
if (!userColumns.some((column) => column.name === 'version')) {
  db.exec('alter table users add column version integer not null default 1');
}
for (const [name, sql] of [
  ['entra_object_id', 'alter table users add column entra_object_id text'],
  ['auth_provider', "alter table users add column auth_provider text not null default 'local'"],
  ['last_login_at', 'alter table users add column last_login_at text'],
] as const) {
  if (!userColumns.some((column) => column.name === name)) db.exec(sql);
}
db.exec(`create unique index if not exists idx_users_entra_object_unique
  on users(company_id, entra_object_id) where entra_object_id is not null and entra_object_id != ''`);
const companyColumns = db.prepare('pragma table_info(companies)').all() as Array<{ name: string }>;
for (const [name, sql] of [
  ['timezone', "alter table companies add column timezone text not null default 'Australia/Canberra'"],
  ['warranty_reminder_days', "alter table companies add column warranty_reminder_days text not null default '90,30,7'"],
  ['daily_digest_time', "alter table companies add column daily_digest_time text not null default '09:00'"],
  ['reminder_cadence_days', "alter table companies add column reminder_cadence_days integer not null default 1"],
  ['email_alerts_enabled', "alter table companies add column email_alerts_enabled integer not null default 1"],
  ['assignment_emails_enabled', "alter table companies add column assignment_emails_enabled integer not null default 1 check (assignment_emails_enabled in (0,1))"],
  ['in_app_alerts_enabled', "alter table companies add column in_app_alerts_enabled integer not null default 1"],
  ['microsoft_sync_enabled', "alter table companies add column microsoft_sync_enabled integer not null default 0"],
  ['intune_sync_enabled', "alter table companies add column intune_sync_enabled integer not null default 0"],
  ['teams_alerts_enabled', "alter table companies add column teams_alerts_enabled integer not null default 0"],
  ['intune_stale_days', "alter table companies add column intune_stale_days integer not null default 7"],
  ['microsoft_delta_link', 'alter table companies add column microsoft_delta_link text'],
  ['last_microsoft_sync_at', 'alter table companies add column last_microsoft_sync_at text'],
  ['last_intune_sync_at', 'alter table companies add column last_intune_sync_at text'],
  ['version', "alter table companies add column version integer not null default 1"],
  ['it_support_email', "alter table companies add column it_support_email text not null default ''"],
] as const) {
  if (!companyColumns.some((column) => column.name === name)) db.exec(sql);
}
db.exec(`
  create trigger if not exists revision_users_insert after insert on users when new.company_id is not null
  begin insert into company_data_revisions(company_id,revision,updated_at) values(new.company_id,1,datetime('now'))
    on conflict(company_id) do update set revision=revision+1,updated_at=excluded.updated_at; end;
  create trigger if not exists revision_users_update after update on users when new.company_id is not null
  begin insert into company_data_revisions(company_id,revision,updated_at) values(new.company_id,1,datetime('now'))
    on conflict(company_id) do update set revision=revision+1,updated_at=excluded.updated_at; end;
`);

const dummyPasswordHash = '$2b$12$nUFR1fFnGqB7AqKU0jBOAunvsgyVtag07V.WBs5aGefuDrg/kVxoa';
const loginWindowMs = 15 * 60 * 1000;

export class AuthError extends PublicError {}
export class AuthConflictError extends AuthError {
  constructor(message = 'This user changed while you were editing it. Refresh and try again.') { super(message, 409); }
}

export class LoginRateLimitError extends AuthError {
  constructor(public readonly retryAfter: number) {
    super('Too many login attempts. Try again later.');
  }
}

function nowIso() {
  return new Date().toISOString();
}

function hashSecret(value: string) {
  const secret = process.env.AUTH_SECRET;
  if (process.env.NODE_ENV === 'production' && (!secret || secret.length < 32)) {
    throw new Error('AUTH_SECRET must contain at least 32 characters.');
  }
  return crypto.createHmac('sha256', secret || 'assets-local-auth-secret').update(value).digest('hex');
}

// nginx (deploy/nginx.conf) overwrites X-Forwarded-For with $remote_addr and assets-web publishes no port.
// Client-supplied CF-Connecting-IP / X-Real-IP pass through nginx untouched, so they are not trusted.
function clientIp(request: Request) {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '127.0.0.1';
}

// One plain mailbox address: no list separators or header-breaking characters.
export function singleEmail(value: string) {
  return value.length <= 254 && /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(value);
}

// Per-IP throttle for unauthenticated token endpoints; reuses login_attempts. The limit allows a shared office IP.
export function allowPublicRequest(scope: string, request: Request, limit = 200) {
  const now = Date.now();
  db.prepare('delete from login_attempts where window_started_at < ?').run(now - 2 * 60 * 60 * 1000);
  const key = hashSecret(`${scope}:ip:${clientIp(request)}`);
  const current = db.prepare('select attempts, window_started_at as windowStartedAt from login_attempts where key_hash = ?')
    .get(key) as { attempts: number; windowStartedAt: number } | undefined;
  const reset = !current || current.windowStartedAt <= now - loginWindowMs;
  if (!reset && current.attempts >= limit) return false;
  db.prepare(`insert into login_attempts (key_hash, attempts, window_started_at, blocked_until) values (?, ?, ?, null)
    on conflict(key_hash) do update set attempts = excluded.attempts, window_started_at = excluded.window_started_at`)
    .run(key, reset ? 1 : current.attempts + 1, reset ? now : current.windowStartedAt);
  return true;
}

function loginKeys(email: string, request: Request) {
  return [
    { key: hashSecret(`login:email:${email}`), limit: 5 },
    { key: hashSecret(`login:ip:${clientIp(request)}`), limit: 20 },
  ];
}

function enforceLoginRateLimit(email: string, request: Request) {
  const now = Date.now();
  db.prepare('delete from login_attempts where window_started_at < ?').run(now - 2 * 60 * 60 * 1000);
  for (const { key } of loginKeys(email, request)) {
    const attempt = db.prepare('select blocked_until as blockedUntil from login_attempts where key_hash = ?')
      .get(key) as { blockedUntil: number | null } | undefined;
    if (attempt?.blockedUntil && attempt.blockedUntil > now) {
      throw new LoginRateLimitError(Math.max(1, Math.ceil((attempt.blockedUntil - now) / 1000)));
    }
  }
}

function recordLoginFailure(email: string, request: Request) {
  const now = Date.now();
  const select = db.prepare('select attempts, window_started_at as windowStartedAt from login_attempts where key_hash = ?');
  const upsert = db.prepare(`insert into login_attempts (key_hash, attempts, window_started_at, blocked_until)
    values (?, ?, ?, ?)
    on conflict(key_hash) do update set attempts = excluded.attempts,
      window_started_at = excluded.window_started_at, blocked_until = excluded.blocked_until`);
  db.transaction(() => {
    for (const { key, limit } of loginKeys(email, request)) {
      const current = select.get(key) as { attempts: number; windowStartedAt: number } | undefined;
      const reset = !current || current.windowStartedAt <= now - loginWindowMs;
      const windowStartedAt = reset ? now : current.windowStartedAt;
      const attempts = reset ? 1 : current.attempts + 1;
      upsert.run(key, attempts, windowStartedAt, attempts >= limit ? windowStartedAt + loginWindowMs : null);
    }
  })();
}

function audit(
  action: string,
  user: { id?: string; company_id?: string | null },
  request: Request,
  target?: { type: string; id: string; metadata?: Record<string, unknown> },
) {
  db.prepare(`insert into audit_logs
    (id, company_id, actor_user_id, action, target_type, target_id, ip_address, metadata, created_at)
    values (?, ?, ?, ?, ?, ?, ?, ?, ?)`) 
    .run(
      `audit_${crypto.randomBytes(16).toString('hex')}`,
      user.company_id || null,
      user.id || null,
      action,
      target?.type || null,
      target?.id || null,
      clientIp(request),
      target?.metadata ? JSON.stringify(target.metadata) : null,
      nowIso(),
    );
}

export function ensureBootstrapAdmin() {
  const existing = db.prepare('select count(*) as count from users').get() as { count: number };
  if (existing.count) return;

  const email = process.env.ASSETS_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ASSETS_ADMIN_PASSWORD;
  if (!email || !password) throw new Error('No administrator is configured. Set ASSETS_ADMIN_EMAIL and ASSETS_ADMIN_PASSWORD.');
  if (password.length < 12 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
    throw new Error('ASSETS_ADMIN_PASSWORD must be at least 12 characters and include uppercase, lowercase, number and symbol.');
  }

  const companyId = `org_${crypto.randomBytes(16).toString('hex')}`;
  const userId = `user_${crypto.randomBytes(16).toString('hex')}`;
  const now = nowIso();
  const organisationName = process.env.ASSETS_ORGANISATION_NAME?.trim() || 'Organisation';
  db.transaction(() => {
    db.prepare('insert into companies (id, name, slug, status, created_at, updated_at) values (?, ?, ?, ?, ?, ?)')
      .run(companyId, organisationName, 'organisation', 'active', now, now);
    db.prepare(`insert into users
      (id, company_id, first_name, last_name, email, role, status, password_hash, must_change_password, email_verified_at, created_at, updated_at)
      values (?, ?, ?, ?, ?, 'company_admin', 'active', ?, 0, ?, ?, ?)`)
      .run(userId, companyId, 'Asset', 'Administrator', email, bcrypt.hashSync(password, 12), now, now, now);
  })();
}

export function login(input: { email: string; password: string }, request: Request) {
  ensureBootstrapAdmin();
  const now = nowIso();
  db.prepare('delete from sessions where expires_at <= ?').run(now);
  db.prepare('delete from email_verifications where expires_at <= ? or verified_at is not null').run(now);
  const email = input.email.trim().toLowerCase();
  if (process.env.MICROSOFT_REQUIRE_SSO === 'true' && email !== process.env.ASSETS_BREAK_GLASS_EMAIL?.trim().toLowerCase()) {
    recordLoginFailure(email, request);
    audit('assets_local_login_denied', {}, request);
    throw new AuthError('Use Microsoft to sign in.');
  }
  enforceLoginRateLimit(email, request);
  const user = db.prepare(`
    select users.*, companies.status as company_status
    from users left join companies on companies.id = users.company_id where users.email = ?
  `).get(email) as { id: string; company_id: string | null; role: UserRole; status: string; password_hash: string | null; email_verified_at: string | null; company_status: CompanyStatus | null; must_change_password: number } | undefined;

  const passwordMatches = bcrypt.compareSync(input.password, user?.password_hash || dummyPasswordHash);
  if (!user || user.status !== 'active' || !user.password_hash || !user.email_verified_at || !passwordMatches) {
    recordLoginFailure(email, request);
    audit('assets_login_failed', user || {}, request);
    throw new AuthError('Invalid login details.');
  }
  if (!user.company_id) {
    audit('assets_login_denied', user, request);
    throw new AuthError('Use an organisation admin or user account for Asset Management.');
  }
  const companyId = user.company_id;
  if (user.company_status !== 'active') throw new AuthError('Organisation access is suspended.');

  db.prepare('delete from login_attempts where key_hash = ?').run(hashSecret(`login:email:${email}`));

  const { token, firstLogin, welcomeVideoEnabled } = db.transaction(() => {
    const token = createSession(user.id, companyId, request);
    const firstLogin = recordSuccessfulLogin(user.id, companyId, now);
    const welcomeVideoEnabled = isWelcomeVideoEnabled(user.id, companyId);
    return { token, firstLogin, welcomeVideoEnabled };
  })();
  audit('assets_login_success', user, request);

  return { token, firstLogin, welcomeVideoEnabled, redirectTo: user.must_change_password ? '/change-password' : user.role === 'financial' ? '/financials' : '/assets' };
}

function recordSuccessfulLogin(userId: string, companyId: string, now: string) {
  const firstLogin = db.prepare(`update users set last_login_at=?,updated_at=?
    where id=? and company_id=? and last_login_at is null`).run(now, now, userId, companyId).changes > 0;
  if (!firstLogin) db.prepare('update users set last_login_at=?,updated_at=? where id=? and company_id=?').run(now, now, userId, companyId);
  return firstLogin;
}

function isWelcomeVideoEnabled(userId: string, companyId: string) {
  const enabled = db.prepare(`select user_profiles.welcome_video_enabled from users
    left join user_profiles on user_profiles.user_id=users.id where users.id=? and users.company_id=?`)
    .pluck().get(userId, companyId) as number | null | undefined;
  return enabled == null || enabled === 1;
}

function createSession(userId: string, companyId: string | null, request: Request) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = nowIso();
  db.prepare(`insert into sessions
    (id, company_id, user_id, session_hash, expires_at, ip_address, user_agent, created_at)
    values (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(`session_${crypto.randomBytes(16).toString('hex')}`, companyId, userId, hashSecret(token),
      new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(), clientIp(request), request.headers.get('user-agent'), now);
  return token;
}

export function loginWithEntra(input: {
  objectId: string; tenantId: string; email: string; firstName: string; lastName: string; role: UserRole;
}, request: Request) {
  if (input.tenantId !== process.env.MICROSOFT_TENANT_ID) throw new AuthError('Microsoft tenant is not authorised.');
  const company = db.prepare('select id,status from companies where slug=?')
    .get(process.env.MICROSOFT_COMPANY_SLUG?.trim() || 'organisation') as { id: string; status: CompanyStatus } | undefined;
  if (!company || company.status !== 'active') throw new AuthError('Organisation access is unavailable.');
  const email = input.email.trim().toLowerCase();
  if (!input.objectId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AuthError('Microsoft account details are incomplete.');
  const existing = db.prepare(`select id,company_id as companyId,entra_object_id as entraObjectId,status,role
    from users where (company_id=? and entra_object_id=?) or email=? order by entra_object_id is not null desc limit 1`)
    .get(company.id, input.objectId, email) as { id: string; companyId: string | null; entraObjectId: string | null; status: string; role: UserRole } | undefined;
  if (existing && existing.companyId !== company.id) throw new AuthError('Microsoft account belongs to another organisation.');
  const now = nowIso();
  const userId = existing?.id || `user_${crypto.randomBytes(16).toString('hex')}`;
  const { token, firstLogin, welcomeVideoEnabled } = db.transaction(() => {
    if (existing) {
      if (existing.status !== 'active') throw new AuthError('This account is deactivated.');
      db.prepare(`update users set first_name=?,last_name=?,email=?,role=?,entra_object_id=?,auth_provider='entra',
        email_verified_at=coalesce(email_verified_at,?),must_change_password=0,updated_at=?,version=version+1 where id=? and company_id=?`)
        .run(input.firstName || email.split('@')[0], input.lastName, email, input.role, input.objectId, now, now, userId, company.id);
      if (existing.role !== input.role) db.prepare('delete from sessions where user_id=?').run(userId);
    } else {
      db.prepare(`insert into users
        (id,company_id,first_name,last_name,email,role,status,password_hash,must_change_password,email_verified_at,
         entra_object_id,auth_provider,last_login_at,created_at,updated_at)
        values (?,?,?,?,?,?,'active',null,0,?,?,'entra',null,?,?)`)
        .run(userId, company.id, input.firstName || email.split('@')[0], input.lastName, email, input.role, now, input.objectId, now, now);
    }
    const firstLogin = recordSuccessfulLogin(userId, company.id, now);
    const token = createSession(userId, company.id, request);
    const welcomeVideoEnabled = isWelcomeVideoEnabled(userId, company.id);
    audit('assets_entra_login_success', { id: userId, company_id: company.id }, request, {
      type: 'user', id: userId, metadata: { role: input.role, entraObjectId: input.objectId },
    });
    return { token, firstLogin, welcomeVideoEnabled };
  })();
  return { token, firstLogin, welcomeVideoEnabled, redirectTo: input.role === 'financial' ? '/financials' : '/assets' };
}

export function logout(token: string | undefined) {
  if (token) db.prepare('delete from sessions where session_hash = ?').run(hashSecret(token));
}

export function getSessionUser(token: string | undefined) {
  if (!token) return null;
  return db.prepare(`
    select users.id, users.company_id as companyId, users.email, users.first_name as firstName,
      users.last_name as lastName, users.role, users.must_change_password as mustChangePassword,
      companies.slug as companySlug, companies.name as companyName, companies.status as companyStatus
    from sessions join users on users.id = sessions.user_id
    left join companies on companies.id = sessions.company_id
    where sessions.session_hash = ? and sessions.expires_at > ? and users.status = 'active'
  `).get(hashSecret(token), nowIso()) as {
    id: string; companyId: string | null; email: string; firstName: string; lastName: string;
    role: UserRole; mustChangePassword: number; companySlug: string | null;
    companyName: string | null; companyStatus: CompanyStatus | null;
  } | null;
}

export function getCompanyBySlug(slug: string) {
  return db.prepare('select id, name, slug, status from companies where slug = ?').get(slug) as
    { id: string; name: string; slug: string; status: CompanyStatus } | undefined;
}

export function getUserProfile(actor: NonNullable<ReturnType<typeof getSessionUser>>): UserProfile {
  const details = db.prepare(`select avatar, about, job_title as jobTitle, department, location, phone,
    welcome_video_enabled as welcomeVideoEnabled from user_profiles where user_id = ?`)
    .get(actor.id) as (Partial<Omit<UserProfile, 'welcomeVideoEnabled'>> & { welcomeVideoEnabled?: number }) | undefined;
  return { firstName: actor.firstName, lastName: actor.lastName, email: actor.email, role: actor.role,
    avatar: '', about: '', jobTitle: '', department: '', location: '', phone: '', ...details,
    welcomeVideoEnabled: details?.welcomeVideoEnabled !== 0, organisation: actor.companyName || '' };
}

export function saveUserProfile(input: Record<string, unknown>, actor: NonNullable<ReturnType<typeof getSessionUser>>, request: Request) {
  const field = (name: string, limit: number) => {
    if (typeof input[name] !== 'string') throw new AuthError(`${name} must be text.`);
    const value = input[name].trim();
    if (value.length > limit) throw new AuthError(`${name} is too long (maximum ${limit} characters).`);
    return value;
  };
  const about = field('about', 1000);
  const jobTitle = field('jobTitle', 100);
  const department = field('department', 100);
  const location = field('location', 100);
  const phone = field('phone', 40);
  const avatar = field('avatar', 200000);
  const welcomeVideoEnabled = input.welcomeVideoEnabled === undefined
    ? getUserProfile(actor).welcomeVideoEnabled : input.welcomeVideoEnabled;
  if (typeof welcomeVideoEnabled !== 'boolean') throw new AuthError('welcomeVideoEnabled must be a boolean.');
  if (avatar && !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(avatar)) {
    throw new AuthError('Upload a PNG, JPEG or WebP image using the profile photo selector.');
  }
  if (avatar) {
    const bytes = Buffer.from(avatar.split(',')[1], 'base64');
    if (bytes.length < 24 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
      || bytes.toString('ascii', 12, 16) !== 'IHDR'
      || bytes.readUInt32BE(16) > 256 || bytes.readUInt32BE(20) > 256) {
      throw new AuthError('Profile images must be PNG images up to 256 × 256 pixels.');
    }
  }
  db.transaction(() => {
    db.prepare(`insert into user_profiles (user_id,avatar,about,job_title,department,location,phone,welcome_video_enabled,updated_at)
      values (?,?,?,?,?,?,?,?,?) on conflict(user_id) do update set avatar=excluded.avatar,
      about=excluded.about,job_title=excluded.job_title,department=excluded.department,
      location=excluded.location,phone=excluded.phone,welcome_video_enabled=excluded.welcome_video_enabled,updated_at=excluded.updated_at`)
      .run(actor.id, avatar, about, jobTitle, department, location, phone, Number(welcomeVideoEnabled), nowIso());
    audit('profile_updated', { id: actor.id, company_id: actor.companyId }, request, { type: 'user', id: actor.id });
  })();
  return getUserProfile(actor);
}

export function getOrganisationSettings(actor: NonNullable<ReturnType<typeof getSessionUser>>) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AuthError('Administrator access required.');
  return db.prepare(`select name, timezone, warranty_reminder_days as warrantyReminderDays,
    daily_digest_time as dailyDigestTime, reminder_cadence_days as reminderCadenceDays,
    email_alerts_enabled as emailAlertsEnabled, in_app_alerts_enabled as inAppAlertsEnabled,
    assignment_emails_enabled as assignmentEmailsEnabled,
    microsoft_sync_enabled as microsoftSyncEnabled,intune_sync_enabled as intuneSyncEnabled,
    teams_alerts_enabled as teamsAlertsEnabled,intune_stale_days as intuneStaleDays,
    last_microsoft_sync_at as lastMicrosoftSyncAt,last_intune_sync_at as lastIntuneSyncAt,
    it_support_email as itSupportEmail, version,
    (select updated_at from company_welcome_videos where company_id = companies.id) as welcomeVideoUpdatedAt,
    (select length(content) from company_welcome_videos where company_id = companies.id) as welcomeVideoSize
    from companies where id = ?`).get(actor.companyId) as {
      name: string; timezone: string; warrantyReminderDays: string; dailyDigestTime: string;
      reminderCadenceDays: number; emailAlertsEnabled: number; inAppAlertsEnabled: number; assignmentEmailsEnabled: number;
      microsoftSyncEnabled: number; intuneSyncEnabled: number; teamsAlertsEnabled: number; intuneStaleDays: number;
      lastMicrosoftSyncAt: string | null; lastIntuneSyncAt: string | null; itSupportEmail: string; version: number;
      welcomeVideoUpdatedAt: string | null; welcomeVideoSize: number | null;
    };
}

export function getCompanyWelcomeVideo(companyId: string) {
  return db.prepare('select content, updated_at as updatedAt from company_welcome_videos where company_id = ?')
    .get(companyId) as { content: Buffer; updatedAt: string } | undefined;
}

export function saveCompanyWelcomeVideo(content: Buffer, actor: NonNullable<ReturnType<typeof getSessionUser>>, request: Request) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AuthError('Administrator access required.', 403);
  const companyId = actor.companyId;
  if (!content.length || content.length > 10 * 1024 * 1024) throw new AuthError('Choose an MP4 video up to 10 MB.', 413);
  try {
    if (validateFormat(content, 'mp4') !== 'video/mp4') throw new Error('Unsupported video format.');
  } catch {
    throw new AuthError('The uploaded file is not a valid MP4 video.', 415);
  }
  const updatedAt = nowIso();
  db.transaction(() => {
    db.prepare(`insert into company_welcome_videos (company_id,content,updated_at) values (?,?,?)
      on conflict(company_id) do update set content=excluded.content,updated_at=excluded.updated_at`)
      .run(companyId, content, updatedAt);
    audit('company_welcome_video_updated', { id: actor.id, company_id: actor.companyId }, request, {
      type: 'company', id: companyId, metadata: { size: content.length, contentType: 'video/mp4' },
    });
  })();
  return { updatedAt, size: content.length };
}

export function clearCompanyWelcomeVideo(actor: NonNullable<ReturnType<typeof getSessionUser>>, request: Request) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AuthError('Administrator access required.', 403);
  const companyId = actor.companyId;
  db.transaction(() => {
    const changed = db.prepare('delete from company_welcome_videos where company_id = ?').run(companyId).changes > 0;
    if (changed) audit('company_welcome_video_cleared', { id: actor.id, company_id: actor.companyId }, request, {
      type: 'company', id: companyId,
    });
  })();
}

export function updateOrganisationSettings(
  input: Record<string, unknown>,
  actor: NonNullable<ReturnType<typeof getSessionUser>>,
  request: Request,
) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AuthError('Administrator access required.');
  const current = getOrganisationSettings(actor);
  // GET returns the stored 0 or 1, so accept those as well as true and false.
  if (![undefined, true, false, 0, 1].includes(input.assignmentEmailsEnabled as boolean | number | undefined))
    throw new AuthError('Choose On or Paused for asset assignment emails.');
  const assignmentEmailsEnabled = Boolean(input.assignmentEmailsEnabled ?? current.assignmentEmailsEnabled);
  const name = String(input.name ?? current.name).trim();
  if (!name || name.length > 150) throw new AuthError('Organisation name must be between 1 and 150 characters.');
  const timezone = String(input.timezone || '').trim();
  try { new Intl.DateTimeFormat('en-AU', { timeZone: timezone }).format(); }
  catch { throw new AuthError('Choose a valid IANA timezone.'); }
  const reminderDays = String(input.warrantyReminderDays || '').split(',')
    .map((value) => Number(value.trim())).filter((value) => Number.isInteger(value) && value >= 1 && value <= 365);
  const uniqueDays = [...new Set(reminderDays)].sort((a, b) => b - a);
  if (!uniqueDays.length || uniqueDays.length > 10) throw new AuthError('Enter between 1 and 10 warranty reminder days from 1 to 365.');
  const dailyDigestTime = String(input.dailyDigestTime || '');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(dailyDigestTime)) throw new AuthError('Choose a valid daily digest time.');
  const reminderCadenceDays = Number(input.reminderCadenceDays);
  if (!Number.isInteger(reminderCadenceDays) || reminderCadenceDays < 1 || reminderCadenceDays > 30) {
    throw new AuthError('Reminder cadence must be between 1 and 30 days.');
  }
  const intuneStaleDays = Number(input.intuneStaleDays ?? current.intuneStaleDays);
  if (!Number.isInteger(intuneStaleDays) || intuneStaleDays < 1 || intuneStaleDays > 90) {
    throw new AuthError('Intune stale-device threshold must be between 1 and 90 days.');
  }
  const itSupportEmail = String(input.itSupportEmail ?? current.itSupportEmail).trim().toLowerCase();
  if (itSupportEmail && !singleEmail(itSupportEmail)) throw new AuthError('Enter one valid IT support email address.');
  const expectedVersion = Number(input.expectedVersion);
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) throw new AuthError('The settings version is required.');
  const microsoftSyncEnabled = input.microsoftSyncEnabled === undefined ? Boolean(current.microsoftSyncEnabled) : Boolean(input.microsoftSyncEnabled);
  const intuneSyncEnabled = input.intuneSyncEnabled === undefined ? Boolean(current.intuneSyncEnabled) : Boolean(input.intuneSyncEnabled);
  const teamsAlertsEnabled = input.teamsAlertsEnabled === undefined ? Boolean(current.teamsAlertsEnabled) : Boolean(input.teamsAlertsEnabled);
  const updated = db.prepare(`update companies set name=?,timezone=?,warranty_reminder_days=?,daily_digest_time=?,
    reminder_cadence_days=?,email_alerts_enabled=?,in_app_alerts_enabled=?,assignment_emails_enabled=?,microsoft_sync_enabled=?,
    intune_sync_enabled=?,teams_alerts_enabled=?,intune_stale_days=?,it_support_email=?,version=version+1,updated_at=?
    where id=? and version=?`).run(
      name, timezone, uniqueDays.join(','), dailyDigestTime, reminderCadenceDays,
      input.emailAlertsEnabled ? 1 : 0, input.inAppAlertsEnabled ? 1 : 0, Number(assignmentEmailsEnabled),
      microsoftSyncEnabled ? 1 : 0, intuneSyncEnabled ? 1 : 0, teamsAlertsEnabled ? 1 : 0,
      intuneStaleDays, itSupportEmail, nowIso(), actor.companyId, expectedVersion,
    );
  if (!updated.changes) throw new AuthConflictError('Organisation settings changed while you were editing them. Reload and review the latest values.');
  audit('organisation_settings_changed', { id: actor.id, company_id: actor.companyId }, request, {
    type: 'company', id: actor.companyId,
    metadata: { name, timezone, warrantyReminderDays: uniqueDays, dailyDigestTime, reminderCadenceDays,
      microsoftSyncEnabled, intuneSyncEnabled, teamsAlertsEnabled, intuneStaleDays, itSupportEmail, assignmentEmailsEnabled },
  });
  return getOrganisationSettings(actor);
}

export function changePassword(input: { newPassword: string }, actor: NonNullable<ReturnType<typeof getSessionUser>>, request: Request) {
  if (!actor.mustChangePassword) throw new AuthError('A password change is not required for this account.');
  if (!actor.companyId || actor.companyStatus !== 'active') throw new AuthError('Organisation access is suspended.');
  if (!input.newPassword) throw new AuthError('A new password is required.');
  if (input.newPassword.length < 12 || !/[A-Z]/.test(input.newPassword) || !/[a-z]/.test(input.newPassword) || !/\d/.test(input.newPassword) || !/[^A-Za-z0-9]/.test(input.newPassword)) {
    throw new AuthError('New password must be at least 12 characters and include uppercase, lowercase, number and symbol.');
  }
  const token = crypto.randomBytes(32).toString('hex');
  const now = nowIso();

  db.transaction(() => {
    db.prepare('update users set password_hash = ?, must_change_password = 0, updated_at = ?, version = version + 1 where id = ?')
      .run(bcrypt.hashSync(input.newPassword, 12), now, actor.id);
    db.prepare('delete from sessions where user_id = ?').run(actor.id);
    db.prepare(`insert into sessions
      (id, company_id, user_id, session_hash, expires_at, ip_address, user_agent, created_at)
      values (?, ?, ?, ?, ?, ?, ?, ?)`).run(
        `session_${crypto.randomBytes(16).toString('hex')}`, actor.companyId, actor.id, hashSecret(token),
        new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
        clientIp(request),
        request.headers.get('user-agent'), now,
      );
    audit('password_changed', { id: actor.id, company_id: actor.companyId }, request);
  })();

  return { message: 'Password changed.', redirectTo: actor.role === 'financial' ? '/financials' : '/assets', token };
}

export function administrationHistory(actor: NonNullable<ReturnType<typeof getSessionUser>>) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AuthError('Administrator access required.');
  return db.prepare(`select logs.id, logs.action, logs.created_at as createdAt,
    actor.first_name || ' ' || actor.last_name as actorName,
    target.first_name || ' ' || target.last_name as targetName
    from audit_logs logs
    left join users actor on actor.company_id=logs.company_id and actor.id=logs.actor_user_id
    left join users target on target.company_id=logs.company_id and logs.target_type='user' and target.id=logs.target_id
    where logs.company_id=? and logs.actor_user_id is not null and logs.action in
      ('user_created','user_details_changed','user_deleted','user_role_changed','user_active','user_deactivated',
       'verification_resent','temporary_password_reset','password_reset_sent','organisation_settings_changed',
       'company_welcome_video_updated','company_welcome_video_cleared')
    order by logs.created_at desc, logs.id desc limit 100`).all(actor.companyId);
}

export function listUsers(actor: NonNullable<ReturnType<typeof getSessionUser>>) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AuthError('Administrator access required.');
  return db.prepare(`select id, first_name as firstName, last_name as lastName, email, role, status,
      email_verified_at as emailVerifiedAt,auth_provider as authProvider,entra_object_id as entraObjectId,
      last_login_at as lastLoginAt,created_at as createdAt, version
    from users where company_id = ? order by lower(first_name), lower(last_name)`).all(actor.companyId);
}

export function updateUser(
  input: { userId: string; firstName: string; lastName: string; email: string; expectedVersion: number },
  actor: NonNullable<ReturnType<typeof getSessionUser>>,
  request: Request,
) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AuthError('Administrator access required.');
  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();
  const email = input.email.trim().toLowerCase();
  if (!firstName || !lastName || firstName.length > 100 || lastName.length > 100) {
    throw new AuthError('First and last names are required and must be 100 characters or fewer.');
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AuthError('Enter a valid email address.');
  const target = db.prepare(`select id,first_name as firstName,last_name as lastName,email,
      email_verified_at as emailVerifiedAt,auth_provider as authProvider,version
    from users where id=? and company_id=?`).get(input.userId, actor.companyId) as {
      id: string; firstName: string; lastName: string; email: string;
      emailVerifiedAt: string | null; authProvider: string; version: number;
    } | undefined;
  if (!target) throw new AuthError('User not found.');
  if (!Number.isInteger(input.expectedVersion) || target.version !== input.expectedVersion) throw new AuthConflictError();
  if (target.firstName === firstName && target.lastName === lastName && target.email === email) return;
  const emailChanged = target.email !== email;
  const emailVerifiedAt = emailChanged && target.authProvider !== 'entra' ? null : target.emailVerifiedAt;
  db.transaction(() => {
    const changed = db.prepare(`update users set first_name=?,last_name=?,email=?,email_verified_at=?,
      updated_at=?,version=version+1 where id=? and company_id=? and version=?`)
      .run(firstName, lastName, email, emailVerifiedAt, nowIso(), target.id, actor.companyId, input.expectedVersion);
    if (!changed.changes) throw new AuthConflictError();
    if (emailChanged && target.authProvider !== 'entra') {
      db.prepare('delete from email_verifications where user_id=?').run(target.id);
      db.prepare('delete from password_resets where user_id=?').run(target.id);
    }
    if (emailChanged && target.id !== actor.id) db.prepare('delete from sessions where user_id=?').run(target.id);
    audit('user_details_changed', { id: actor.id, company_id: actor.companyId }, request, {
      type: 'user', id: target.id, metadata: { emailChanged },
    });
  })();
}

export function deleteUser(userId: string, expectedVersion: number, actor: NonNullable<ReturnType<typeof getSessionUser>>, request: Request) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AuthError('Administrator access required.');
  if (userId === actor.id) throw new AuthError('You cannot delete your own account.');
  db.transaction(() => {
    const target = db.prepare('select role,status,version from users where id=? and company_id=?')
      .get(userId, actor.companyId) as { role: string; status: string; version: number } | undefined;
    if (!target) throw new AuthError('User not found.');
    if (!Number.isInteger(expectedVersion) || target.version !== expectedVersion) throw new AuthConflictError();
    if (target.role === 'company_admin' && target.status === 'active') {
      const admins = db.prepare("select count(*) as count from users where company_id=? and role='company_admin' and status='active'")
        .get(actor.companyId) as { count: number };
      if (admins.count <= 1) throw new AuthError('At least one active organisation administrator is required.');
    }
    db.prepare('delete from sessions where user_id=?').run(userId);
    db.prepare('delete from email_verifications where user_id=?').run(userId);
    db.prepare('delete from password_resets where user_id=?').run(userId);
    const changed = db.prepare('delete from users where id=? and company_id=? and version=?').run(userId, actor.companyId, expectedVersion);
    if (!changed.changes) throw new AuthConflictError();
    audit('user_deleted', { id: actor.id, company_id: actor.companyId }, request, { type: 'user', id: userId });
  })();
}

export function resetTemporaryPassword(userId: string, temporaryPassword: string, expectedVersion: number, actor: NonNullable<ReturnType<typeof getSessionUser>>, request: Request) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AuthError('Administrator access required.');
  if (userId === actor.id) throw new AuthError('Use Change password to update your own password.');
  if (temporaryPassword.length < 12 || !/[A-Z]/.test(temporaryPassword) || !/[a-z]/.test(temporaryPassword) || !/\d/.test(temporaryPassword) || !/[^A-Za-z0-9]/.test(temporaryPassword)) {
    throw new AuthError('Temporary password must be at least 12 characters and include uppercase, lowercase, number and symbol.');
  }
  const passwordHash = bcrypt.hashSync(temporaryPassword, 12);
  return db.transaction(() => {
    const target = db.prepare('select email_verified_at as emailVerifiedAt,auth_provider as authProvider,status,version from users where id=? and company_id=?')
      .get(userId, actor.companyId) as { emailVerifiedAt: string | null; authProvider: string; status: string; version: number } | undefined;
    if (!target) throw new AuthError('User not found.');
    if (!Number.isInteger(expectedVersion) || target.version !== expectedVersion) throw new AuthConflictError();
    if (target.authProvider !== 'local') throw new AuthError('Microsoft accounts manage their passwords in Microsoft Entra.');
    if (target.status !== 'active') throw new AuthError('Reactivate this user before resetting their temporary password.');
    const changed = db.prepare('update users set password_hash=?,must_change_password=1,updated_at=?,version=version+1 where id=? and company_id=? and version=?')
      .run(passwordHash, nowIso(), userId, actor.companyId, expectedVersion);
    if (!changed.changes) throw new AuthConflictError();
    db.prepare('delete from sessions where user_id=?').run(userId);
    db.prepare('delete from password_resets where user_id=?').run(userId);
    db.prepare('delete from email_verifications where user_id=?').run(userId);
    let setupUrl: string | undefined;
    if (!target.emailVerifiedAt) {
      const token = crypto.randomBytes(32).toString('hex');
      db.prepare('insert into email_verifications (id,user_id,token_hash,expires_at,created_at) values (?,?,?,?,?)')
        .run(`verification_${crypto.randomBytes(16).toString('hex')}`, userId, hashSecret(`verify:${token}`), new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), nowIso());
      setupUrl = accountSetupUrl(token);
    }
    audit('temporary_password_reset', { id: actor.id, company_id: actor.companyId }, request, { type: 'user', id: userId });
    return setupUrl ? { setupUrl } : {};
  })();
}

export async function createUser(input: { firstName: string; lastName: string; email: string; role: string; temporaryPassword: string; invitationDelivery?: string }, actor: NonNullable<ReturnType<typeof getSessionUser>>, request: Request) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AuthError('Administrator access required.');
  const invitationDelivery = input.invitationDelivery || 'email';
  if (!['email', 'manual'].includes(invitationDelivery)) throw new AuthError('Choose email or manual setup link delivery.');
  if (invitationDelivery === 'email' && !invitationEmailConfigured()) throw new AuthError('Email sending is not configured. Choose a manual setup link to create this user.');
  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();
  const email = input.email.trim().toLowerCase();
  const roles = new Set<UserRole>(['company_admin', 'lead', 'engineer', 'it_team', 'financial', 'read_only', 'auditor']);
  if (!firstName || !lastName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AuthError('Name and a valid email are required.');
  if (!roles.has(input.role as UserRole)) throw new AuthError('Choose a valid role.');
  if (input.temporaryPassword.length < 12 || !/[A-Z]/.test(input.temporaryPassword) || !/[a-z]/.test(input.temporaryPassword) || !/\d/.test(input.temporaryPassword) || !/[^A-Za-z0-9]/.test(input.temporaryPassword)) {
    throw new AuthError('Temporary password must be at least 12 characters and include uppercase, lowercase, number and symbol.');
  }
  const id = `user_${crypto.randomBytes(16).toString('hex')}`;
  const verificationId = `verification_${crypto.randomBytes(16).toString('hex')}`;
  const verificationToken = crypto.randomBytes(32).toString('hex');
  const now = nowIso();
  db.transaction(() => {
    db.prepare(`insert into users
      (id, company_id, first_name, last_name, email, role, status, password_hash, must_change_password, email_verified_at, created_at, updated_at)
      values (?, ?, ?, ?, ?, ?, 'active', ?, 1, null, ?, ?)`).run(
      id, actor.companyId, firstName, lastName, email, input.role, bcrypt.hashSync(input.temporaryPassword, 12), now, now,
    );
    db.prepare(`insert into email_verifications (id, user_id, token_hash, expires_at, created_at)
      values (?, ?, ?, ?, ?)`).run(verificationId, id, hashSecret(`verify:${verificationToken}`), new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), now);
  })();
  try {
    if (invitationDelivery === 'email') await sendVerificationEmail({ to: email, name: firstName, token: verificationToken });
  } catch (error) {
    db.transaction(() => {
      db.prepare('delete from email_verifications where user_id = ?').run(id);
      db.prepare('delete from users where id = ?').run(id);
    })();
    throw error;
  }
  audit('user_created', { id: actor.id, company_id: actor.companyId }, request, { type: 'user', id, metadata: { invitationDelivery } });
  return { id, invitationDelivery, ...(invitationDelivery === 'manual' ? { setupUrl: accountSetupUrl(verificationToken) } : {}) };
}

export async function resendVerification(userId: string, actor: NonNullable<ReturnType<typeof getSessionUser>>, request: Request, invitationDelivery = 'email') {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AuthError('Administrator access required.');
  if (!['email', 'manual'].includes(invitationDelivery)) throw new AuthError('Choose email or manual setup link delivery.');
  const user = db.prepare(`select id, first_name as firstName, email, email_verified_at as emailVerifiedAt
    from users where id = ? and company_id = ? and status = 'active'`).get(userId, actor.companyId) as
    { id: string; firstName: string; email: string; emailVerifiedAt: string | null } | undefined;
  if (!user) throw new AuthError('User not found.');
  if (user.emailVerifiedAt) throw new AuthError('This email address is already verified.');
  const now = Date.now();
  const windowMs = 60 * 60 * 1000;
  const key = hashSecret(`verification-resend:${user.id}`);
  const current = db.prepare('select attempts, window_started_at as windowStartedAt from login_attempts where key_hash = ?')
    .get(key) as { attempts: number; windowStartedAt: number } | undefined;
  const reset = !current || current.windowStartedAt <= now - windowMs;
  if (!reset && current.attempts >= 3) {
    audit('verification_resend_rate_limited', { id: actor.id, company_id: actor.companyId }, request);
    throw new AuthError('Too many verification emails requested. Try again later.');
  }
  db.prepare(`insert into login_attempts (key_hash, attempts, window_started_at, blocked_until)
    values (?, ?, ?, null)
    on conflict(key_hash) do update set attempts = excluded.attempts, window_started_at = excluded.window_started_at`)
    .run(key, reset ? 1 : current.attempts + 1, reset ? now : current.windowStartedAt);
  const token = crypto.randomBytes(32).toString('hex');
  const verificationId = `verification_${crypto.randomBytes(16).toString('hex')}`;
  db.transaction(() => {
    db.prepare('delete from email_verifications where user_id = ? and verified_at is null').run(user.id);
    db.prepare(`insert into email_verifications (id, user_id, token_hash, expires_at, created_at)
      values (?, ?, ?, ?, ?)`).run(verificationId, user.id, hashSecret(`verify:${token}`), new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), nowIso());
  })();
  try {
    if (invitationDelivery === 'email') await sendVerificationEmail({ to: user.email, name: user.firstName, token });
  } catch (error) {
    db.prepare('delete from email_verifications where id = ?').run(verificationId);
    throw error;
  }
  audit('verification_resent', { id: actor.id, company_id: actor.companyId }, request);
  return { invitationDelivery, ...(invitationDelivery === 'manual' ? { setupUrl: accountSetupUrl(token) } : {}) };
}

export async function sendPasswordReset(userId: string, actor: NonNullable<ReturnType<typeof getSessionUser>>, request: Request) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AuthError('Administrator access required.');
  const user = db.prepare(`select id,first_name as firstName,email,email_verified_at as emailVerifiedAt,auth_provider as authProvider
    from users where id=? and company_id=? and status='active'`).get(userId, actor.companyId) as
    { id: string; firstName: string; email: string; emailVerifiedAt: string | null; authProvider: string } | undefined;
  if (!user) throw new AuthError('User not found.');
  if (user.authProvider === 'entra') throw new AuthError('This user signs in with Microsoft and must reset their password through Microsoft.');

  const token = crypto.randomBytes(32).toString('hex');
  const resetId = `reset_${crypto.randomBytes(16).toString('hex')}`;
  const now = nowIso();
  db.transaction(() => {
    db.prepare('delete from password_resets where user_id=? and used_at is null').run(user.id);
    db.prepare(`insert into password_resets (id,user_id,token_hash,expires_at,created_at) values (?,?,?,?,?)`)
      .run(resetId, user.id, hashSecret(`reset:${token}`), new Date(Date.now() + 60 * 60 * 1000).toISOString(), now);
  })();
  try {
    await sendPasswordResetEmail({ to: user.email, name: user.firstName, token });
  } catch (error) {
    db.prepare('delete from password_resets where id=?').run(resetId);
    throw error;
  }
  audit('password_reset_sent', { id: actor.id, company_id: actor.companyId }, request, { type: 'user', id: user.id });
}

export async function requestPasswordReset(email: string, request: Request) {
  if (!allowPublicRequest('password-reset-request', request, 5)) return;
  const user = db.prepare(`select id,first_name as firstName,email,company_id as companyId
    from users where email=? and status='active' and auth_provider='local'`).get(email.trim().toLowerCase()) as
    { id: string; firstName: string; email: string; companyId: string | null } | undefined;
  if (!user) return;

  const token = crypto.randomBytes(32).toString('hex');
  const resetId = `reset_${crypto.randomBytes(16).toString('hex')}`;
  const now = nowIso();
  db.transaction(() => {
    db.prepare('delete from password_resets where user_id=? and used_at is null').run(user.id);
    db.prepare('insert into password_resets (id,user_id,token_hash,expires_at,created_at) values (?,?,?,?,?)')
      .run(resetId, user.id, hashSecret(`reset:${token}`), new Date(Date.now() + 60 * 60 * 1000).toISOString(), now);
  })();
  try {
    await sendPasswordResetEmail({ to: user.email, name: user.firstName, token });
    audit('password_reset_sent', { company_id: user.companyId }, request, { type: 'user', id: user.id });
  } catch {
    db.prepare('delete from password_resets where id=?').run(resetId);
  }
}

export function resetPassword(token: string, newPassword: string, request: Request) {
  if (newPassword.length < 12 || !/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/\d/.test(newPassword) || !/[^A-Za-z0-9]/.test(newPassword)) {
    throw new AuthError('New password must be at least 12 characters and include uppercase, lowercase, number and symbol.');
  }
  const reset = db.prepare(`select password_resets.id,users.id as userId,users.company_id as companyId
    from password_resets join users on users.id=password_resets.user_id
    where password_resets.token_hash=? and password_resets.used_at is null and password_resets.expires_at>?
      and users.status='active' and users.auth_provider='local'`)
    .get(hashSecret(`reset:${token.trim()}`), nowIso()) as { id: string; userId: string; companyId: string | null } | undefined;
  if (!reset) throw new AuthError('Password reset link expired or invalid. Ask your administrator to send a new one.');
  const now = nowIso();
  db.transaction(() => {
    db.prepare('update users set password_hash=?,must_change_password=0,updated_at=?,version=version+1 where id=?')
      .run(bcrypt.hashSync(newPassword, 12), now, reset.userId);
    db.prepare('delete from sessions where user_id=?').run(reset.userId);
    db.prepare('update password_resets set used_at=? where id=?').run(now, reset.id);
    audit('password_reset_completed', { id: reset.userId, company_id: reset.companyId }, request);
  })();
  return { message: 'Password reset. Sign in with your new password.', redirectTo: '/login' };
}

export function verifyEmail(token: string, temporaryPassword: string, request: Request) {
  const verification = db.prepare(`select email_verifications.id, users.id as userId, users.company_id as companyId,
      users.password_hash as passwordHash, users.last_login_at as lastLoginAt
    from email_verifications join users on users.id = email_verifications.user_id
    where email_verifications.token_hash = ? and email_verifications.verified_at is null
      and email_verifications.expires_at > ? and users.status = 'active'`)
    .get(hashSecret(`verify:${token.trim()}`), nowIso()) as { id: string; userId: string; companyId: string | null; passwordHash: string | null; lastLoginAt: string | null } | undefined;
  if (!verification) throw new AuthError('Verification link expired or invalid. Ask your administrator to resend it.');
  if (!temporaryPassword || !verification.passwordHash || !bcrypt.compareSync(temporaryPassword, verification.passwordHash)) {
    throw new AuthError('The temporary password is incorrect.');
  }
  const sessionToken = crypto.randomBytes(32).toString('hex');
  const now = nowIso();
  const firstLogin = verification.lastLoginAt === null;
  db.transaction(() => {
    db.prepare('update users set email_verified_at=?,last_login_at=coalesce(last_login_at,?),updated_at=? where id=? and company_id is ?')
      .run(now, now, now, verification.userId, verification.companyId);
    db.prepare('update email_verifications set verified_at = ? where id = ?').run(now, verification.id);
    db.prepare(`insert into sessions
      (id, company_id, user_id, session_hash, expires_at, ip_address, user_agent, created_at)
      values (?, ?, ?, ?, ?, ?, ?, ?)`).run(
        `session_${crypto.randomBytes(16).toString('hex')}`, verification.companyId, verification.userId, hashSecret(sessionToken),
        new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
        clientIp(request),
        request.headers.get('user-agent'), now,
      );
  })();
  audit('email_verified', { id: verification.userId, company_id: verification.companyId }, request);
  return { message: 'Email verified. Create your permanent password.', redirectTo: firstLogin ? '/change-password?firstLoginWelcome=1' : '/change-password', token: sessionToken };
}

export function setUserStatus(userId: string, status: 'active' | 'deactivated', expectedVersion: number, actor: NonNullable<ReturnType<typeof getSessionUser>>, request: Request) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AuthError('Administrator access required.');
  if (userId === actor.id) throw new AuthError('You cannot deactivate your own account.');
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) throw new AuthConflictError();
  const target = db.prepare('select id,version from users where id=? and company_id=?').get(userId, actor.companyId) as { id: string; version: number } | undefined;
  if (!target) throw new AuthError('User not found.');
  if (target.version !== expectedVersion) throw new AuthConflictError();
  const result = db.prepare('update users set status = ?, updated_at = ?,version=version+1 where id = ? and company_id = ? and version=?')
    .run(status, nowIso(), userId, actor.companyId, expectedVersion);
  if (!result.changes) throw new AuthConflictError();
  if (status === 'deactivated') db.prepare('delete from sessions where user_id = ?').run(userId);
  audit(`user_${status}`, { id: actor.id, company_id: actor.companyId }, request);
}

export function setUserRole(
  userId: string,
  role: UserRole,
  expectedVersion: number,
  actor: NonNullable<ReturnType<typeof getSessionUser>>,
  request: Request,
) {
  if (actor.role !== 'company_admin' || !actor.companyId) throw new AuthError('Administrator access required.');
  const roles = new Set<UserRole>(['company_admin', 'lead', 'engineer', 'it_team', 'financial', 'read_only', 'auditor']);
  if (!roles.has(role)) throw new AuthError('Choose a valid role.');
  const target = db.prepare('select id, role, status, version from users where id = ? and company_id = ?')
    .get(userId, actor.companyId) as { id: string; role: UserRole; status: string; version: number } | undefined;
  if (!target) throw new AuthError('User not found.');
  if (!Number.isInteger(expectedVersion) || target.version !== expectedVersion) throw new AuthConflictError();
  if (target.role === role) return;
  if (userId === actor.id && role !== 'company_admin') {
    throw new AuthError('You cannot remove your own administrator access.');
  }
  db.transaction(() => {
    if (target.role === 'company_admin' && role !== 'company_admin' && target.status === 'active') {
      const administrators = db.prepare(`select count(*) as count from users
        where company_id = ? and role = 'company_admin' and status = 'active'`)
        .get(actor.companyId) as { count: number };
      if (administrators.count <= 1) throw new AuthError('At least one active organisation administrator is required.');
    }
    const changed = db.prepare('update users set role = ?, updated_at = ?,version=version+1 where id = ? and company_id = ? and version=?')
      .run(role, nowIso(), userId, actor.companyId, expectedVersion);
    if (!changed.changes) throw new AuthConflictError();
    audit('user_role_changed', { id: actor.id, company_id: actor.companyId }, request, {
      type: 'user',
      id: userId,
      metadata: { previousRole: target.role, role },
    });
  })();
}
