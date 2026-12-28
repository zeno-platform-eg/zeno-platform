# Deployment and operations

## Requirements

- Node.js 22.5+ (uses `node:sqlite`), 512 MB RAM, 1 vCPU for the pilot.
- A TLS-terminating reverse proxy (nginx, Caddy, or a platform load balancer).
- PostgreSQL for production data (see `docs/database.md`); SQLite is acceptable
  for a single-instance pilot with a nightly backup.

## Install

```bash
git clone <repo> /srv/zeno && cd /srv/zeno
npm ci --omit=dev
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"   # SESSION_SECRET
# edit .env: NODE_ENV=production, PUBLIC_BASE_URL=https://app.example.com,
#            SESSION_SECRET=..., COOKIE_SECURE=true, TRUST_PROXY=true, DATABASE_PATH
npm run migrate
FOUNDER_EMAIL=owner@example.com npm run setup:founder   # prints the password once
npm start
```

## Reverse proxy (nginx)

```nginx
server {
  listen 443 ssl http2;
  server_name app.example.com;
  # ssl_certificate ... ; ssl_certificate_key ... ;
  client_max_body_size 20m;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

## Service management

```ini
# /etc/systemd/system/zeno.service
[Unit]
Description=ZENO platform
After=network.target

[Service]
Type=simple
WorkingDirectory=/srv/zeno
EnvironmentFile=/srv/zeno/.env
ExecStart=/usr/bin/node src/server.js
Restart=always
User=zeno
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/srv/zeno/data

[Install]
WantedBy=multi-user.target
```

The server reconciles trial and subscription expiry on boot and every 60 seconds;
`npm run jobs:reconcile` runs the same job from cron if you prefer an external
scheduler.

## Founder setup and recovery

- `npm run setup:founder` creates the Super Admin. It refuses to overwrite an
  existing founder without `--force`, and never hardcodes a password: it uses
  `FOUNDER_PASSWORD` or generates a 22-character one and prints it once.
- Lost Founder password: `npm run setup:founder --force` with `FOUNDER_EMAIL` and
  `FOUNDER_PASSWORD` set, then change it from **Founder profile** inside Control.
- Tenant users get a single-use 72-hour setup link. The Founder can issue a fresh
  one from the tenant page ("رابط تفعيل جديد"), which invalidates the old links.

## Backup

```bash
# SQLite
sqlite3 /srv/zeno/data/zeno.db ".backup '/var/backups/zeno-$(date +%F).db'"
# PostgreSQL
pg_dump --format=custom "$DATABASE_URL" > /var/backups/zeno-$(date +%F).dump
```

Retention: keep 7 daily, 4 weekly, 3 monthly. Store off the application host.

## Restore verification (do this before trusting a backup)

1. Restore into a scratch database (`zeno_restore`).
2. `DATABASE_PATH=/tmp/zeno_restore.db npm run migrate` — must report "up to date".
3. Start the app against it on a spare port and open `/health` and `/control`.
4. Confirm counts (tenants, registrations, subscriptions) match the source.

A backup is not valid until this test has been run.

## Monitoring

- `/health` returns `{status, database, migrations}`; alert if it is not 200.
- Control dashboard shows system health, error-free counts and the audit trail.
- Application errors are logged to stdout with the endpoint and stack; ship them to
  the platform log collector.
- Watch failed sign-ins (`auth.login_failed`) and denied access (`access.denied`)
  in the audit log for abuse.

## Environment limitations in this sandbox

- No PostgreSQL server, no SMTP provider, no scheduled cron: email rows stay
  `queued`, and backups are documented rather than scheduled.
- HTTPS is expected from the proxy; set `COOKIE_SECURE=true` in production.
