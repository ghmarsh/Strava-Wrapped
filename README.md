# Strava Wrapped

A year-in-review page for my Strava activities: running first, then races, best efforts, a route map, lifting, snow days and everything else. Pick a year or "All time" at the top.

https://ghmarsh.github.io/Strava-Wrapped/

The page is a single static `index.html` that reads `data/strava-data.js`. On every push to `main`, `.github/workflows/deploy.yml` publishes it, the data and the race photos to GitHub Pages. There is no build step and no secrets on GitHub: Strava is only contacted from your computer.

## Updating

```sh
node scripts/update.mjs          # download new activities and rebuild data/strava-data.js
node scripts/update.mjs --push   # same, then commit and push so the site updates
```

Pushing doesn't download anything; the update script does. Run it after uploading new activities, preview `index.html` locally, then push.

`update.mjs` runs two scripts, which you can also run separately:

- `scripts/fetch-activities.mjs` downloads every activity, the highlight photo of each race (to `images/races/`), and details (best efforts, mile splits, calories, description) for activities it hasn't seen before, rechecking the 5 days before them in case you edited a description. Kudos are always current, since the activity list is downloaded in full each time. Strava limits reads to 100 requests per 15 minutes and 1,000 per day, so the first full download takes a couple of days of runs. After that, an update needs only a few requests. Add `--no-details` to skip details.
- `scripts/build-data.mjs` writes `data/strava-data.js`. It names places with OpenStreetMap's Nominatim and caches the names in `data/places.json`. Treadmill incline written in a description, such as "2 miles at 10%, 1 mile at 5% incline", counts toward elevation gain.
- `scripts/strava-api.mjs` is shared API code: it refreshes the access token and waits out the rate limit.

## Privacy

- **All** activities are published, including private and followers-only ones, with their routes.
- `strava-secrets.json` (API keys and tokens) and the raw downloads in `data/` are git-ignored. Only `data/strava-data.js` and the race photos in `images/races/` are committed.
- Route maps use Strava's summary polylines, so if an activity has a privacy zone on Strava, the route has it here too.

## First-time setup

1. Create an API application at <https://www.strava.com/settings/api> with the callback domain `localhost`.
2. Put `clientId` and `clientSecret` in `strava-secrets.json`.
3. Open `https://www.strava.com/oauth/authorize?client_id=YOUR_ID&response_type=code&redirect_uri=http://localhost/exchange_token&approval_prompt=force&scope=read,activity:read_all` and approve. Copy the `code` from the address you're sent to (the page itself won't load).
4. Run `node scripts/exchange-code.mjs CODE`. After that, tokens refresh automatically.

Maps: Leaflet, tiles © Esri, © OpenStreetMap contributors. Powered by Strava.
