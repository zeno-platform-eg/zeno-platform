# ZENO

ZENO is a multi-tenant platform that rents ready business systems to companies.
There are four systems in one codebase:

| System | What it is | Who uses it |
| --- | --- | --- |
| ZENO Store | An online shop on the merchant's own branding | Shoppers, and the merchant managing it |
| ZENO Seller | Sales, point of sale, inventory, invoices, reports | A shop or company |
| ZENO Ship | Shipments, couriers, cash on delivery, settlements | A shipping operation |
| ZENO Control | The platform administration system | Only the Founder |

Each system works alone or connected to the others. A tenant only ever sees the
systems they bought; anything they did not buy does not exist for them, and that
is enforced on the server, not just hidden in the interface.

Arabic first, right to left, with English on every page at `?lang=en`.
Founded by Programmer Mohamed Fathy.

---

## What you need installed

- **Node.js 22.5 or newer.** The database driver ships inside Node itself, so
  there is no native module to compile and no database server to install.
- Nothing else. The only runtime dependency is Express, installed by `npm`.

Check your version:

```bash
node -v          # must be v22.5.0 or higher
```

---

## Run it locally, from nothing

```bash
# 1. install the one dependency
npm install

# 2. create your environment file and fill in the three required values
cp .env.example .env
#    SESSION_SECRET   any long random string
#    PUBLIC_BASE_URL  http://localhost:3000
#    FOUNDER_EMAIL / FOUNDER_PASSWORD   the first admin account

# 3. create the database and every table
npm run migrate

# 4. create the first Founder (Super Admin)
npm run setup:founder

# 5. start
npm start
```

Open <http://localhost:3000> for the public site and
<http://localhost:3000/control/login> to sign in as the Founder.

### Optional: demo data

Two scripts fill an empty install with a realistic demo, using the same service
functions the application calls, so the data obeys the same rules as real
traffic.

```bash
npm run seed:demo     # three tenants, three plans, one request left pending
npm run seed:store    # the shop for متجر النور: 8 products, 3 orders
```

The demo merchant signs in at `/app/login` with `ahmed@nour.dev` and
`NourStore2026`, and their shop is at `/s/nour-store`.
`seed:demo` also resets the Founder password to `DEMO_FOUNDER_PASSWORD`, so set
that variable first and change the password afterwards.

---

## Where the data lives

PostgreSQL, at `DATABASE_URL`. (This section used to describe a single SQLite
file and said PostgreSQL was not implemented; the code has been PostgreSQL-only
since the data layer moved, and `src/db/pg.js` holds the only connection. The
SQLite text was stale and is corrected here rather than left to mislead.)

The platform database is one PostgreSQL database, so:

- back it up with `pg_dump` on a schedule, and test a restore once;
- a tenant who links his own Supabase project moves his trading data there, and
  the router in `src/db/router.js` sends his statements to it from then on;
- moving to another machine means restoring the dump.

---

## Before you put it on the internet

1. **Set the four production values** in `.env`: `SESSION_SECRET` (long and
   random), `PUBLIC_BASE_URL` (your real https address), `NODE_ENV=production`,
   `COOKIE_SECURE=true`. With `COOKIE_SECURE=true` the site must be served over
   HTTPS or nobody can sign in.
2. **Change the Founder password** if you seeded the demo. The demo script
   overwrites it.
3. **Serve it behind HTTPS.** Use nginx, Caddy, or the TLS your host provides.
   Set `TRUST_PROXY=true` when a reverse proxy sits in front.
4. **Keep `.env` out of the repository and out of any archive you send.** It is
   the only file with credentials.
5. **Back up the database file** on a schedule and test a restore once.
6. **Turn on mail** (`SMTP_URL`) if you want activation links and notifications
   to reach people by email. Without it they are stored in the database only,
   and a new merchant cannot receive their setup link.
7. **Do not turn on `STORE_DOMAIN_SERVING`** until DNS and certificates for
   merchant domains are actually configured.

---

## Everyday commands

| Command | What it does |
| --- | --- |
| `npm start` | Run the server |
| `npm run dev` | Run with automatic restart on file changes |
| `npm run migrate` | Create or upgrade the database tables (safe to re-run) |
| `npm run setup:founder` | Create the first admin; `--force` resets its password |
| `npm run seed:demo` | Build the demo tenants on an empty install |
| `npm run seed:store` | Build the demo shop for متجر النور |
| `npm run jobs:reconcile` | Run the scheduled reconciliation job once |
| `npm test` | Run the test suite |

---

## Layout

```
src/
  server.js          entry point
  config.js          every environment value, read in one place
  db/                connection, migrations (SQL, numbered), seeds
  core/              security, validation, i18n
  services/          the business rules: tenants, stores, orders, shipping, billing
  routes/            page routes and the JSON API
  api/               the product API (/api/v1)
  views/             server-rendered Arabic-first pages
  public/            stylesheets, scripts, brand assets
scripts/             operational scripts (seed, founder setup, reconcile)
tests/               test suite and the responsive gate
docs/                specifications and design notes
```

Every screen reads and writes through `/api/v1`, so the same rules apply to the
browser and to any other client.

---

## Notes for whoever maintains this

- The page policy is `style-src 'self'` with no inline styles. Inline `style=`
  attributes and inline `<style>` blocks are silently dropped by the browser, so
  layout belongs in classes and behaviour in real script files.
- Nothing on a page may depend on JavaScript to become visible.
- Prices, plan limits and the brand identity are fixed decisions, not defaults.
