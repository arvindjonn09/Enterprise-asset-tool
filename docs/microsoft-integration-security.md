# Microsoft integration security

Review date: 17 November 2026. This is a source review, not a production security certification. No production secrets or database contents were inspected. The public admin URL could not be reached by the web inspection tool. Changes require a separately authorised deployment.

## Verified source controls

- `/api/microsoft` requires `manage_company_users`; the service additionally requires a company administrator and scopes records to that administrator's company.
- The admin mailbox form saves mailbox address, tenant ID and client ID. Those identifiers are not credentials. Client secrets stay in the server environment; status responses omit them. Audit entries for mailbox settings omit secrets.
- Power BI tokens entered through the form are stored as SHA-256 hashes, never returned by the integration status API. They are bearer credentials and currently have no automatic expiry; replace them regularly and immediately after suspected exposure. Environment-configured reporting tokens remain plaintext runtime secrets.
- Proxy protections include CSP, same-host checks on API mutations, frame denial and production HSTS. These depend on correct HTTPS and reverse proxy deployment.
- Mailbox credentials are restricted to the organisation identified by `ONBOARDING_COMPANY_SLUG` or `OFFBOARDING_COMPANY_SLUG`. Saved mailbox settings cannot grant another organisation the shared credential. Missing ownership fails closed. SMTP has separate organisation gating.
- Directory and mailbox token requests reject redirects and have timeouts. This prevents forwarding credential POST bodies through redirects.

## Required production setup

1. Set each mailbox ownership slug to the exact owning organisation slug in both web and worker environments before deploying this change. Without it, Graph mailbox sending and intake stop. Existing records and queued messages are preserved. Do not enable sending just to test: doing so can release queued emails.
2. Keep production credentials out of source, frontend variables, screenshots, tickets and chat. Restrict runtime environment, container/Docker access, backups, deployment credentials and production logs to authorised operators. Developers should use separate development identities and have no routine access to production secrets or deployment authority. Inspect access without displaying secret values.
3. For the strongest practical identity design, use managed identity or workload identity federation where hosting supports it; otherwise use certificate authentication with private keys protected in a secret manager such as Azure Key Vault. The current code uses client secrets: certificates, managed identity and vault integration require additional implementation and tenant/hosting configuration. Merely moving a secret to a vault does not stop deployed code from using an identity it is authorised to access.
4. Separate SSO, directory read and mail application registrations. Grant only required Graph permissions; restrict mailbox access with Exchange Online Application RBAC and verify effective access. Avoid overlapping unscoped Entra grants that defeat mailbox restrictions. Require MFA and appropriate Conditional Access for administrative users; review emergency local login access separately.
5. Until migration away from client secrets, use generated, short-lived credentials, monitored expiry and a rotation procedure. Rotate any credential previously shared or exposed. Revoke its old value after validating the replacement. Never put a secret into a tenant/client ID field.
6. Protect administrative access with an identity-aware gateway or VPN where operationally appropriate. Enforce HTTPS, restrict origin ports, review sign-in/audit logs and alert on credential changes and unexpected Graph activity.

An ordinary internet visitor should not receive secrets through these APIs. A person who controls the server, Docker, debugger, or deployed code can capture runtime credentials or use its Microsoft permissions. No application-side encryption can guarantee secrecy from that person; separation of access and deployment authority is essential.

Browser developer tools can inspect values entered in that browser, including a new Power BI token before it is sent. A password input masks the display; it cannot hide a value from the person controlling the browser. Microsoft client secrets are not entered through the current admin form.

## Validation and rollback

Route: FULL. Backend owns runtime changes, QA owns regression fixtures, Security owns this setup guidance. Acceptance criteria: withhold shared Microsoft mailbox credentials from foreign companies even with saved enabled settings; fail closed without ownership; preserve SMTP ownership; omit secrets from status; reject credential-bearing token redirects; preserve all existing application records.

Changed files:
- `src/lib/microsoft/mailbox-settings.mjs`
- `src/lib/microsoft/m365-users.ts`
- `scripts/microsoft-sync.mjs`
- `scripts/microsoft-mail-smoke.mjs`
- `scripts/microsoft-integration-smoke.mjs`
- `scripts/m365-users-smoke.mjs`
- `scripts/dispatch-smoke.mjs` (owner slug in isolated server and worker fixtures)
- `docs/CODEMAP.md`
- `docs/microsoft-integration-security.md` (new)

Checks run on 17 November 2026:

| Command / check | Result |
| --- | --- |
| `node scripts/microsoft-mail-smoke.mjs` | Passed, exit 0 |
| `node scripts/smtp-workflow-smoke.mjs` | Passed, exit 0 |
| `node scripts/microsoft-integration-smoke.mjs` | Passed, exit 0 |
| ESLint on all seven changed code/test files | Passed, exit 0 |
| `npx.cmd tsc --noEmit --incremental false` | Passed, exit 0 |
| `npm.cmd run lint` in isolated source copy | Passed, exit 0 |
| `npm.cmd run build` in isolated source copy with temporary build databases | Passed, exit 0 |
| `npm.cmd run test:dispatch` in isolated source copy | Passed, exit 0 |
| `npm.cmd run test:m365-users` in isolated source copy | Passed, exit 0 |
| `npm.cmd run test:offboarding` in isolated source copy | Mail check passed; browser check failed, exit 1, waiting for an exact location label at `scripts/offboarding-smoke.mjs:101`. The untouched Administration component renders that label across separate elements without the expected dash. No fix to that unrelated UI/test is included. |
| `npm.cmd test` in isolated source copy | Incomplete. Camera, device label, offline, backup, security and authorisation checks passed. Password-reset check stalled after its server exited; the isolated test process was stopped after more than three minutes (suite exit -1). Later suite members were not reached through this command. |
| Regression check using original mailbox helper | Expected assertion failure: foreign company received the environment mailbox address. Updated helper passes. |
| Unauthenticated public HTTPS GETs to `/admin` and `/api/microsoft` | Connection failed; production behaviour unverified. |

Broad runtime checks used `C:\Users\xqn42367\AppData\Local\Temp\assets-ms-security-8d2ba7e4b7634f4e89a3622035d58b50`, excluding production `.env*` and data, with integration environment cleared and temporary database paths. Test integrations were mocked or loopback-only. Logs are retained there as `lint.log`, `build.log`, `suite-rerun.log`, `test-dispatch.log`, `test-m365-users.log`, `test-offboarding.log` and `baseline-check.log`. An initial suite attempt failed because Turbopack rejected a dependency junction outside its root; copying dependencies resolved that setup issue. The original workspace-wide lint scan was stopped and rerun successfully in the isolated copy.

Independent Code Reviewer and Security reviews approved the focused source diff; QA identified and re-reviewed the corrected dispatch fixture. Full runtime acceptance remains conditional because of the incomplete suite and offboarding UI assertion. No deployment approval is claimed.

`scripts/microsoft-mail-smoke.mjs` uses an in-memory database and mocked fetch to verify owner access, cross-company denial with saved settings, missing-owner denial, status redaction, and SMTP-independent Graph gating. Directory smoke tests assert redirect rejection and timeout options. No real mailbox calls are needed for these checks.


Microsoft guidance:
- https://learn.microsoft.com/en-us/entra/identity-platform/security-best-practices-for-app-registration
- https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials
- https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac
