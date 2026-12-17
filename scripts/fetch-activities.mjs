// Copyright 2026 Grant.
// Downloads Strava data (scripts/build-data.mjs publishes a trimmed copy):
//   data/athlete.json     - profile and shoes                                         (git-ignored)
//   data/activities.json  - every activity (summary)                                  (git-ignored)
//   data/details.json     - per-activity details (best efforts, splits, calories,     (git-ignored)
//                           description), cached: new activities are fetched, plus a recheck of the 5 days before them.
//   images/races/<id>.jpg - the highlight photo of each race, downloaded once         (committed)
// Usage: node scripts/fetch-activities.mjs [--no-details]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { api, root } from './strava-api.mjs';

const dataDir = join(root, 'data'), photoDir = join(root, 'images', 'races');
const readJson = (f, dflt) => existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : dflt;
mkdirSync(dataDir, { recursive: true });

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

const isRun = a => /Run$/.test(a.sport_type || a.type);

// Race highlight photos (the photo marked as the activity's highlight on Strava).
mkdirSync(photoDir, { recursive: true });
for (const a of activities.filter(a => a.workout_type === 1 && isRun(a) && a.total_photo_count > 0)) {
  const file = join(photoDir, (a.id_str || a.id) + '.jpg');
  if (existsSync(file)) continue;
  try {
    const photos = await api('/activities/' + a.id + '/photos?size=1000&photo_sources=true');
    const p = photos.find(x => x.default_photo) || photos[0];
    const url = p && p.urls && Object.values(p.urls)[0];
    if (!url) continue;
    const res = await fetch(url);
    if (!res.ok) throw new Error('download failed (' + res.status + ')');
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    console.log('Saved race photo: ' + a.name);
  } catch (e) { console.log('Race photo for ' + a.name + ': ' + e.message); }
}

if (!process.argv.includes('--no-details')) {
  const detailsFile = join(dataDir, 'details.json');
  const details = readJson(detailsFile, {});
  // New activities, plus a refresh of anything from the 5 days before them, in case a description (treadmill
  // incline) or other detail was edited after the last update. Kudos and names come from the activity list
  // above, which is downloaded in full every time, so those are always current.
  const time = a => Date.parse(a.start_date);
  const cached = activities.filter(a => details[a.id] && !details[a.id].missing);
  const newest = Math.max(0, ...cached.map(time));
  const fresh = activities.filter(a => !details[a.id] && time(a) > newest);
  const from = (fresh.length ? Math.min(...fresh.map(time)) : Date.now()) - 5 * 864e5;
  const recheck = cached.filter(a => time(a) >= from);
  const todo = activities.filter(a => !details[a.id]).sort((a, b) => isRun(b) - isRun(a)).concat(recheck);
  console.log(todo.length + ' activities need details (' + todo.filter(isRun).length + ' runs, ' + recheck.length + ' rechecked from the last 5 days)');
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
