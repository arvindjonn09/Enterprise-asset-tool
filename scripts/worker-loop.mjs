import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const tasks = {
  backup: ['backup.mjs'],
  notifications: ['microsoft-sync.mjs', 'notification-worker.mjs'],
}[process.argv[2]];
if (!tasks) throw new Error('Expected backup or notifications worker.');
let child;
let stopping = false;
let timer;
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
  stopping = true;
  clearTimeout(timer);
  if (child) child.kill(signal);
  else process.exit(0);
});
async function cycle() {
  for (const task of tasks) {
    if (stopping) return process.exit(0);
    await new Promise((resolve, reject) => {
      child = spawn(process.execPath, [`scripts/${task}`], { stdio: 'inherit' });
      child.once('error', reject);
      child.once('exit', code => {
        child = undefined;
        if (stopping || code === 0) resolve();
        else reject(new Error(`${task} failed (${code}); restarting worker.`));
      });
    });
  }
  if (stopping) return process.exit(0);
  writeFileSync('/tmp/worker-heartbeat', new Date().toISOString());
  timer = setTimeout(() => cycle().catch(fail), 60_000);
}
function fail(error) { console.error(error.message); process.exit(1); }
await cycle().catch(fail);
