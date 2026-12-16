// Copyright 2026 Grant.
// One-time step: exchanges the authorization code in strava-secrets.json (or given as an argument)
// for an access token and refresh token, and saves them back to the file. Never prints the tokens.
// Usage: node scripts/exchange-code.mjs [code]
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'strava-secrets.json');
const secrets = JSON.parse(readFileSync(file, 'utf8'));
const code = process.argv[2] || secrets.code;
if (!secrets.clientId || !secrets.clientSecret || !code) throw new Error('strava-secrets.json needs clientId, clientSecret and code');

const res = await fetch('https://www.strava.com/oauth/token', {
  method: 'POST',
  body: new URLSearchParams({ client_id: secrets.clientId, client_secret: secrets.clientSecret, code, grant_type: 'authorization_code' }),
});
const body = await res.json();
if (!res.ok) { console.error('Token exchange failed (' + res.status + '):', JSON.stringify(body.errors || body.message)); process.exit(1); }

Object.assign(secrets, { code: '', accessToken: body.access_token, refreshToken: body.refresh_token, expiresAt: body.expires_at, athleteId: body.athlete && body.athlete.id });
writeFileSync(file, JSON.stringify(secrets, null, 2) + '\n');
console.log('Saved tokens. Access token expires ' + new Date(body.expires_at * 1000).toISOString() + '; athlete id ' + secrets.athleteId);
