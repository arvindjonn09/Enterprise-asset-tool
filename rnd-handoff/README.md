# R&D custody candidate

This branch includes the custody changes over baseline `48e6185`. The application source is at the repository root. The agent definitions, test harness and readiness record are in this directory. Paths in the historical handoff refer to the original R&D machine. Resolve your local pack root before testing.

Use the reviewed source intake and disposable runner controls in AGENTS.md. Prepare lockfile-verified public dependencies for Linux x64 and Node 24.22.3. Inside a fresh offline runner, stage the selected source files in a writable workspace and use an invented location reference in place of the bundled dataset. The previous build used this synthetic input at `src/lib/assets/location-reference.json`:

```json
{"QZ":{"region":"APAC","alpha3":"QZZ","fullName":"Fixtureland","areas":{"FX":"Fixture District"}}}
```

With the offline npm cache, Node headers and native compiler available, run `npm ci --offline --ignore-scripts --no-audit --no-fund`, rebuild `better-sqlite3` from source against the installed Node version, then run `npm run build`. Copy `.next/static` and the reviewed public assets into the standalone bundle at `.next/standalone/.next/static` and `.next/standalone/public`. Start from the standalone directory with the fresh database, synthetic administrator and loopback settings in RND-BUG-TESTING.md. Its archive digest applies specifically to the previously packaged binary.

For the fake SMTP check, use the verified offline runner as uid 65534 with only loopback networking, then run `env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/tmp TMPDIR=/tmp /usr/local/bin/node rnd-handoff/smoke.mjs` from the staged project root. Use invented test records throughout. Customer distribution remains on hold as detailed in CUSTOMER-READINESS.md.
