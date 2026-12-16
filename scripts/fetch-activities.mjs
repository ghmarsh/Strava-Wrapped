// Copyright 2026 Grant.
// Downloads Strava data into data/ (all git-ignored; scripts/build-data.mjs publishes a trimmed copy):
//   data/athlete.json     - profile and shoes
//   data/activities.json  - every activity (summary)
//   data/details.json     - per-activity details (best efforts, splits, calories), cached: only new
//                           activities are fetched. Runs first. Waits out Strava's 15-minute rate limit.
// Refreshes the access token in strava-secrets.json when it has expired.
// Usage: node scripts/fetch-activities.mjs [--no-details]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = join(root, 'data');
const secretsFile = join(root, 'strava-secrets.json');
const secrets = JSON.parse(readFileSync(secretsFile, 'utf8'));
const readJson = (f, dflt) => existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : dflt;
const sleep = ms => new Promise(r => setTimeout(r, ms));
mkdirSync(dataDir, { recursive: true });

async function accessToken() {
  if (secrets.accessToken && secrets.expiresAt > Date.now() / 1000 + 120) return secrets.accessToken;
  const res = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: secrets.clientId, client_secret: secrets.clientSecret, refresh_token: secrets.refreshToken, grant_type: 'refresh_token' }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error('Token refresh failed (' + res.status + '): ' + JSON.stringify(body.errors || body.message));
  Object.assign(secrets, { accessToken: body.access_token, refreshToken: body.refresh_token, expiresAt: body.expires_at });
  writeFileSync(secretsFile, JSON.stringify(secrets, null, 2) + '\n');
  return body.access_token;
}

// Waits until the next 15-minute window (Strava's windows start on the quarter hour).
async function waitForWindow(why) {
  const ms = 15 * 60 * 1000, wait = ms - (Date.now() % ms) + 5000;
  console.log(why + '; waiting ' + Math.round(wait / 60000) + ' min for the next rate-limit window');
  await sleep(wait);
}

async function api(path) {
  for (;;) {
    const res = await fetch('https://www.strava.com/api/v3' + path, { headers: { Authorization: 'Bearer ' + await accessToken() } });
    if (res.status === 429) { await waitForWindow('Rate limited'); continue; }
    const body = await res.json();
    if (!res.ok) { const e = new Error(path + ' failed (' + res.status + '): ' + JSON.stringify(body.errors || body.message)); e.status = res.status; throw e; }
    // Usage headers look like "120,800" (15-minute, daily). Pause before hitting the 15-minute cap.
    const limit = (res.headers.get('x-readratelimit-limit') || res.headers.get('x-ratelimit-limit') || '').split(',').map(Number);
    const usage = (res.headers.get('x-readratelimit-usage') || res.headers.get('x-ratelimit-usage') || '').split(',').map(Number);
    if (limit[1] && usage[1] >= limit[1] - 5) throw new Error('Daily rate limit nearly used (' + usage[1] + '/' + limit[1] + '); run again tomorrow');
    if (limit[0] && usage[0] >= limit[0] - 3) await waitForWindow('Used ' + usage[0] + '/' + limit[0] + ' requests this window');
    return body;
  }
}

// Profile and shoes.
const athlete = await api('/athlete');
const gearIds = new Set();
const activities = [];
for (let page = 1; ; page++) {
  const batch = await api('/athlete/activities?per_page=200&page=' + page);
  activities.push(...batch);
  if (batch.length < 200) break;
}
activities.forEach(a => a.gear_id && gearIds.add(a.gear_id));
const gear = readJson(join(dataDir, 'athlete.json'), {}).gear || {};
for (const id of gearIds) {
  try { const g = await api('/gear/' + id); gear[id] = { name: g.name || [g.brand_name, g.model_name].filter(Boolean).join(' '), distance: g.distance, retired: g.retired }; }
  catch (e) { console.log('Gear ' + id + ': ' + e.message); }
}
writeFileSync(join(dataDir, 'athlete.json'), JSON.stringify({ athlete, gear }, null, 1));
writeFileSync(join(dataDir, 'activities.json'), JSON.stringify(activities, null, 1));
console.log(activities.length + ' activities; ' + Object.keys(gear).length + ' gear');

if (!process.argv.includes('--no-details')) {
  const detailsFile = join(dataDir, 'details.json');
  const details = readJson(detailsFile, {});
  const isRun = a => /Run$/.test(a.sport_type || a.type);
  const todo = activities.filter(a => !details[a.id]).sort((a, b) => isRun(b) - isRun(a));
  console.log(todo.length + ' activities need details (' + todo.filter(isRun).length + ' runs)');
  let done = 0;
  for (const a of todo) {
    try {
      const d = await api('/activities/' + a.id + '?include_all_efforts=false');
      details[a.id] = {
        calories: d.calories,
        description: d.description || '',
        best: (d.best_efforts || []).map(b => ({ name: b.name, t: b.elapsed_time, pr: b.pr_rank || 0 })),
        splits: (d.splits_standard || []).map(s => ({ d: s.distance, t: s.moving_time, e: s.elevation_difference, hr: s.average_heartrate })),
      };
    } catch (e) {
      if (e.status === 404) { details[a.id] = { missing: 1 }; continue; }
      console.log(e.message); break;
    }
    if (++done % 25 === 0) { writeFileSync(detailsFile, JSON.stringify(details)); console.log(done + '/' + todo.length + ' details'); }
  }
  writeFileSync(detailsFile, JSON.stringify(details));
  console.log('Details: ' + Object.keys(details).length + ' cached');
}
