# AssetHalo for Windows

Build with Node.js 24 on Windows:

```powershell
cd windows-installer
npm ci
npm test
npm run test:smoke
npm run build
npm run verify:package
```

The installer is written to `../dist/AssetManagement-Setup.exe`. Install it,
then enter your administrator's HTTPS server origin on first launch (for example
`https://assets.example.com` or `https://localhost:3210` if the existing Docker
server runs on that computer). A trusted TLS certificate is required. There is
no certificate bypass. Clients on other computers must use the server's hostname,
not localhost. This installer does not install Docker, Next.js, or a database.

The app opens in a Windows window without an address bar or browser menu and
creates desktop and Start menu shortcuts. Only one instance runs at a time.
The server address is saved in `%APPDATA%/AssetHalo/server.json`; close the app
and remove that file to choose another server. The URL is public configuration,
not a secret. No credentials are stored in that file.

## Security boundary

The remote app has no Node.js access, preload script, IPC bridge, shell execution,
or filesystem API. Chromium sandboxing and context isolation are enabled.
Developer tools and debugging shortcuts are disabled. Cross-origin navigation,
popups, embedded webviews, and cross-origin network requests are blocked. Only
camera/video permission is allowed for the configured server. Microphone,
location, notification, and other permissions are denied. Downloads are limited
to the server and use the system's save dialog. TLS validation stays enabled.

Production Electron fuses disable RunAsNode, NODE_OPTIONS and Node debugging;
enable OS-protected cookie encryption and ASAR integrity checks; and restrict
startup to the packaged ASAR. Integrity checks do not replace code signing.
The explicit packaging allowlist excludes application source, `.env` files,
private keys, SQLite files, and migration data.

Local email/password sign-in is supported. Microsoft SSO and links to outside
sites are blocked by the origin restriction; adding SSO requires a separately
reviewed authentication flow. Printing can still use the web app's Print button.
Keep the server and Electron runtime patched and rebuild/distribute the desktop
client for Electron security updates.

Users can inspect code and data delivered to any client, including a desktop
client, and administrators can alter programs on their own machines. Disabling
developer tools reduces casual inspection; it is not a confidentiality guarantee.
Hashing cannot hide readable pages or JavaScript. Password hashing, session token
hashing, permissions, tenant isolation, and credential storage belong on the
server. Existing bcrypt password hashes and HMAC-SHA-256 token hashes stay there.
Do not put server secrets in NEXT_PUBLIC variables or client responses.

## Distribution

The build is unsigned unless your build environment supplies a Windows code
signing identity to electron-builder. For broad production distribution, sign
with your organization's Authenticode certificate and protect the signing key.
Windows may warn about unsigned installers. A SHA-256 checksum detects changes
when compared with a trusted checksum; it does not authenticate the publisher.

To publish a reviewed release through the existing app download endpoint, update
`version.json` and the package version together, build, then run from the app root:

```powershell
node scripts/publish-app-release.mjs windows
```

The publishing script creates a versioned executable, updates the alias, and
records the size and SHA-256 hash. This is manual publishing; the desktop client
does not execute downloaded updates automatically.
