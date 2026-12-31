'use strict';
/**
 * ZENO runtime configuration.
 * Values come from the environment (optionally a .env file next to package.json).
 * Production secrets are never hardcoded; missing critical secrets fail fast.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  const raw = fs.readFileSync(file, 'utf8');
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv();

const env = process.env;
const nodeEnv = env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';

const config = {
  root: ROOT,
  env: nodeEnv,
  isProd,
  port: Number(env.PORT || 3000),
  publicBaseUrl: (env.PUBLIC_BASE_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/$/, ''),
  // The platform runs on PostgreSQL. DATABASE_PATH is kept only so an old
  // deployment's environment still boots with a readable error instead of a
  // crash: it names the SQLite file the data was migrated from.
  databaseUrl: env.DATABASE_URL || '',
  // Which surfaces this deployment serves. 'all' is the platform as it has
  // always been: one address, every page. 'merchant' and 'company' are the two
  // platforms after the split, each on its own address, both from this image.
  surface: ['all', 'merchant', 'company'].includes(String(env.ZENO_SURFACE || '').trim())
    ? String(env.ZENO_SURFACE).trim()
    : 'all',
  // Where the merchant platform answers, for the company site's links to it.
  // Empty means "this host", which is what every deployment does today, so the
  // rendered pages are unchanged until an address is actually given.
  merchantBaseUrl: String(env.MERCHANT_BASE_URL || '').replace(/\/+$/, ''),
  // Whether this process applies migrations on boot. Two services sharing one
  // database must not both migrate; one of them sets this to false.
  migrateOnBoot: String(env.MIGRATE_ON_BOOT || 'true').toLowerCase() !== 'false',
  databaseSsl: String(env.DATABASE_SSL || '').toLowerCase() === 'on',
  legacyDbPath: env.DATABASE_PATH || path.join(ROOT, 'data', 'zeno.db'),
  sessionSecret: env.SESSION_SECRET || '',
  cookieSecure: String(env.COOKIE_SECURE || '').toLowerCase() === 'true',
  // Serving a merchant's own domain needs hosting and SSL work that is not
  // settled yet. The field, the DNS instructions and the verification job are
  // real; the switch that would answer on that domain stays off until then.
  storeDomainServing: String(env.STORE_DOMAIN_SERVING || '').toLowerCase() === 'on',
  trustProxy: String(env.TRUST_PROXY || '').toLowerCase() === 'true',
  founder: {
    email: env.FOUNDER_EMAIL || '',
    name: env.FOUNDER_NAME || 'Programmer Mohamed Fathy',
    phone: env.FOUNDER_PHONE || '01215397276',
    password: env.FOUNDER_PASSWORD || ''
  },
  brand: {
    name: 'ZENO',
    nameAr: 'زينو للبرمجة',
    tagline: 'POWER YOUR BUSINESS.',
    taglineAr: 'POWER YOUR BUSINESS.',
    // His name carries his own title, and both are English on every surface in
    // every language: «Programmer Mohamed Fathy», with the founder line reading
    // «Founder & Programmer Mohamed Fathy». There is no Arabic variant — his
    // instruction — so this is the only string his name is built from.
    founderName: 'Programmer Mohamed Fathy',
    founderTitle: 'Founder & Programmer',
    founderTitleAr: 'Founder & Programmer',
    founderPhone: '01215397276',
    colors: {
      navy: '#061426',
      navySoft: '#0B2138',
      electric: '#1B6BFF',
      cyan: '#22D3EE',
      silver: '#C7D2E0',
      white: '#FFFFFF'
    }
  },
  limits: {
    loginAttemptsPerWindow: 8,
    loginWindowMinutes: 15,
    // Registration is counted twice, because one address is not one person:
    // a large share of his market reaches the internet through carrier NAT, so
    // a dozen real merchants can share an IP. The address is what identifies a
    // person and gets the low ceiling; the IP is what identifies a flood and
    // gets a high one.
    registrationPerIpPerHour: 20,
    registrationPerEmailPerHour: 3,
    registrationPerHour: 20,
    bodyLimitKb: 128
  }
};

// Development fallback secret keeps `npm start` usable out of the box, but a
// production boot without a real secret must fail loudly.
if (!config.sessionSecret) {
  if (isProd) {
    throw new Error('SESSION_SECRET is required in production. Generate one and set it in the environment.');
  }
  config.sessionSecret = 'dev-only-insecure-secret-change-me';
  config.usingDevSecret = true;
}

module.exports = config;
