import crypto from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { writeFileSync } from 'node:fs';

// Exclusive creation protects existing secrets and existing database volume names.
const interactive = process.stdin.isTTY && process.stdout.isTTY;
const prompt = interactive ? createInterface({ input: stdin, output: stdout }) : null;
async function setting(name, label, fallback = '') {
  if (process.env[name] !== undefined) return process.env[name].trim();
  if (!prompt) return fallback;
  const answer = (await prompt.question(`${label}${fallback ? ` [${fallback}]` : ''}: `)).trim();
  return answer || fallback;
}
const organisationName = await setting('SETUP_ORGANISATION_NAME', 'Organisation name', 'Asset Management');
const adminEmail = await setting('SETUP_ADMIN_EMAIL', 'Administrator email');
const portValue = await setting('SETUP_PORT', 'Local HTTPS port', '443');
prompt?.close();

if (!organisationName || /[\r\n']/.test(organisationName)) throw new Error('Enter a valid organisation name.');
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) throw new Error('Invalid administrator email.');
if (!/^\d{1,5}$/.test(portValue) || Number(portValue) < 1 || Number(portValue) > 65535) {
  throw new Error('Choose a local HTTPS port from 1 to 65535.');
}
const port = Number(portValue);
const appUrl = `https://localhost${port === 443 ? '' : `:${port}`}`;
const url = new URL(appUrl);
const password = `Aa7!${crypto.randomBytes(24).toString('base64url')}`;
const quote = value => {
  if (/[\r\n']/.test(value)) throw new Error('Configuration values cannot contain newlines or single quotes.');
  return `'${value}'`;
};
const settings = {
  COMPOSE_PROJECT_NAME: `assets-fresh-${crypto.randomBytes(4).toString('hex')}`,
  ASSETS_PORT: String(port),
  AUTH_SECRET: crypto.randomBytes(48).toString('hex'),
  ASSETS_ADMIN_EMAIL: adminEmail,
  ASSETS_ADMIN_PASSWORD: password,
  ASSETS_ORGANISATION_NAME: organisationName,
  NEXT_PUBLIC_APP_URL: url.origin,
  ASSETS_DOMAIN: url.hostname,
  ACME_EMAIL: adminEmail,
  MICROSOFT_SSO_ENABLED: 'false',
  MICROSOFT_REQUIRE_SSO: 'false',
  SMTP_HOST: '',
  SMTP_PORT: '587',
  SMTP_USER: '',
  SMTP_PASS: '',
  SMTP_FROM: '',
};
writeFileSync('.env.docker', '# Fresh installation. Keep this file private. Never commit it.\n' +
  Object.entries(settings).map(([key, value]) => `${key}=${quote(value)}`).join('\n') + '\n',
  { flag: 'wx', mode: 0o600 });
console.log('Created .env.docker with new credentials and unique persistent volume names.');
console.log(`Local URL: ${url.origin}`);
console.log('The generated administrator password is saved in .env.docker. Keep that file private.');
console.log('This is a fresh installation with new, empty database and backup volumes.');
