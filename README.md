# Newsful API

The API behind [Newsful](https://github.com/lyunya/Newsful-app). Newsful itself works without an account — this service exists for the optional part: accounts and syncing saved articles across devices.

## Stack

* Node.js 20+ (ES modules), Express 5
* Postgres via Knex, plain-SQL migrations run by Postgrator
* JWT authentication (tokens expire; `7d` by default)
* Tests with the built-in `node:test` runner + Supertest

## Getting started

```bash
npm install
cp .env.example .env    # fill in values
npm run migrate         # apply SQL migrations
psql "$DATABASE_URL" -f seeds/seed.tables.sql   # optional demo data
npm run dev             # start with auto-reload on http://localhost:8000
```

Run the tests (needs `TEST_DATABASE_URL` pointing at a migrated test database):

```bash
npm run migrate:test
npm test
```

## Deploying (Netlify + Neon)

The repo runs as a single Netlify function (`netlify/functions/api.js` + `netlify.toml`); pending migrations apply themselves on cold start.

1. Create a Netlify project for this repository (no build settings needed — they're in `netlify.toml`).
2. In **Project configuration → Environment variables**, add `DATABASE_URL` (the pooled connection string from [Neon](https://console.neon.tech)) and `JWT_SECRET` (e.g. `openssl rand -hex 32`).
3. Deploy, or redeploy if the project was already live — functions only pick up new variables on the next deploy.

News and story responses are cached on Netlify's CDN (`src/middleware/cdn-cache.js`), so most visits don't use a function call.

It also still runs as a traditional server (`npm start`) on any Node host — migrations run before boot there too.

## Configuration

| Variable | Purpose | Default |
| --- | --- | --- |
| `NODE_ENV` | `production` turns on TLS to Postgres and requires the secrets below | `production` on Netlify, else `development` |
| `PORT` | Listen port | `8000` |
| `DATABASE_URL` | Postgres connection string | local `newsful` db |
| `TEST_DATABASE_URL` | Postgres connection string for tests | local `newsful-test` db |
| `JWT_SECRET` | Token signing secret — **required in production** | dev-only fallback |
| `JWT_EXPIRY` | Token lifetime | `7d` |
| `GOOGLE_CLIENT_ID` | OAuth client ID for Google sign-in; must match the site's | Newsful's own client (empty turns it off) |
| `DATABASE_SSL` | `true`/`false`, TLS to Postgres | `true` in production |

## API

All error responses look like `{ "error": "message" }`.

### `GET /api/news` — no auth required

Aggregated news for the app's three lanes, sourced from free Google News RSS feeds per outlet (no API key involved). Optional `?q=search+terms` for topic search.

Responds `200` with:

```json
{ "liberal": [ { "title": "…", "url": "…", "source": "MS NOW", "published": "…", "lane": "liberal", "image": null } ], "conservative": [], "neutral": [] }
```

Results are cached in memory (10 min for top stories, 5 min for searches) and stale results are served if the upstream feeds are unreachable; a cold failure responds `502`.

### `GET /api/stories` — no auth required

Stories that several outlets are covering, with each lane's headlines grouped together. Headlines from a wider pool of feeds (see `src/stories/story-sources.js`) are matched by weighted word overlap — no model or API key (see `src/stories/story-matcher.js`). Only stories covered by at least two lanes and two outlets are returned, best-covered first.

Responds `200` with:

```json
{
  "stories": [
    {
      "id": "…",
      "title": "…",
      "lanes": { "liberal": [ { "title": "…", "url": "…", "source": "…", "published": "…", "lane": "liberal", "image": null } ], "conservative": [], "neutral": [] },
      "missingLanes": ["conservative"],
      "outletCount": 5,
      "latest": "…"
    }
  ],
  "outlets": 14,
  "headlines": 568
}
```

Headlines whose feed carries no picture get the preview image from the article page, except Google News links, which have none (`image` is `null`).

Cached like `/api/news`; a cold failure responds `502`.

### `POST /api/users` — register

Body: `{ "email": string, "password": string }`
Password rules: 8–72 chars, with upper case, lower case, number, and special character.

Responds `201` with the new user **already logged in**:

```json
{ "authToken": "…", "user": { "id": 1, "email": "you@example.com" } }
```

Errors: `400` invalid email/password, `409` email already taken.

### `POST /api/auth/login`

Body: `{ "email": string, "password": string }`

Responds `200` with `{ "authToken": "…", "user": { "id": 1, "email": "…" } }`.
Errors: `400` missing fields, `401` wrong credentials.

### `POST /api/auth/google` — log in or register with Google

Body: `{ "credential": string, "password": string? }`, where `credential` is the ID token from Google's sign-in button.

Responds like login: `200`, or `201` when it created the account.
Errors: `400` missing or malformed fields, `401` invalid token or wrong password, `503` when `GOOGLE_CLIENT_ID` is empty or Google can't be reached.

Newsful doesn't verify email addresses at sign-up, so an address that already has a password account isn't linked silently. The response is `409` with `"code": "password_required"`; repeat the request with that account's password once, and Google opens the account from then on.

Login and registration are rate limited (30 attempts / 15 min per IP).

### Saved articles — all require `Authorization: Bearer <token>`

* `GET /api/saved-articles` — the authenticated user's saved articles, newest first
* `POST /api/saved-articles` — body `{ "title": string, "url": string, "image": string? }`; the owner is taken from the token. Saving the same URL twice is idempotent. Responds `201` with the article.
* `DELETE /api/saved-articles/:id` — responds `204`; `404` if the article doesn't exist **or belongs to someone else**

## Notable changes in the 2026 rewrite

* **Removed `GET /api/users`** — it returned every user's email and bcrypt hash to anyone
* **Saved articles are scoped server-side** — the old API returned all users' bookmarks unauthenticated and trusted `user_id` from the request body; now everything derives from the JWT
* **Deletes check ownership** — previously any (even unauthenticated) request could delete any bookmark by id
* **JWTs expire** and `JWT_SECRET` must be set in production
* **Schema hardening (migration 002)** — unique emails (case-insensitive), one bookmark per URL per user, `created_at` timestamps, index on `user_id`
