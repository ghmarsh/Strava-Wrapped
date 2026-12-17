// Copyright 2026 Grant.
// Turns the raw downloads in data/ into data/strava-data.js, the only data file the page loads (and the only
// one committed), including private and followers-only activities. Run start points are grouped into places,
// which are named once with OpenStreetMap's Nominatim and cached in data/places.json. Treadmill incline written
// in a description ("2 miles at 10%, 1 mile at 5% incline") is turned into elevation gain.
// Usage: node scripts/build-data.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dataDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const readJson = (f, dflt) => existsSync(join(dataDir, f)) ? JSON.parse(readFileSync(join(dataDir, f), 'utf8')) : dflt;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const { athlete } = readJson('athlete.json', { athlete: {} });
const raw = readJson('activities.json', []);
const details = readJson('details.json', {});
const places = readJson('places.json', {});

const pub = raw;
const MI = 1609.344;
const r1 = n => n == null ? undefined : Math.round(n * 10) / 10;

// Treadmill climbing from a description. Returns [[miles, percent], ...]. Handles "4 miles at 5% incline",
// "1.5mi at 15% walk", "2 mi @ 10%", "3k at 8%", and a bare "10% incline" / "5% grade", which covers the whole
// activity. Only used when the watch recorded (almost) no elevation, so outdoor hill comments are ignored.
function inclineSegments(desc, distM, elM, trainer) {
  if (!desc || (elM || 0) > 5 || !(distM > 0)) return [];
  const text = desc.toLowerCase(), total = distM / MI, segs = [];
  const re = /(\d+(?:\.\d+)?|\.\d+)\s*(miles?|mi|kilometers?|km|k)\b[^\d%]{0,12}?(\d+(?:\.\d+)?)\s*(?:%|percent)/g;
  for (let m; (m = re.exec(text));) segs.push([+m[1] * (/^k/.test(m[2]) ? 0.621371 : 1), +m[3]]);
  if (!segs.length) {
    const m = /(\d+(?:\.\d+)?)\s*(?:%|percent)/.exec(text);
    if (m && (trainer || /incline|grade|treadmill|hill/.test(text))) segs.push([total, +m[1]]);
  }
  const ok = segs.filter(([mi, pct]) => mi > 0 && pct > 0 && pct <= 40);
  // Never count more distance than the activity had.
  const sumMi = ok.reduce((t, s) => t + s[0], 0), k = sumMi > total * 1.02 ? total / sumMi : 1;
  return ok.map(([mi, pct]) => [Math.round(mi * k * 100) / 100, pct]);
}
const BEST = ['400m', '1/2 mile', '1K', '1 mile', '2 mile', '5K', '10K', '15K', '10 mile', '20K', 'Half-Marathon', '30K', 'Marathon', '50K'];

// Places: ~25 km grid cells on the start point.
const cellOf = ll => ll && ll.length === 2 ? Math.round(ll[0] * 4) / 4 + ',' + Math.round(ll[1] * 4) / 4 : null;
const cells = {};
for (const a of pub) {
  const c = cellOf(a.start_latlng); if (!c) continue;
  const s = (cells[c] ||= { n: 0, lat: 0, lng: 0 });
  s.n++; s.lat += a.start_latlng[0]; s.lng += a.start_latlng[1];
}
for (const [c, s] of Object.entries(cells)) {
  if (places[c]) continue;
  const lat = (s.lat / s.n).toFixed(3), lng = (s.lng / s.n).toFixed(3);
  try {
    const res = await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=en&lat=' + lat + '&lon=' + lng,
      { headers: { 'User-Agent': 'strava-wrapped-build/1.0' } });
    const j = await res.json(), ad = j.address || {};
    const city = ad.city || ad.town || ad.village || ad.municipality || ad.county || ad.state || '';
    const region = ad.country_code === 'us' ? ad.state : ad.country;
    places[c] = { name: [city, region].filter((x, i, arr) => x && arr.indexOf(x) === i).join(', ') || 'Unknown', lat: +lat, lng: +lng };
  } catch (e) { console.log('Could not name place ' + c + ': ' + e.message); }
  await sleep(1100);   // Nominatim allows one request per second
}
writeFileSync(join(dataDir, 'places.json'), JSON.stringify(places, null, 1));

const activities = pub.map(a => {
  const d = details[a.id] || {};
  const o = {
    id: a.id_str || String(a.id), n: a.name, t: a.sport_type || a.type, d: a.start_date_local.slice(0, 16),
    dist: Math.round(a.distance), mt: a.moving_time, et: a.elapsed_time, el: r1(a.total_elevation_gain),
  };
  if (a.workout_type === 1 && /Run$/.test(o.t)) o.race = 1;
  if (a.trainer) o.tr = 1;
  if (a.manual) o.man = 1;
  if (a.has_heartrate && a.average_heartrate) { o.hr = r1(a.average_heartrate); o.hrx = a.max_heartrate; }
  if (a.max_speed) o.vx = r1(a.max_speed);
  if (a.average_cadence) o.cad = r1(a.average_cadence * (/Run$/.test(o.t) ? 2 : 1));
  if (a.elev_high != null) { o.eh = r1(a.elev_high); o.elo = r1(a.elev_low); }
  if (a.suffer_score) o.ss = a.suffer_score;
  if (a.kudos_count) o.k = a.kudos_count;
  if (a.pr_count) o.pr = a.pr_count;
  if (a.achievement_count) o.ach = a.achievement_count;
  if (a.athlete_count > 1) o.grp = a.athlete_count;
  if (a.device_name) o.dev = a.device_name;
  const c = cellOf(a.start_latlng); if (c && places[c]) o.pl = c;
  if (a.map && a.map.summary_polyline) o.poly = a.map.summary_polyline;
  const segs = inclineSegments(d.description, a.distance, a.total_elevation_gain, a.trainer);
  if (segs.length) { o.inc = r1(segs.reduce((t, [mi, pct]) => t + mi * MI * pct / 100, 0)); o.incs = segs; }
  if (existsSync(join(dataDir, '..', 'images', 'races', o.id + '.jpg'))) o.img = 'images/races/' + o.id + '.jpg';
  if (d.calories) o.cal = Math.round(d.calories);
  if (d.best && d.best.length) o.best = d.best.filter(b => BEST.includes(b.name)).map(b => [b.name, b.t, b.pr]);
  if (d.splits && d.splits.length && /Run$/.test(o.t)) o.sp = d.splits.map(s => [Math.round(s.d), s.t, r1(s.e), s.hr ? Math.round(s.hr) : 0]);
  return o;
});

// Short US state names keep labels readable on phones ("Natick, MA").
const STATES = { Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO', Connecticut: 'CT', Delaware: 'DE',
  'District of Columbia': 'DC', Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID', Illinois: 'IL', Indiana: 'IN', Iowa: 'IA', Kansas: 'KS',
  Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME', Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO',
  Montana: 'MT', Nebraska: 'NE', Nevada: 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY', 'North Carolina': 'NC',
  'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR', Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD',
  Tennessee: 'TN', Texas: 'TX', Utah: 'UT', Vermont: 'VT', Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY' };
const shortName = n => { const m = /^(.*), ([^,]+)$/.exec(n); if (!m || !STATES[m[2]]) return n; const city = m[1].replace(/^(Village|Town|City) of /, ''); return city === m[2] ? n : city + ', ' + STATES[m[2]]; };

const out = {
  athlete: { firstname: athlete.firstname || '', city: athlete.city || '' },
  updated: new Date().toISOString(),
  places: Object.fromEntries(Object.entries(places).filter(([c]) => cells[c]).map(([c, p]) => [c, shortName(p.name)])),
  activities,
  // Runs whose details (best efforts, splits) haven't been downloaded yet.
  pendingRuns: pub.filter(a => /Run$/.test(a.sport_type || a.type) && !details[a.id]).length,
};
writeFileSync(join(dataDir, 'strava-data.js'), '// Generated by scripts/build-data.mjs from the Strava API.\nwindow.STRAVA_DATA = ' +
  JSON.stringify(out).replace(/</g, '\\u003c') + ';\n');
const withDetails = activities.filter(a => details[a.id]).length;
console.log('Wrote data/strava-data.js: ' + activities.length + ' activities, ' + withDetails + ' with details, ' +
  activities.filter(a => a.inc).length + ' with treadmill incline, ' + activities.filter(a => a.img).length + ' race photos, ' + Object.keys(out.places).length + ' places');
