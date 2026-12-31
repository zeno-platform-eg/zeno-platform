'use strict';
/**
 * ZENO server bootstrap.
 * - Applies migrations on boot.
 * - Hardening headers on every response.
 * - Four route surfaces: /api/v1, /control, /app, public.
 * - Reconciles trial/subscription expiry on boot and every 60 seconds.
 */
const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const config = require('./config');
const db = require('./db');
const { migrate } = require('./db/migrate');
const security = require('./core/security');
const httpCore = require('./core/http');
const errorView = require('./views/error');
const subscriptions = require('./services/subscriptions');
const internalApi = require('./core/internalApi');

function createApp({ migrateOnBoot = config.migrateOnBoot, surface = config.surface } = {}) {
  if (migrateOnBoot) migrate({ silent: true });
  // Which platform this process is. 'all' is the one address the platform has
  // always had. 'merchant' and 'company' are the two platforms after the split:
  // one image, one database, two addresses, and each one mounts only its own
  // pages. The merchant mount list is the one that answers today, unchanged.
  const serves = {
    merchant: surface === 'all' || surface === 'merchant',
    company: surface === 'all' || surface === 'company'
  };

  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  app.use(security.securityHeaders);
  // Tenant brand tokens. A same-origin stylesheet, because the CSP refuses
  // inline <style> blocks.
  app.use(require('./routes/theme'));
  // Uploaded pictures live on the persistent volume, so a deploy does not take
  // a customer's logo with it. The application directory stays as a fallback for
  // anything written before the volume was used.
  app.use(
    '/assets/uploads',
    express.static(require('./core/paths').uploadsRoot(), {
      index: false,
      maxAge: config.isProd ? '7d' : 0
    })
  );
  // A URL that carries the file's own hash can be cached for a year: its bytes
  // cannot change without the URL changing. Anything unversioned, or carrying a
  // hash the file no longer has, is revalidated on every request so a stale
  // reference heals instead of sticking.
  const assets = require('./core/assets');
  app.use('/assets', (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const file = decodeURIComponent(req.path).replace(/^\/+/, '');
    res.setHeader(
      'cache-control',
      assets.current(file, req.query.v) ? 'public, max-age=31536000, immutable' : 'no-cache'
    );
    // The pre-compressed copy is served here rather than by a later middleware,
    // because express.static below answers first with the plain file.
    if (!/\.(css|js|svg|json)$/.test(file)) return next();
    if (!String(req.headers['accept-encoding'] || '').includes('gzip')) return next();
    const plain = path.join(__dirname, 'public', file);
    const gz = `${plain}.gz`;
    if (!fs.existsSync(gz)) return next();
    try {
      if (fs.statSync(plain).mtimeMs > fs.statSync(gz).mtimeMs) return next();
    } catch (err) {
      return next();
    }
    res.setHeader('content-encoding', 'gzip');
    res.setHeader('vary', 'Accept-Encoding');
    res.setHeader('content-type', file.endsWith('.css') ? 'text/css; charset=utf-8' : file.endsWith('.js') ? 'application/javascript; charset=utf-8' : file.endsWith('.svg') ? 'image/svg+xml' : 'application/json');
    return res.sendFile(gz);
  });
  app.use(
    '/assets',
    express.static(path.join(__dirname, 'public'), {
      index: false,
      maxAge: config.isProd ? '1h' : 0,
      setHeaders: (res) => {
        // The version decides, not the file extension: keep what the middleware above set.
        const decided = res.getHeader('cache-control');
        if (decided) res.setHeader('cache-control', decided);
      }
    })
  );
  app.use(
    '/fonts',
    express.static(path.join(__dirname, 'public', 'fonts'), {
      index: false,
      maxAge: '30d'
    })
  );
  app.use(
    '/brand',
    express.static(path.join(__dirname, 'public', 'brand'), {
      index: false,
      maxAge: '7d'
    })
  );

  app.use(express.urlencoded({ extended: false, limit: `${config.limits.bodyLimitKb}kb` }));
  app.use(express.json({ limit: `${config.limits.bodyLimitKb}kb` }));
  app.use(httpCore.localeMiddleware);

  // The page carries the asset URLs, so the page is never cached; the assets it
  // names are cached forever. Stamping happens on the way out, which covers every
  // template in the app without editing each one.
  app.use((req, res, next) => {
    const send = res.send.bind(res);
    res.send = function stamped(body) {
      try {
        if (typeof body === 'string' && String(res.getHeader('content-type') || '').includes('text/html')) {
          res.setHeader('cache-control', 'no-store');
          body = assets.stampHtml(body);
        }
      } catch (err) {
        // a page that cannot be stamped is still a page
      }
      return send(body);
    };
    next();
  });

  // Serve the pre-compressed copy when the browser accepts gzip. A 72 KB
  // stylesheet is what a slow tunnel truncates first; the gzipped one is 12 KB
  // and arrives whole.
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (!/\.(css|js|svg|json)$/.test(req.path)) return next();
    if (!String(req.headers['accept-encoding'] || '').includes('gzip')) return next();
    const clean = decodeURIComponent(req.path.split('?')[0]).replace(/\.\./g, '');
    const file = path.join(__dirname, 'public', clean);
    const gz = `${file}.gz`;
    if (!fs.existsSync(gz)) return next();
    // A stylesheet edited after its compressed copy was made would be served
    // stale forever, and a stale stylesheet looks like a change that never
    // shipped. The plain file wins whenever it is newer.
    try {
      if (fs.statSync(file).mtimeMs > fs.statSync(gz).mtimeMs) return next();
    } catch (_) {
      return next();
    }
    res.setHeader('content-encoding', 'gzip');
    res.setHeader('vary', 'Accept-Encoding');
    res.setHeader('content-type', file.endsWith('.css') ? 'text/css; charset=utf-8' : file.endsWith('.js') ? 'application/javascript; charset=utf-8' : file.endsWith('.svg') ? 'image/svg+xml' : 'application/json');
    if (!res.getHeader('cache-control')) res.setHeader('cache-control', 'public, max-age=300');
    return res.sendFile(gz);
  });
  // The design system's own surface: its token sheet and the component page.
  app.use('/', require('./routes/design'));
  // The API is the data path for both platforms: a company page reads it over
  // loopback exactly like a merchant page does.
  app.use('/api/v1', require('./routes/api'));

  if (serves.merchant) {
    app.use('/webhooks', require('./routes/webhooks'));
    app.use('/control', require('./routes/control'));
    app.use('/ship', require('./routes/ship'));
    // The courier portal: a courier's own sign-in, his own parcels.
    app.use('/courier', require('./routes/courier'));
    // One-shot tenant repair, switched off unless ZENO_REPAIR_TOKEN is set. It is
    // here because a broken tenant project leaves no shell to run the script from.
    app.use('/', require('./routes/internalRepair'));
    // The old shipping URLs keep working: they point at the Ship system now.
    app.use('/app/shipping', (req, res) => res.redirect(301, `/ship${req.url === '/' ? '' : req.url}`));
    // «اربط قاعدة السيستم»: the customer's own database page, and the OAuth
    // callback Supabase sends him back to. Mounted before the workspace router so
    // /app/connect is not read as a workspace section.
    app.use('/app', require('./routes/app'));
    // The tenant's own address: /<slug>/app and /<slug>/ship are the same screens,
    // mounted once more under the tenant's path and bound to that tenant.
    {
      const tenantPath = require('./routes/tenantPath');
      tenantPath.mount('app', require('./routes/app'));
      tenantPath.mount('ship', require('./routes/ship'));
      app.use('/', tenantPath.router);
    }
    app.use('/s', require('./routes/storefront'));
  }

  if (serves.company) {
    // The company site: categories, products, solutions, sectors, the discovery
    // record, and the one request door. On the merchant platform it is mounted
    // before the public router because those are its own paths; on the company
    // platform it is the whole site.
    app.use('/', require('./routes/company'));
    if (!serves.merchant) {
      // The two paths the platforms both have and must not share: the company
      // site's own about page, and its health answer.
      app.use('/', require('./routes/companyAbout'));
      app.use('/', require('./routes/health'));
    }
  }

  if (serves.merchant) {
    app.use('/', require('./routes/public'));
    // Review-only page: the new enterprise hero, rendered on its own URL.
    app.use('/', require('./routes/preview'));
  }

  // Which build is answering. Railway puts the deployed commit in the
  // environment, so the domain can be asked what code it runs.
  app.get('/version', (req, res) => {
    res.type('json').send(JSON.stringify({
      commit: process.env.RAILWAY_GIT_COMMIT_SHA || null,
      branch: process.env.RAILWAY_GIT_BRANCH || null,
      startedAt: new Date(Date.now() - Math.round(process.uptime() * 1000)).toISOString()
    }));
  });

  // A merchant's address with no surface on it is their shop: /<slug> opens the
  // storefront instead of a 404, so the link a tenant is handed always works.
  // Only on the merchant platform: the company site's own paths are its own.
  if (serves.merchant) app.get('/:slug', (req, res, next) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    if (!slug || slug.includes('.')) return next();
    const tenant = require('./services/tenants').getBySlug(slug);
    if (!tenant) return next();
    return res.redirect(301, `/s/${encodeURIComponent(tenant.slug)}`);
  });

  app.use((req, res) =>
    errorView.send(res, 404, {
      titleAr: 'الصفحة مش موجودة',
      titleEn: 'Page not found',
      messageAr: 'الرابط اللي فتحته مش موجود.',
      messageEn: 'The page you requested does not exist.'
    })
  );

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error('[zeno] unhandled error:', err && err.stack ? err.stack : err);
    if (res.headersSent) return;
    errorView.send(res, err.status || 500, {
      titleAr: 'حصل خطأ',
      titleEn: 'Something went wrong',
      messageAr: 'حصل خطأ غير متوقع. جرّب تاني، ولو استمر تواصل مع الدعم.',
      messageEn: 'An unexpected error occurred. Try again, and contact support if it continues.',
      code: 'internal_error'
    });
  });

  return app;
}

/**
 * Start listening and point the internal API client at this process, so page
 * controllers can call /api/v1 over loopback.
 */
function start({ port = config.port, host = undefined, migrateOnBoot = config.migrateOnBoot, surface = config.surface } = {}) {
  const app = createApp({ migrateOnBoot, surface });
  return new Promise((resolve) => {
    const server = app.listen(port, host, () => {
      const address = server.address();
      const base = `http://127.0.0.1:${address.port}`;
      internalApi.setBaseUrl(base);
      resolve({ app, server, port: address.port, baseUrl: base });
    });
  });
}

if (require.main === module) {
  const app = createApp();
  try {
    const expired = subscriptions.reconcile();
    if (expired.length) console.log(`[zeno] reconciled ${expired.length} expired subscription(s) on boot`);
  } catch (err) {
    console.error('[zeno] reconciliation failed on boot:', err.message);
  }
  // The three-day notice is written by the server itself, not only when someone
  // happens to open the notifications page.
  const remind = () => {
    try {
      const out = require('./services/trialReminders').run();
      if (out.written.length) console.log(`[zeno] wrote ${out.written.length} subscription reminder(s)`);
    } catch (err) {
      console.error('[zeno] reminders failed:', err.message);
    }
  };
  remind();
  const timer = setInterval(() => {
    try {
      subscriptions.reconcile();
      remind();
    } catch (err) {
      console.error('[zeno] reconciliation failed:', err.message);
    }
  }, 60_000);
  if (timer.unref) timer.unref();

  // Backups run on the server's own clock: one at boot if the newest is older
  // than six hours, then every six hours, into the volume next to the database.
  const backups = require('../scripts/backup');
  const backupDir = process.env.ZENO_BACKUP_DIR || '/data/backups';
  const newest = () => {
    try {
      const files = require('node:fs').readdirSync(backupDir).filter((f) => f.endsWith('.json.gz')).sort();
      return files.length ? require('node:path').join(backupDir, files[files.length - 1]) : null;
    } catch (err) {
      return null;
    }
  };
  const runBackup = async (why) => {
    try {
      const last = newest();
      const ageHours = last ? (Date.now() - require('node:fs').statSync(last).mtimeMs) / 3600000 : Infinity;
      if (why === 'boot' && ageHours < 6) return;
      const out = await backups.take({ dir: backupDir });
      console.log(`[zeno] backup ${out.file} (${out.integrity}, ${out.counts.tenants} tenants, ${out.tables} tables)${out.removed.length ? `, removed ${out.removed.length}` : ''}`);
      if (out.integrity !== 'ok') console.error('[zeno] backup did not read back clean:', (out.problems || []).join('; '));
    } catch (err) {
      console.error('[zeno] backup failed:', err.message);
    }
  };
  runBackup('boot');
  const backupTimer = setInterval(() => {
    runBackup('schedule');
  }, 6 * 3600_000);
  if (backupTimer.unref) backupTimer.unref();

  internalApi.setBaseUrl(`http://127.0.0.1:${config.port}`);
  const server = app.listen(config.port, () => {
    console.log(`[zeno] listening on ${config.publicBaseUrl} (env=${config.env})`);
    if (config.usingDevSecret) console.log('[zeno] warning: using the development SESSION_SECRET fallback');
  });

  const shutdown = (signal) => {
    console.log(`[zeno] ${signal} received, shutting down`);
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

module.exports = { createApp, start };
