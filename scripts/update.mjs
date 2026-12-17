// Copyright 2026 Grant.
// One command to refresh the page: downloads new activities from Strava, rebuilds data/strava-data.js,
// and with --push commits and pushes it (plus new race photos) so GitHub Pages republishes the site.
// Usage: node scripts/update.mjs [--push] [--no-details]
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit' });
const node = process.execPath;
const passDetails = process.argv.includes('--no-details') ? ['--no-details'] : [];

run(node, [join('scripts', 'fetch-activities.mjs'), ...passDetails]);
run(node, [join('scripts', 'build-data.mjs')]);

if (process.argv.includes('--push')) {
  run('git', ['add', 'data/strava-data.js', 'images/races']);
  const changed = execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: root, encoding: 'utf8' }).trim();
  if (!changed) { console.log('No changes to publish.'); process.exit(0); }
  run('git', ['commit', '-m', 'Update Strava data ' + new Date().toISOString().slice(0, 10)]);
  // Pick up anything edited on GitHub (e.g. the README) first, so the push isn't rejected.
  run('git', ['pull', '--rebase']);
  run('git', ['push']);
  console.log('Pushed. GitHub Pages will update in a minute or two.');
}
