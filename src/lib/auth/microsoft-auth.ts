import 'server-only';

import crypto from 'node:crypto';
import { ConfidentialClientApplication, CryptoProvider } from '@azure/msal-node';
import { AuthError, loginWithEntra, type UserRole } from '@/lib/auth/auth-store';

const roleMap: Record<string, UserRole> = {
  'Asset.Admin': 'company_admin',
  'Asset.Manager': 'lead',
  'Asset.Editor': 'engineer',
  'Asset.Viewer': 'read_only',
  'Asset.Auditor': 'auditor',
  'Asset.ITTeam': 'it_team',
  'Asset.Financial': 'financial',
};

type LoginState = { state: string; nonce: string; verifier: string; createdAt: number };

function setting(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new AuthError(`Microsoft sign-in is not configured (${name}).`);
  return value;
}

function client() {
  const tenantId = setting('MICROSOFT_TENANT_ID');
  return new ConfidentialClientApplication({ auth: {
    clientId: setting('MICROSOFT_SSO_CLIENT_ID'),
    clientSecret: setting('MICROSOFT_SSO_CLIENT_SECRET'),
    authority: `https://login.microsoftonline.com/${tenantId}`,
  } });
}

function signature(value: string) {
  return crypto.createHmac('sha256', setting('AUTH_SECRET')).update(value).digest('base64url');
}

export function microsoftSsoEnabled() {
  return process.env.MICROSOFT_SSO_ENABLED === 'true';
}

export function sealLoginState(state: LoginState) {
  const value = Buffer.from(JSON.stringify(state)).toString('base64url');
  return `${value}.${signature(value)}`;
}

export function openLoginState(cookie: string | undefined) {
  if (!cookie) throw new AuthError('Microsoft sign-in session is missing.');
  const [value, supplied] = cookie.split('.');
  const expected = signature(value || '');
  if (!supplied || supplied.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    throw new AuthError('Microsoft sign-in session is invalid.');
  }
  const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as LoginState;
  if (!parsed.state || !parsed.nonce || !parsed.verifier || Date.now() - parsed.createdAt > 10 * 60 * 1000) {
    throw new AuthError('Microsoft sign-in session expired.');
  }
  return parsed;
}

export async function beginMicrosoftLogin() {
  if (!microsoftSsoEnabled()) throw new AuthError('Microsoft sign-in is not enabled.');
  const provider = new CryptoProvider();
  const pkce = await provider.generatePkceCodes();
  const loginState: LoginState = {
    state: crypto.randomBytes(24).toString('base64url'),
    nonce: crypto.randomBytes(24).toString('base64url'),
    verifier: pkce.verifier,
    createdAt: Date.now(),
  };
  const url = await client().getAuthCodeUrl({
    scopes: ['openid', 'profile', 'email'],
    redirectUri: setting('MICROSOFT_SSO_REDIRECT_URI'),
    responseMode: 'query',
    state: loginState.state,
    nonce: loginState.nonce,
    codeChallenge: pkce.challenge,
    codeChallengeMethod: 'S256',
  });
  return { url, cookie: sealLoginState(loginState) };
}

export async function completeMicrosoftLogin(code: string, state: string, cookie: string | undefined, request: Request) {
  const expected = openLoginState(cookie);
  if (!code || !state || state !== expected.state) throw new AuthError('Microsoft sign-in state did not match.');
  const result = await client().acquireTokenByCode({
    code,
    scopes: ['openid', 'profile', 'email'],
    redirectUri: setting('MICROSOFT_SSO_REDIRECT_URI'),
    codeVerifier: expected.verifier,
    nonce: expected.nonce,
  });
  const claims = (result.idTokenClaims || {}) as Record<string, unknown>;
  if (claims.nonce !== expected.nonce) throw new AuthError('Microsoft sign-in nonce did not match.');
  const roles = Array.isArray(claims.roles) ? claims.roles.filter((role): role is string => typeof role === 'string' && Boolean(roleMap[role])) : [];
  if (roles.length !== 1) throw new AuthError('Assign exactly one Asset Management app role in Microsoft Entra.');
  const email = String(claims.preferred_username || claims.email || '').trim().toLowerCase();
  const name = String(claims.name || '').trim();
  const pieces = name.split(/\s+/);
  return loginWithEntra({
    objectId: String(claims.oid || ''),
    tenantId: String(claims.tid || ''),
    email,
    firstName: String(claims.given_name || pieces[0] || ''),
    lastName: String(claims.family_name || pieces.slice(1).join(' ')),
    role: roleMap[roles[0]],
  }, request);
}

