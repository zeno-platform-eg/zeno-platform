# ZENO — how to run this copy

This is the source of the ZENO platform: one Node process, one SQLite file.
Nothing here needs a build step.

## What you need

- Node.js 22 or newer (`node --version`).
- About 200 MB of disk for `npm install`.

## Run it

```bash
npm install
cp .env.example .env      # then fill the values below
npm start                 # or: PORT=3200 node src/server.js
```

Open `http://localhost:3200`.

The database file is created on first start at `data/zeno.db` (path from
`DATABASE_PATH`). The schema and the demo data are applied automatically; the
demo store is at `/s/nour-store`.

## Environment variables

Copy `.env.example` to `.env` and fill it. The ones that matter:

| Variable | What it is | Required |
| --- | --- | --- |
| `SESSION_SECRET` | Signs the session cookie. Any long random string. | In production |
| `PUBLIC_BASE_URL` | The address people reach the platform on, no trailing slash. | Yes |
| `PORT` | Port to listen on. Default 3000. | No |
| `DATABASE_PATH` | Where the SQLite file lives. Default `data/zeno.db`. | No |
| `COOKIE_SECURE` | `true` when served over HTTPS. | No |
| `TRUST_PROXY` | `true` behind a proxy or tunnel. | No |
| `ZENO_GEMINI_KEY_FILE` | Path to a file holding a Gemini API key. Without it the AI buttons say no key is stored. | For the AI buttons |
| `ZENO_GEMINI_MODEL` | Model id. Defaults to the best text model the key offers. | No |

Generate a session secret:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

## Demo accounts (seeded data, not real)

| Who | Email | Password |
| --- | --- | --- |
| Platform owner (`/control`) | `zeno2008mm@gmail.com` | set by `npm run setup:founder` (from `FOUNDER_PASSWORD`) |
| Merchant (`/app`) | `ahmed@nour.dev` | set by `npm run seed:demo` (from `DEMO_MERCHANT_PASSWORD`) |

Change both before this is reachable by anyone else.

## What is NOT in this archive

- `node_modules/` — run `npm install`.
- `data/` — the local database file. It is created on first start.
- `.env` — every secret and every local setting lives there, never here.

## Publishing it

The app is a normal Node server with a writable disk: it runs as-is on a VPS or
on a container host that gives it a persistent disk. It is **not** ready for a
serverless host (Vercel and the like) because the database is a local file, the
sessions are in memory and the uploads are written to disk. Moving it there is a
port to Postgres + object storage + a shared session store, not a settings change.
