import { spawnSync, spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';

try {
  if (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length < 32) {
    throw new Error('AUTH_SECRET must contain at least 32 characters. Run the production setup script.');
  }
  const url = new URL(process.env.NEXT_PUBLIC_APP_URL);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw new Error('NEXT_PUBLIC_APP_URL must use HTTPS for a public deployment.');
  }
  accessSync('/app/data', constants.W_OK);
  const command = process.argv.slice(2);
  if (!command.length) throw new Error('A container command is required.');
  if (command[0] === 'node' && command[1] === 'server.js') {
    const restore = spawnSync(process.execPath, ['scripts/apply-pending-restore.mjs'], { stdio: 'inherit' });
    if (restore.status !== 0) throw new Error('Pending restore failed; refusing to start.');
  }
  const child = spawn(command[0], command.slice(1), { stdio: 'inherit' });
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
  child.on('error', error => { console.error(error.message); process.exit(1); });
  child.on('exit', (code, signal) => process.exit(code ?? (signal === 'SIGTERM' ? 143 : 1)));
} catch (error) {
  console.error(`Container startup failed: ${error.message}`);
  process.exit(1);
}
