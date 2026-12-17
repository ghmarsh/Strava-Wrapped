// Copyright 2026 Grant.
// Shared Strava API access: refreshes the access token in strava-secrets.json when it has expired (never prints
// it) and waits out Strava's 15-minute rate limit.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const secretsFile = join(root, 'strava-secrets.json');
const secrets = JSON.parse(readFileSync(secretsFile, 'utf8'));
export const sleep = ms => new Promise(r => setTimeout(r, ms));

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

export async function api(path) {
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
