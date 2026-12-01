# NightLife

A nightlife app for Georgia: venues and events on a list and a map, a social feed, and Discover and chat for people 18+. Venues get their own accounts to post events and photos.

The app is built with Expo (React Native). The server is a Cloudflare Worker with a D1 database and R2 for photos.

## Folders

- `app/`: the screens. Every file is a screen (expo-router); logged-in screens are under `app/protected/`.
- `components/`: shared UI pieces.
- `lib/`: everything that isn't UI (API calls, translations, themes, formatting).
- `lib/locales/`: texts in English, Georgian and Russian, including the Terms and Privacy Policy.
- `api/`: the server. `src/` is the code, `migrations/` the database schema, `tests/` the tests.
- `docs/features.html`: what's done, what's left, and the release checklist.

## Running the app

```
npm install
npx expo start
```

Open it in the development build, not Expo Go: the map and crash reporting need native code that Expo Go doesn't have. To make a new development build:

```
eas build --profile development --platform android
eas build:run --platform android --latest
```

A new build is only needed when a native package is added or changed. For code changes, reloading is enough.

While developing, the app talks to the staging server. Store builds talk to the live one. This is set in `lib/api.js`.

## The server

From the `api` folder:

```
npm install
npm test        # all tests, on a fresh local database
```

There are two copies of the server, each with its own database and photos:

| | Address | Deploy |
|---|---|---|
| Staging | night-life-api-staging.cerberus-apps.workers.dev | `npx wrangler deploy --env staging` |
| Live | night-life-api.cerberus-apps.workers.dev | `npx wrangler deploy` |

Every server change goes to staging first, gets tested in the app, then goes live. Without `--env staging`, wrangler commands act on the live server.

Database changes go in a new file in `api/migrations/` (`0002_….sql` and so on) and are run by hand, staging first:

```
npx wrangler d1 execute night_life_app_staging --remote --env staging --file migrations/0002_….sql
npx wrangler d1 execute night_life_app --remote --file migrations/0002_….sql
```

Run the database change before deploying code that uses it. Don't use `wrangler d1 migrations apply` on the live database: its migration history doesn't match the files.

Secrets are set with `npx wrangler secret put <NAME>` (add `--env staging` for staging) and are never written in the code: `JWT_SECRET` and `TURNSTILE_SECRET`. For local runs they go in `api/.dev.vars`, which isn't in git.

Live logs: `npx wrangler tail` (or `--env staging`).

## Crash reports

App crashes go to Sentry (sentry.io, organization `nightlife-7q`). A screen that crashes shows an error screen with a "Try again" button instead of going blank. Preview and store builds upload source maps using the `SENTRY_AUTH_TOKEN` secret saved in EAS.

## Releasing

The release checklist is at the bottom of `docs/features.html`.
