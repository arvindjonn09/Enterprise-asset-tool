import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const root = git('rev-parse', '--show-toplevel');
process.chdir(root);
const branch = git('symbolic-ref', '--quiet', '--short', 'HEAD');
const head = git('rev-parse', 'HEAD');
const state = git('rev-parse', '--git-path', `agent-sync/${encodeURIComponent(branch)}.txt`);
const command = process.argv[2] || 'status';

if (command === 'reviewed') {
  if (git('status', '--porcelain')) {
    throw new Error('Commit or preserve unfinished work before marking this checkout reviewed.');
  }
  mkdirSync(dirname(state), { recursive: true });
  writeFileSync(state, `${head}\n`);
  console.log(`Reviewed ${branch} at ${head}. This checkpoint stays on this machine.`);
} else if (command === 'install') {
  const config = spawnSync('git', ['config', '--get', 'core.hooksPath'], { encoding: 'utf8' });
  if (config.error || ![0, 1].includes(config.status)) throw new Error('Cannot read Git hook configuration.');
  const configured = config.stdout.trim();
  if (configured && configured !== '.githooks') {
    throw new Error(`Existing hooksPath ${configured}; integrate these hooks manually.`);
  }
  const defaultHooks = git('rev-parse', '--git-path', 'hooks');
  if (!configured && existsSync(defaultHooks) && readdirSync(defaultHooks).some(name => !name.endsWith('.sample'))) {
    throw new Error('Existing files in Git hooks directory; integrate reminders manually to preserve them.');
  }
  git('config', '--local', 'core.hooksPath', '.githooks');
  console.log('Enabled checkout, pull/merge, rewrite and pre-push reminders for this checkout.');
} else if (command === 'status') {
  console.log(`Branch: ${branch}\nHEAD: ${head}\nRead AGENTS.md and docs/agent-handoffs/ before changing code.`);
  const previous = existsSync(state) ? readFileSync(state, 'utf8').trim() : '';
  if (previous) {
    if (!/^[a-f0-9]{40,64}$/.test(previous)) throw new Error('Invalid local review checkpoint.');
    console.log(`\nChanges since local review ${previous}:`);
    console.log(git('log', '--oneline', `${previous}..${head}`) || '(No new commits)');
    console.log(git('diff', '--stat', previous, head) || '(No file changes)');
    console.log(`Inspect full diff: git diff ${previous} ${head}`);
  } else {
    console.log('\nFirst review on this machine/branch: inspect recent history and the current handoff.');
    console.log(git('log', '-8', '--oneline'));
  }
  console.log('\nWorking tree:\n' + (git('status', '--short') || '(clean)'));
  console.log('\nAfter actual review, run: node scripts/agent-sync.mjs reviewed');
} else {
  throw new Error('Usage: node scripts/agent-sync.mjs [status|reviewed|install]');
}
