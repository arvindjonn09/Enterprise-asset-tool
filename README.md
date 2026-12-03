# Asset Management

A Next.js application for managing assets, employees, stocktakes, dispatch,
onboarding, offboarding, and finance, with Microsoft integration and a Windows client.

Working on this repo from a second machine? See
[docs/MULTI-MACHINE-SETUP.md](docs/MULTI-MACHINE-SETUP.md) for setup, the daily
sync and the change log.

For a fresh installation on another machine, use the Docker setup in
[PRODUCTION.txt](PRODUCTION.txt). It creates a new, empty database and starts
the application without requiring host Node.js.

Start with the [codebase guide](docs/codebase-guide.md) for the folder map,
feature entry points, and examples of how requests move through the application.

## Where to look

| Folder | Purpose |
| --- | --- |
| `src/app/(pages)` | Page routes; authentication pages are inside `(auth)` |
| `src/app/api` | HTTP API endpoints |
| `src/components` | Screen components and reusable UI, grouped by subject |
| `src/lib` | Business logic, database access, and integrations, grouped by subject |
| `src/types` | External library type declarations |
| `public` | Images, offline/service worker files, and published downloads |
| `scripts` | Tests, workers, backup/restore, setup, and seed tools |
| `deploy` | Deployment configuration |
| `windows-installer` | Electron desktop client and installer |
| `docs` | Codebase documentation |

## Development

Use Node.js 24 and npm 11, as specified in `package.json`.

```sh
npm ci
npm run dev
```

Keep environment configuration at the project root. See
[Windows localhost instructions](RUN-WINDOWS-LOCALHOST.txt) and
[production instructions](PRODUCTION.txt) for the existing setup procedures.

## Checks

```sh
npm run build
npx tsc --noEmit
npm run lint
npm test
```

The smoke tests create temporary databases. Do not point checks, workers, or
seed scripts at a production database. After moving routes, use `npx next typegen`
to refresh generated route types before running TypeScript on an existing checkout.

Browser smoke tests require Chromium (`npx playwright install chromium`). On
Linux, use `npx playwright install --with-deps chromium` to include its system
dependencies. Photo recognition tests also need fonts and fontconfig to render
their image fixtures. Run the backup permission check on Linux; it asserts POSIX
file permissions that Windows does not provide.
