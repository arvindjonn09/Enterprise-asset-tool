# Codebase guide

Use CODEMAP.md to find a feature; this guide explains how screens, APIs, and data logic
work together. Application code lives in `src`; setup and operational files stay
at the project root.

## Folder responsibilities

```text
src/
  app/
    (pages)/              Page routes
      (auth)/             Login, reset password, change password, verify email
      assets/             Includes [id] detail route
      dispatch/           Includes [id]/print packing slip
      stocktakes/         Includes [stocktakeId] detail route
      ...                 Other page routes
    api/                  API endpoints
    layout.tsx            Root HTML, metadata, theme, PWA runtime
    globals.css           Shared application styles
    error.tsx             Application error boundary
    not-found.tsx         Unknown-route UI
    manifest.ts           PWA manifest
  components/             UI grouped by subject
  lib/                    Logic grouped by subject
  types/                  External package declarations
  proxy.ts                Request security and deployment checks
  instrumentation.ts      Database initialization at server startup
```

`(pages)` and `(auth)` are route groups. Their names do not appear in URLs:
`src/app/(pages)/(auth)/login/page.tsx` serves `/login`.
Square brackets identify dynamic URL parameters, such as `/assets/[id]`.
API endpoints stay under `src/app/api`, so `api/assets/route.ts` serves `/api/assets`.

The `@/` import prefix means `src/`. For example,
`@/lib/auth/auth-store` refers to `src/lib/auth/auth-store.ts`.

## Feature navigation

[CODEMAP.md](CODEMAP.md) is the authoritative index of current feature paths,
APIs, styles, tests, and search anchors. Read the relevant row first; use this
guide for folder responsibilities and architectural explanations rather than
loading both documents in full.

Shared screens select a view or kind from their page route. Follow that prop to
the matching render branch and API action. Microsoft SSO belongs to auth;
directory, Intune, Teams, and mail integrations belong to Microsoft services.
Reporting token authorization stays with reporting.

The example flow paths below are relative to src/.

## Explain the login flow

Open these files in order:

1. `app/(pages)/(auth)/login/page.tsx`: renders the form and checks whether Microsoft login is enabled.
2. `components/auth/login-form.tsx`: defines the email/password fields and optional Microsoft sign-in link.
3. `components/auth/auth-form-shell.tsx`: submits the form to `/api/auth/login` and handles the result.
4. `app/api/auth/login/route.ts`: validates the HTTP request, invokes authentication, and sets the session cookie.
5. `lib/auth/auth-store.ts`: checks credentials and manages accounts and sessions.
6. `lib/database/db-path.ts`: resolves the SQLite database location. Authentication opens the database through its existing store; asset modules use `lib/database/assets-db.ts`.

After login, `app/(pages)/page.tsx` redirects the user to the appropriate page.
`lib/auth/page-auth.ts` and `lib/auth/permissions.ts` protect application pages
and operations. Microsoft sign-in begins at `app/api/auth/microsoft/start/route.ts`
and returns through its sibling `callback` route.

## Explain the asset flow

1. `app/(pages)/assets/page.tsx`: selects the assets view.
2. `components/assets/asset-module-page.tsx`: checks access and supplies the user context.
3. `components/assets/assets-page.tsx`: renders the screen and calls the APIs.
4. `app/api/assets/route.ts`: checks permissions and dispatches requested actions.
5. `lib/assets/asset-management.ts`: applies asset and employee lifecycle rules.
6. `lib/database/assets-db.ts`: provides SQLite access; `lib/database/db-path.ts` selects the database file.

For stocktakes and repairs, start with `components/operations/operations-module-page.tsx`,
then `operations-page.tsx`, `app/api/operations/route.ts`, and
`lib/operations/asset-operations.ts`.

## Styles, scripts, and deployment

Feature CSS sits next to its component, for example `components/assets/assets-page.css`.
Page-specific styles remain next to their routes, including public handover and
dispatch packing slips. Global styles stay in `app/globals.css`.

The root `scripts` folder contains `*-smoke.mjs` checks, database backup/restore,
seed tools, Microsoft sync, and notification workers. `package.json` lists the
supported commands. These scripts use direct relative imports into `src/lib`;
Node does not use the TypeScript `@/` alias for these imports.

`Dockerfile` packages the Next.js standalone build and the JavaScript modules
needed by workers. `deploy` contains nginx configuration. `windows-installer`
is a separate Electron package. `public/downloads` and `dist` contain release
artifacts rather than application source.

Runtime databases, migration snapshots, certificates, and environment files
remain in their existing locations. The source organization does not change
database schema or storage locations.

## Adding or finding code

- Start with the page route when explaining a user-facing feature.
- Put screen components and their CSS in the matching `components` subject folder.
- Put business logic in the corresponding `lib` folder and database infrastructure in `lib/database`.
- Put endpoint handlers under `app/api`; preserve permission checks at their existing boundaries.
- Use `@/` imports in application code and direct relative imports in Node scripts.
- Keep framework special files, static assets, and root configuration in their required locations.
- When moving a module, update tests that read source files and Docker copy paths as well as imports.
