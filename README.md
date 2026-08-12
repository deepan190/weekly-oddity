# The Weekly Oddity

A weekly challenge platform with pluggable challenge types, server-verified attempts, Google identity, winner collection, social sharing, anonymous product analytics, and a private control room.

## Run locally

```powershell
npm install
npm start
```

Open <http://localhost:3000>. Challenge management and reports are at <http://localhost:3000/admin.html>.

## Configuration

Copy the values from `.env.example` into your hosting provider's environment-variable settings. Node does not load `.env` automatically in this dependency-light project.

### Google sign-in

1. In Google Cloud Console, configure an OAuth consent screen.
2. Create an OAuth 2.0 Client ID with application type **Web application**.
3. Add `http://localhost:3000` and your production origin to **Authorized JavaScript origins**.
4. Set `GOOGLE_CLIENT_ID` to the resulting client ID.
5. Set `REQUIRE_GOOGLE_AUTH=true` when every production player must sign in. Leave it `false` to retain guest play.

The browser receives Google's ID token and sends it to this server. The server verifies its signature, audience, issuer, and expiry with Google's official Node authentication library before creating a short-lived local auth session.

### Challenge management

Sign in to `/admin.html` with `ADMIN_KEY`. The control room lets you:

- create and edit challenges;
- choose the live and next challenge;
- publish a custom homepage teaser message for the next challenge;
- add or remove public winners;
- review usage and performance reports.

Supported challenge types are **Find a symbol** and **Solve a visual phrase**. Visual clues can be text/rebus layouts or an HTTPS image URL. Challenge definitions persist in `data/challenges.json`. Only publish winner names after obtaining permission.

### Analytics and reports

The app records anonymous events in `data/metrics.ndjson`: visits, puzzle starts, wins/losses, shares, browser load time, and engaged time. It does not include IP addresses, Google profile data, winner emails, or phone numbers.

The local default `ADMIN_KEY` is `puzzle`. Use it on `/admin.html`. Replace it with a long random value in production. The report shows totals, conversion rates, load time, engagement, and 30 active days of activity.

## Persistent storage

Winner entries are stored in `data/winners.csv`; metrics are stored in `data/metrics.ndjson`; challenge definitions are stored in `data/challenges.json`. On Render or Railway, mount persistent storage and set all paths into that mount, for example:

```text
WINNERS_FILE=/var/data/winners.csv
METRICS_FILE=/var/data/metrics.ndjson
CHALLENGES_FILE=/var/data/challenges.json
```

For a high-traffic launch, move challenges, sessions, winners, and metrics to PostgreSQL. Local files and in-memory sessions intentionally keep the first launch simple but limit the app to one server instance.

## Deploy to Render

The included `render.yaml` creates a Starter Node web service in Singapore with a 1 GB persistent disk, health check, and production storage paths.

1. Push this repository to GitHub.
2. In Render, choose **New → Blueprint** and connect the repository.
3. Enter `GOOGLE_CLIENT_ID` and `ADMIN_KEY` when prompted.
4. Apply the Blueprint and wait for `/api/health` to report healthy.
5. Add the resulting `https://...onrender.com` origin to the Google OAuth client's Authorized JavaScript origins, then redeploy if needed.

## Test

```powershell
npm test
```
