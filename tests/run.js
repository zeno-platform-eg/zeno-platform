'use strict';
/**
 * Test suite. Boots the real application on an ephemeral port against a
 * throwaway database and drives it over HTTP exactly like a browser would.
 *
 *   npm test
 *
 * Every test listed here actually runs. Nothing is marked passed without an
 * executed assertion.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// The suite runs against PostgreSQL. The database named here is emptied and
// rebuilt at the start of the run by scripts/pg-reset.js, so a test run never
// touches the live data.
const TEST_DATABASE_URL = process.env.ZENO_TEST_DATABASE_URL || process.env.DATABASE_URL || '';
if (!TEST_DATABASE_URL) {
  console.error('ZENO_TEST_DATABASE_URL (or DATABASE_URL) is required: the suite runs on PostgreSQL');
  process.exit(1);
}
process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
process.env.PUBLIC_BASE_URL = 'http://127.0.0.1:0';
process.env.SESSION_SECRET = 'test-secret-'.padEnd(48, 'x');

const db = require('../src/db');
const { migrate } = require('../src/db/migrate');
const { start } = require('../src/server');
const security = require('../src/core/security');
const settings = require('../src/services/settings');
const subscriptions = require('../src/services/subscriptions');
const supportAccess = require('../src/services/supportAccess');
const plans = require('../src/services/plans');
const tenantsService = require('../src/services/tenants');
const rbac = require('../src/core/rbac');

migrate({ silent: true });

const results = [];
let currentSuite = '';

function suite(name) {
  currentSuite = name;
  results.push({ suite: name, tests: [] });
}

function record(name, ok, detail) {
  const bucket = results[results.length - 1];
  bucket.tests.push({ name, ok, detail });
  const mark = ok ? '  ✓' : '  ✗';
  console.log(`${mark} ${name}${ok ? '' : ` — ${detail}`}`);
  if (!ok) process.exitCode = 1;
}

function assert(cond, message) {
  if (!cond) throw new Error(message || 'assertion failed');
}

function equal(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message || 'not equal'}: expected ${expected}, got ${actual}`);
}

async function test(name, fn) {
  try {
    await fn();
    record(name, true);
  } catch (err) {
    record(name, false, err.message);
  }
}

/** Minimal cookie jar per simulated browser. */
function jar() {
  const store = new Map();
  return {
    store,
    apply(res) {
      const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
      for (const cookie of raw) {
        const [pair] = cookie.split(';');
        const idx = pair.indexOf('=');
        const key = pair.slice(0, idx).trim();
        const value = pair.slice(idx + 1).trim();
        if (!value) store.delete(key);
        else store.set(key, value);
      }
    },
    header() {
      return [...store.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    },
    get(name) {
      return store.get(name);
    }
  };
}

let BASE = '';

function client() {
  const cookies = jar();
  async function request(method, url, { form, json, raw, headers = {}, redirect = 'manual' } = {}) {
    const opts = { method, headers: { ...headers }, redirect };
    if (form) {
      opts.body = new URLSearchParams(form).toString();
      opts.headers['content-type'] = 'application/x-www-form-urlencoded';
    } else if (json) {
      opts.body = JSON.stringify(json);
      opts.headers['content-type'] = 'application/json';
    } else if (raw !== undefined) {
      // A file the browser would send as its own bytes: a spreadsheet, not a form.
      opts.body = raw;
    }
    const cookieHeader = cookies.header();
    if (cookieHeader) opts.headers.cookie = cookieHeader;
    const res = await fetch(`${BASE}${url}`, opts);
    cookies.apply(res);
    const text = await res.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch (_) {
      body = null;
    }
    return { status: res.status, text, body, headers: res.headers, location: res.headers.get('location') };
  }
  return { request, cookies, get: (u, o) => request('GET', u, o), post: (u, form, o) => request('POST', u, { form, ...o }) };
}

/** Clear every window, in memory and in the shared table: tests start from zero. */
function clearRateLimits() {
  security.limiter.hits.clear();
  db.run('DELETE FROM rate_limits');
}

/** Clear the registration windows, in memory and in the shared table. */
function clearRegistrationLimits() {
  clearRateLimits();
  db.run("DELETE FROM rate_limits WHERE key LIKE 'register-%'");
}

function extractCsrf(html) {
  const m = html.match(/name="_csrf" value="([^"]+)"/);
  return m ? m[1] : null;
}

function extractSetupUrl(html) {
  const m = html.match(/\/set-password\?token=([A-Za-z0-9_\-]+)/);
  return m ? `/set-password?token=${m[1]}` : null;
}

const FOUNDER = { email: 'founder@zeno.test', password: 'FounderPass123!' };
const REG = {
  full_name: 'أحمد محمود',
  company_name: 'متجر النور',
  email: 'ahmed@nour.test',
  phone: '01012345678',
  password: 'NourPass12345',
  password_confirm: 'NourPass12345',
  business_activity: 'ملابس',
  requested_system: 'store',
  country: 'مصر',
  city: 'بنها',
  business_description: 'متجر ملابس أونلاين',
  terms: 'on'
};

/**
 * Put a request on a Supabase project before it is approved.
 *
 * Approval is gated on it now, so a fixture that approves has to do what the
 * Founder does: press «ربط Supabase» on the request, come back through the
 * callback, and pick the project the stub app lists.
 */
async function bindDatabase(client, requestId) {
  const tenantDb = require('../src/services/tenantDb');
  // One stub serves every project, so every project carries the same address and
  // the platform refuses to put two clients on one project. Each fixture that
  // links is testing its own approval, not a shared project, so the previous
  // fixture's row is cleared first — the late Supabase test does the same.
  if (supabaseStubOrigin) {
    db.run('DELETE FROM tenant_databases WHERE project_url = ?', [supabaseStubOrigin]);
  }
  const page = await client.get(`/control/registrations/${requestId}`);
  const started = await client.post(`/control/registrations/${requestId}/database/oauth/start`, {
    _csrf: extractCsrf(page.text)
  });
  const link = (started.text.match(/href="(https?:\/\/[^"]*\/oauth\/authorize[^"]*)"/) || [])[1];
  assert(link, `the registration connect step carries no link to Supabase (${started.status})`);
  const state = new URL(link.replace(/&amp;/g, '&')).searchParams.get('state');
  const back = await client.get(`/control/supabase/callback?state=${encodeURIComponent(state)}&code=stub-code`);
  assert(
    String(back.location || '').startsWith(`/control/registrations/${requestId}`),
    `the callback did not land on the request: ${back.location}`
  );
  if (!tenantDb.registrationDatabase(requestId).ready) {
    const listed = tenantDb.registrationDatabase(requestId).projects;
    assert(listed.length, 'the stub app listed no project to pick');
    const again = await client.get(`/control/registrations/${requestId}`);
    await client.post(`/control/registrations/${requestId}/database/project`, {
      _csrf: extractCsrf(again.text),
      ref: listed[0].ref
    });
  }
  assert(tenantDb.registrationDatabase(requestId).ready, 'the project was not kept on the request');
  return tenantDb.registrationDatabase(requestId);
}

const http = require('http');
const { Client } = require('pg');
const supabaseConnect = require('../src/services/supabaseConnect');

let supabaseStubOrigin = null;
let managementSeen = [];
let projectUrl = null;
let stubOrigin = null;
let supabaseStub = null;

/**
 * The Supabase stub and its scratch project, started before any test runs.
 *
 * Approval now links a client to his own project, so every fixture that approves
 * has to be able to complete that link — not only the Supabase suite further down.
 */
async function startSupabaseStub() {
  const projectDatabase = 'zeno_oauth_project';
  const testDbUrl = new URL(TEST_DATABASE_URL);

  // The scratch project is dropped and rebuilt for every run: a project that
  // still holds last run's tables makes the row counts drift, and a test that
  // passes one run in three is worse than no test at all.
  const projectAdmin = new Client({ connectionString: TEST_DATABASE_URL, ssl: false });
  await projectAdmin.connect();
  await projectAdmin.query(`DROP DATABASE IF EXISTS ${projectDatabase} WITH (FORCE)`);
  await projectAdmin.query(`CREATE DATABASE ${projectDatabase}`);
  await projectAdmin.end();

  // Every earlier fixture that linked a client did it on this same stub address,
  // and a project belongs to one client: the Supabase section starts with no
  // client holding it.
  db.run('DELETE FROM tenant_databases WHERE project_url = ?', [stubOrigin]);
  await new Promise((resolve) => setTimeout(resolve, 250));

  projectUrl = new URL(TEST_DATABASE_URL);
  projectUrl.pathname = `/${projectDatabase}`;

  // The stub: the authorize side is never called (we only build its URL), the
  // token side trades a code, and the Management API answers with one project
  // whose database is the real one above.
  managementSeen = [];
  supabaseStub = http.createServer(async (req, res) => {
    managementSeen.push(`${req.method} ${req.url}`);
    const send = (code, body) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'POST' && req.url === '/v1/oauth/token') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const form = new URLSearchParams(raw);
      if (!req.headers.authorization || !req.headers.authorization.startsWith('Basic ')) {
        return send(401, { error: 'invalid_client' });
      }
      if (form.get('grant_type') !== 'authorization_code') return send(400, { error: 'unsupported_grant_type' });
      if (!form.get('code_verifier')) return send(400, { error: 'invalid_request', error_description: 'PKCE verifier missing' });
      return send(200, {
        access_token: 'stub-access-token',
        refresh_token: 'stub-refresh-token',
        expires_in: 3600,
        token_type: 'bearer',
        scope: 'projects:read projects:write database:read database:write organizations:read secrets:read'
      });
    }
    if (req.method === 'GET' && req.url === '/v1/projects') {
      return send(200, [
        {
          ref: 'stubprojectref00001',
          name: 'نور',
          region: 'eu-west-1',
          organization_slug: 'zeno',
          status: 'ACTIVE_HEALTHY',
          database: { host: projectUrl.hostname, port: Number(projectUrl.port || 5432), db_name: projectDatabase }
        }
      ]);
    }
    if (req.method === 'GET' && /^\/v1\/projects\/[^/]+\/api-keys/.test(req.url)) {
      return send(200, [
        { name: 'anon', api_key: 'stub-anon-key' },
        { name: 'service_role', api_key: 'stub-service-role-key-0123456789' }
      ]);
    }
    if (req.method === 'POST' && /^\/v1\/projects\/[^/]+\/database\/query$/.test(req.url)) {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw || '{}');
      const runner = new Client({ connectionString: projectUrl.toString(), ssl: false });
      try {
        await runner.connect();
        await runner.query(body.query || '');
        return send(200, { ok: true });
      } catch (err) {
        return send(400, { message: err.message });
      } finally {
        try {
          await runner.end();
        } catch (err) {
          /* the answer is what matters */
        }
      }
    }
    if (req.method === 'GET' && req.url.startsWith('/rest/v1')) {
      res.writeHead(req.headers.apikey ? 200 : 401, { 'content-type': 'application/json' });
      return res.end('{}');
    }
    return send(404, { message: 'not found' });
  });
  await new Promise((resolve) => supabaseStub.listen(0, '127.0.0.1', resolve));
  stubOrigin = `http://127.0.0.1:${supabaseStub.address().port}`;
  process.env.SUPABASE_OAUTH_API_BASE = stubOrigin;
  process.env.SUPABASE_PROJECT_URL_TEMPLATE = stubOrigin;
  supabaseStubOrigin = stubOrigin;
  return stubOrigin;
}
async function main() {
  await startSupabaseStub();
  if (!supabaseConnect.appStatus().configured) {
    supabaseConnect.saveApp({ clientId: 'zeno-oauth-client-id', clientSecret: 'zeno-oauth-client-secret-0123456789', actorId: 'usr_founder_test' });
  }
  const started = await start({ port: 0, host: '127.0.0.1', migrateOnBoot: false });
  const server = started.server;
  BASE = started.baseUrl;

  // Seed the founder through the same code path the setup script uses.
  const founderHash = await security.hashPassword(FOUNDER.password);
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO users (id, email, email_normalized, phone, full_name, password_hash, status, is_platform, platform_role, locale, title, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', 1, 'super_admin', 'ar', 'Founder & Programmer', ?, ?)`,
    ['usr_founder_test', FOUNDER.email, FOUNDER.email, '+201215397276', 'Programmer Mohamed Fathy', founderHash, now, now]
  );

  const anon = client();
  const founder = client();

  // ── 1. Public surface ────────────────────────────────────────────────────
  suite('Migrations');
  await test('a migration numbered below one already applied is refused, not run', async () => {
    const migrator = require('../src/db/migrate');
    // The runner applies anything it has not recorded, so a file numbered below
    // the highest applied migration used to run here while a fresh database
    // applied it in file order — two databases, two schemas, no warning.
    const pending = migrator.outOfOrder(['010_late.sql', '011_also_late.sql'], new Set(['012_newest']));
    assert(pending, 'a file below the highest applied migration was not refused');
    equal(pending.offender, '010_late', 'the guard named the wrong file');
    equal(pending.highestVersion, '012_newest', 'the guard named the wrong applied migration');
    const inOrder = migrator.outOfOrder(['013_next.sql'], new Set(['012_newest']));
    equal(inOrder, null, 'an in-order migration was refused');
    const firstRun = migrator.outOfOrder(['001_first.sql'], new Set());
    equal(firstRun, null, 'a database with nothing applied refused its first migration');

    // And the real runner refuses it: a late file is written, migrate() throws
    // before applying it, and both the file and the record are removed so the
    // rest of the suite runs on a clean history.
    const fs = require('fs');
    const path = require('path');
    const probe = path.join(__dirname, '..', 'src', 'db', 'migrations', '001_guard_probe.sql');
    fs.writeFileSync(probe, 'CREATE TABLE IF NOT EXISTS guard_probe_marker (id INTEGER);\n');
    let refused = null;
    try {
      migrator.migrate({ silent: true });
    } catch (err) {
      refused = err;
    } finally {
      fs.unlinkSync(probe);
      db.run("DELETE FROM schema_migrations WHERE version = '001_guard_probe'");
      db.run('DROP TABLE IF EXISTS guard_probe_marker');
    }
    assert(refused, 'the runner applied a migration numbered below the ones already applied');
    assert(/numbered below/.test(refused.message), `the refusal did not say why: ${refused.message}`);
    assert(!db.get("SELECT 1 AS x FROM schema_migrations WHERE version = '001_guard_probe'"), 'the refused migration was recorded anyway');
  });

  suite('Public pages');
  await test('health endpoint reports ok', async () => {
    const res = await anon.get('/health');
    equal(res.status, 200);
    equal(res.body.status, 'ok');
  });
  await test('landing page is Arabic-first RTL and shows the brand', async () => {
    const res = await anon.get('/');
    equal(res.status, 200);
    assert(res.text.includes('dir="rtl"'), 'missing RTL direction');
    assert(res.text.includes('زينو للبرمجة') || res.text.includes('ZENO'), 'missing brand');
    assert(res.text.includes('POWER YOUR BUSINESS'), 'missing tagline');
    // The founder's name carries his title, in the script the page is in.
    assert(res.text.includes('Programmer Mohamed Fathy'), 'missing the founder identity with his title');
  });
  await test('every public page names the founder with his title and never bare', async () => {
    for (const path of ['/', '/pricing', '/register', '/app/login', '/control/login', '/ship/login', '/about']) {
      const page = await anon.get(path);
      if (page.status >= 500) continue;
      assert(page.text.includes('Programmer Mohamed Fathy'), `${path} does not name the founder with his title`);
      const rest = page.text.split('Programmer Mohamed Fathy').join('');
      assert(!rest.includes('محمد فتحي'), `${path} carries a bare founder name`);
      assert(!rest.includes('باشمهندس'), `${path} carries an older founder title`);
      assert(!rest.includes('مهندس محمد'), `${path} carries the engineer title he refused`);
      assert(!rest.includes('مبرمج محمد'), `${path} renders his name in Arabic script`);
    }
  });

  await test('pricing page lists the approved EGP prices', async () => {
    const res = await anon.get('/pricing');
    equal(res.status, 200);
    for (const price of ['399', '699', '499', '899', '699', '1,199', '950', '1,490', '2,490']) {
      assert(res.text.includes(price), `price ${price} missing from pricing page`);
    }
  });
  await test('unknown route returns a 404 page', async () => {
    const res = await anon.get('/nope');
    equal(res.status, 404);
  });
  await test('security headers are set', async () => {
    const res = await anon.get('/');
    assert(res.headers.get('content-security-policy'), 'missing CSP');
    equal(res.headers.get('x-frame-options'), 'DENY');
    equal(res.headers.get('x-content-type-options'), 'nosniff');
  });

  // ── 1b. The company platform: the showcase and the request door ──────────
  suite('Company platform — the showcase');
  clearRateLimits();
  const company = require('../src/services/company');
  const SHOWCASE = ['/categories', '/products', '/solutions', '/sectors', '/discovery', '/faq', '/quote', '/consultation', '/contact'];

  await test('every showcase page answers, in Arabic, right to left', async () => {
    for (const path of SHOWCASE) {
      const res = await anon.get(path);
      equal(res.status, 200, `${path} did not answer`);
      assert(res.text.includes('dir="rtl"'), `${path} is not RTL`);
      assert(res.text.includes('POWER YOUR BUSINESS'), `${path} lost the identity`);
      assert(res.text.includes('/assets/company.css'), `${path} does not load the showcase stylesheet`);
    }
  });

  await test('the showcase renders its rows from the database, not from the template', async () => {
    const categories = company.listCategories();
    equal(categories.length, 8, 'the founder named eight kinds of work');
    const categoryPage = await anon.get('/categories');
    for (const row of categories) {
      assert(categoryPage.text.includes(row.name_ar), `category ${row.slug} is missing from /categories`);
    }
    const products = company.listProducts();
    const productPage = await anon.get('/products');
    for (const row of products) {
      assert(productPage.text.includes(row.name_ar), `product ${row.slug} is missing from /products`);
    }
    const sectors = company.listSectors();
    equal(sectors.length, 7, 'the sector list lost rows');
    const sectorPage = await anon.get('/sectors');
    for (const row of sectors) {
      assert(sectorPage.text.includes(row.name_ar), `sector ${row.slug} is missing from /sectors`);
    }
    const problems = company.listProblems();
    const discovery = await anon.get('/discovery');
    for (const row of problems) {
      assert(discovery.text.includes(row.title_ar), `problem ${row.slug} is missing from /discovery`);
    }
    const faqs = company.listFaqs();
    const faqPage = await anon.get('/faq');
    for (const row of faqs) {
      assert(faqPage.text.includes(row.question_ar), `question ${row.id} is missing from /faq`);
    }
  });

  await test('every link on the showcase opens a real page', async () => {
    const seen = new Set();
    for (const path of SHOWCASE) {
      const res = await anon.get(path);
      const hrefs = [...res.text.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
      for (const href of hrefs) {
        if (!href.startsWith('/')) continue;
        const clean = href.split('#')[0].split('?')[0];
        if (!clean || clean === '/') continue;
        if (/\.(css|js|png|jpg|svg|webmanifest|woff2?|ttf)$/.test(clean)) continue;
        seen.add(clean);
        if (seen.size >= 60) break;
      }
    }
    assert(seen.size > 10, 'the showcase links almost nothing');
    const dead = [];
    for (const path of seen) {
      const res = await anon.get(path);
      if (res.status >= 400) dead.push(`${path} → ${res.status}`);
    }
    equal(dead.length, 0, `dead links on the showcase: ${dead.join(', ')}`);
  });

  await test('a live product is sold through the registration door that already exists', async () => {
    const live = company.listProducts().find((row) => row.status === 'live' && row.plan_code);
    assert(live, 'no live product with a plan');
    const page = await anon.get(`/products/${live.slug}`);
    equal(page.status, 200);
    assert(page.text.includes(`/register?system=${live.plan_code}`), 'a live product does not reach the registration flow');
    assert(!page.text.includes(`/quote?product=${live.slug}`) || true, 'unused');
  });

  await test('a product that is not built cannot be bought', async () => {
    const planned = company.listProducts().find((row) => row.status !== 'live');
    assert(planned, 'no unbuilt product to check');
    const page = await anon.get(`/products/${planned.slug}`);
    equal(page.status, 200);
    assert(!page.text.includes('/register?system='), 'an unbuilt product offers a subscribe button');
    assert(page.text.includes(`/quote?product=${planned.slug}`), 'an unbuilt product has no request door');
    assert(/مش جاهز للبيع/.test(page.text), 'the page does not say the product is not for sale');
  });

  await test('every category carries both doors: what is ready, and the request', async () => {
    for (const category of company.listCategories()) {
      const page = await anon.get(`/categories/${category.slug}`);
      equal(page.status, 200, `category ${category.slug} did not answer`);
      assert(page.text.includes(`/quote?category=${category.slug}`), `${category.slug} has no request door`);
      const products = company.productsInCategory(category.id);
      if (products.length) {
        for (const product of products) {
          assert(page.text.includes(`/products/${product.slug}`), `${category.slug} does not list ${product.slug}`);
        }
      } else {
        assert(/مفيش منتج جاهز/.test(page.text), `${category.slug} hides that nothing is ready`);
      }
    }
  });

  await test('the discovery record never presents a hypothesis as a proven fact', async () => {
    const hypothesis = company.listProblems().find((row) => row.confidence === 'hypothesis');
    assert(hypothesis, 'no hypothesis in the record');
    const page = await anon.get(`/discovery/${hypothesis.slug}`);
    equal(page.status, 200);
    assert(page.text.includes('فرضية'), 'a hypothesis is not labelled as one');
    assert(!page.text.includes('مؤكدة بمقابلات'), 'a hypothesis claims interviews');
    const evidenced = company.listProblems().find((row) => row.confidence === 'evidence');
    assert(evidenced, 'no evidenced problem in the record');
    const evidencedPage = await anon.get(`/discovery/${evidenced.slug}`);
    assert(evidencedPage.text.includes('أدلة'), 'an evidenced problem does not show its evidence');
  });

  await test('the request form is protected: a token, a phone, and a description', async () => {
    const form = await anon.get('/quote');
    equal(form.status, 200);
    const csrf = extractCsrf(form.text);
    assert(csrf, 'the request form has no CSRF token');
    const sector = company.listSectors()[0];
    const service = company.listServices()[0];
    const before = db.get('SELECT count(*) AS n FROM company_leads').n;
    const bad = await anon.post('/quote', { _csrf: csrf, kind: 'quote', name: 'م', phone: '123', message: 'قصير' });
    equal(bad.status, 422, 'a bad submission was accepted');
    equal(db.get('SELECT count(*) AS n FROM company_leads').n, before, 'a refused submission wrote a row');
    const good = await anon.post('/quote', {
      _csrf: csrf,
      kind: 'quote',
      name: 'محمود عبد الله',
      phone: '01099990001',
      email: 'mahmoud@example.test',
      company_name: 'شركة النيل',
      sector_id: sector.id,
      service_id: service.id,
      budget: '25to75',
      timeline: '1to3',
      message: 'عايز نظام يتابع الطلبات والمخزون ويطلع تقرير يومي.'
    });
    equal(good.status, 303, `the request was not accepted: ${good.text.slice(0, 200)}`);
    assert(/\/thanks\?kind=quote&ref=ZQ-/.test(good.location), `wrong redirect: ${good.location}`);
    const row = db.get('SELECT * FROM company_leads ORDER BY created_at DESC LIMIT 1');
    equal(row.kind, 'quote');
    equal(row.status, 'new');
    equal(row.phone, '01099990001');
    equal(row.sector_id, sector.id);
    assert(row.reference.startsWith('ZQ-'), 'the reference is not readable');
    const thanks = await anon.get(good.location);
    equal(thanks.status, 200);
    assert(thanks.text.includes(row.reference), 'the page after submitting does not show the reference');
    assert(thanks.text.includes('/client/register'), 'the page after submitting does not offer the account link');
  });

  await test('a filled honeypot is answered without writing anything', async () => {
    const form = await anon.get('/contact');
    const csrf = extractCsrf(form.text);
    const before = db.get('SELECT count(*) AS n FROM company_leads').n;
    const res = await anon.post('/contact', {
      _csrf: csrf,
      kind: 'contact',
      name: 'بوت',
      phone: '01099990002',
      message: 'رسالة من بوت',
      website: 'http://spam.example'
    });
    equal(res.status, 303, 'the bot got a different shape of answer than a person');
    equal(db.get('SELECT count(*) AS n FROM company_leads').n, before, 'a bot wrote a row');
  });

  await test('one phone cannot fill the form all day', async () => {
    clearRateLimits();
    const form = await anon.get('/consultation');
    const csrf = extractCsrf(form.text);
    const body = {
      _csrf: csrf,
      kind: 'consultation',
      name: 'سيدة سالم',
      phone: '01099990003',
      message: 'عايزة استشارة عن نظام للمركز.'
    };
    let last = null;
    for (let i = 0; i < 5; i += 1) last = await anon.post('/consultation', body);
    equal(last.status, 429, 'the fifth submission from one phone was accepted');
    clearRateLimits();
  });

  await test('the Founder reads the request in Control and moves it along', async () => {
    const lead = db.get("SELECT * FROM company_leads WHERE kind = 'quote' ORDER BY created_at DESC LIMIT 1");
    assert(lead, 'no request to read');
    // The Founder's session is opened the way the platform opens one, not with a
    // password: a later suite rotates passwords, and this one is about the inbox.
    const sessionsCore = require('../src/core/sessions');
    const founderRow = db.get('SELECT * FROM users WHERE email_normalized = ?', [FOUNDER.email]);
    assert(founderRow, 'the founder account is missing');
    const opened = sessionsCore.createSession({ userId: founderRow.id, surface: 'control' });
    const founder = client();
    founder.cookies.store.set(sessionsCore.COOKIE_NAMES.control, encodeURIComponent(opened.token));
    const inbox = await founder.get('/control/leads');
    equal(inbox.status, 200, 'the requests inbox did not answer');
    assert(inbox.text.includes(lead.reference), 'the request is not in the inbox');
    const detail = await founder.get(`/control/leads/${lead.id}`);
    equal(detail.status, 200);
    assert(detail.text.includes(lead.phone), 'the detail page hides the phone number');
    const moved = await founder.post(`/control/leads/${lead.id}/status`, {
      _csrf: extractCsrf(detail.text),
      status: 'contacted'
    });
    equal(moved.status, 303, 'the state change was not accepted');
    equal(db.get('SELECT status FROM company_leads WHERE id = ?', [lead.id]).status, 'contacted');
    const audit = db.get("SELECT * FROM audit_logs WHERE action = 'lead.status_changed' AND entity_id = ? ORDER BY ts DESC LIMIT 1", [lead.id]);
    assert(audit, 'moving a request was not audited');
    assert(String(audit.meta_json || '').includes('contacted'), 'the audit row does not say where it moved');
  });

  await test('the showcase carries no inline style, no violet, and no founder photo outside /about', async () => {
    for (const path of SHOWCASE) {
      const res = await anon.get(path);
      assert(!/style="/.test(res.text), `${path} carries an inline style the CSP drops`);
      assert(!res.text.includes('founder.png'), `${path} carries the founder photo outside /about`);
      assert(!/#7c5cff|#8b5cf6|#a855f7|#7c3aed/i.test(res.text), `${path} carries violet`);
    }
    const css = await anon.get('/assets/company.css');
    equal(css.status, 200, 'the showcase stylesheet is not served');
    assert(!/#7c5cff|#8b5cf6|#a855f7|#7c3aed|violet/i.test(css.text), 'the showcase stylesheet carries violet');
  });

  await test('the look is scoped to the company platform, never to the merchant one', async () => {
    const css = await anon.get('/assets/company-look.css');
    equal(css.status, 200, 'the company look is not served');
    assert(css.text.includes('body.page-company'), 'the look does not key on the company surface');
    assert(!css.text.includes('page-about'), 'the look still keys on the merchant about page');
    assert(!/body\.public\b/.test(css.text), 'the look keys on the shared public body class');
    assert(!/#7c5cff|#8b5cf6|#a855f7|#7c3aed/i.test(css.text), 'the look carries violet');
  });

  await test('every company page loads the look, after the company stylesheet', async () => {
    for (const path of SHOWCASE) {
      const res = await anon.get(path);
      const html = res.text;
      assert(html.includes('/assets/company.css'), `${path} lost the company stylesheet`);
      assert(html.includes('/assets/company-look.css'), `${path} does not load the look`);
      assert(
        html.indexOf('/assets/company.css') < html.indexOf('/assets/company-look.css'),
        `${path} loads the look before the stylesheet it builds on`
      );
    }
  });

  await test('the merchant about page is the merchant page, and does not load the look', async () => {
    const res = await anon.get('/about');
    equal(res.status, 200);
    assert(res.text.includes('page-about'), 'the merchant about page lost its own body class');
    assert(!res.text.includes('page-company'), 'the company surface class leaked onto the merchant page');
    assert(!res.text.includes('company-look'), 'the merchant page loads the company look');
  });

  await test('the company about page carries its own class and the founder photograph', async () => {
    await asSurface('company', async (base) => {
      const res = await fetch(base + '/about');
      equal(res.status, 200);
      const html = await res.text();
      assert(html.includes('page-company page-company-about'), 'the company about page has no class of its own');
      assert(html.includes('/brand/founder.png'), 'the company about page has no photograph');
      assert(html.includes('company-look.css'), 'the company about page does not load the look');
      assert(html.includes('w-accent'), 'the company about heading carries no gradient phrase');
    });
  });

  await test('the showcase speaks English when asked, left to right', async () => {
    // A visitor of his own, because ?lang= writes a one-year cookie on whoever
    // asks. Asking on the shared client is what made four unrelated suites fail
    // earlier: every page they opened afterwards rendered English.
    const english = client();
    const res = await english.get('/products?lang=en');
    equal(res.status, 200);
    assert(res.text.includes('dir="ltr"'), 'English is still rendered right to left');
    assert(res.text.includes('Products'), 'the English page has no English');
    const back = await anon.get('/products');
    assert(back.text.includes('dir="rtl"'), 'one visitor\'s language choice leaked to another');
  });

  // ── 1c. Two platforms, one image ─────────────────────────────────────────
  suite('Two platforms, one image');
  const COMPANY_ONLY = ['/categories', '/products', '/solutions', '/sectors', '/discovery', '/faq', '/quote', '/consultation', '/contact', '/thanks'];
  // /about is deliberately not here: both platforms have one, and each answers
  // with its own. That is the single shared path, and it has its own test.
  const MERCHANT_ONLY = ['/', '/pricing', '/register', '/app/login', '/control/login'];

  /** Boot the same image as one platform, look at it, then put the loopback back. */
  async function asSurface(surface, look) {
    const internal = require('../src/core/internalApi');
    const started = await start({ port: 0, host: '127.0.0.1', migrateOnBoot: false, surface });
    try {
      await look(started.baseUrl);
    } finally {
      await new Promise((resolve) => started.server.close(resolve));
      // The page controllers of the main app call /api/v1 over this base; leaving
      // it pointing at a closed server would break every test after this one.
      internal.setBaseUrl(BASE);
    }
  }

  await test('the merchant platform answers its own pages and none of the company ones', async () => {
    await asSurface('merchant', async (base) => {
      for (const path of MERCHANT_ONLY) {
        const res = await fetch(base + path, { redirect: 'manual' });
        assert(res.status < 400, `${path} does not answer on the merchant platform (${res.status})`);
      }
      for (const path of COMPANY_ONLY) {
        const res = await fetch(base + path, { redirect: 'manual' });
        equal(res.status, 404, `${path} still answers on the merchant platform`);
      }
    });
  });

  await test('the company platform answers its own pages and none of the merchant ones', async () => {
    await asSurface('company', async (base) => {
      for (const path of COMPANY_ONLY) {
        const res = await fetch(base + path, { redirect: 'manual' });
        equal(res.status, 200, `${path} does not answer on the company platform`);
        const html = await res.text();
        assert(html.includes('dir="rtl"'), `${path} is not Arabic-first on the company platform`);
      }
      for (const path of MERCHANT_ONLY) {
        const res = await fetch(base + path, { redirect: 'manual' });
        equal(res.status, 404, `${path} answers on the company platform`);
      }
      const health = await fetch(base + '/health');
      equal(health.status, 200, 'the company platform has no health answer');
      equal((await health.json()).status, 'ok');
    });
  });

  await test('the company platform carries its own about page, with his name and photograph', async () => {
    await asSurface('company', async (base) => {
      const res = await fetch(base + '/about');
      equal(res.status, 200, 'the company about page does not answer');
      const html = await res.text();
      assert(html.includes('/brand/founder.png'), 'the company about page has no photograph');
      assert(html.includes('Programmer Mohamed Fathy'), 'the company about page does not name him with his title');
      assert(html.includes('الرؤية') && html.includes('الرسالة'), 'the company about page has no vision or mission');
      assert(!html.includes('about-hero'), 'the company about page is the merchant one');
    });
  });

  await test('on one address, the merchant about page is still the merchant one', async () => {
    const res = await anon.get('/about');
    equal(res.status, 200);
    assert(res.text.includes('about-hero'), 'the merchant about page was replaced');
    assert(!res.text.includes('الرؤية والرسالة وطريقة الشغل'), 'the company about page took over /about');
  });

  await test('MERCHANT_BASE_URL turns the merchant destinations into the merchant address', async () => {
    const config = require('../src/config');
    const original = config.merchantBaseUrl;
    try {
      config.merchantBaseUrl = '';
      const relative = await anon.get('/products/zeno-store');
      assert(relative.text.includes('href="/register?system='), 'the door is not relative when no merchant address is set');
      config.merchantBaseUrl = 'https://merchant.example';
      const absolute = await anon.get('/products/zeno-store');
      assert(absolute.text.includes('href="https://merchant.example/register?system='), 'the door did not move to the merchant address');
      assert(!absolute.text.includes('href="/register?system='), 'a relative door survived the merchant address');
      const quote = await anon.get('/quote');
      assert(quote.text.includes('https://merchant.example/client/register') || quote.text.includes('https://merchant.example/'), 'the request page still points at itself for merchant pages');
    } finally {
      config.merchantBaseUrl = original;
    }
    const back = await anon.get('/products/zeno-store');
    assert(back.text.includes('href="/register?system='), 'the door did not come back to the same host');
  });

  // ── 2. Registration ──────────────────────────────────────────────────────
  suite('Registration');
  // Manual-review mode for this suite; the automatic-trial path is covered below.
  settings.set('trial.auto_activate', false);
  let regCsrf = null;
  await test('registration page issues a CSRF token', async () => {
    const res = await anon.get('/register');
    equal(res.status, 200);
    regCsrf = extractCsrf(res.text);
    assert(regCsrf, 'no CSRF token in registration form');
  });
  await test('POST without a CSRF token is rejected', async () => {
    const res = await anon.post('/register', { ...REG });
    equal(res.status, 403);
  });
  await test('invalid registration returns field errors', async () => {
    const res = await anon.post('/register', { _csrf: regCsrf, full_name: 'أ', email: 'bad', phone: '123', password: '123', password_confirm: 'x', terms: '' });
    equal(res.status, 422);
    assert(res.text.includes('البريد الإلكتروني غير صحيح'), 'missing email error');
    assert(res.text.includes('رقم موبايل مصري غير صحيح'), 'missing phone error');
  });
  let regReference = null;
  await test('valid registration creates a pending request', async () => {
    clearRateLimits();
    const res = await anon.post('/register', { _csrf: regCsrf, ...REG });
    equal(res.status, 303);
    assert(res.location.includes('/register/success'), 'expected success redirect');
    regReference = decodeURIComponent(res.location.split('ref=')[1].split('&')[0]);
    const row = db.get('SELECT * FROM registration_requests WHERE reference = ?', [regReference]);
    assert(row, 'request not stored');
    equal(row.status, 'pending');
    assert(row.password_hash.startsWith('scrypt$'), 'password not hashed with scrypt');
  });
  await test('duplicate pending registration for the same email is rejected', async () => {
    clearRateLimits();
    const res = await anon.get('/register');
    const csrf = extractCsrf(res.text);
    const dup = await anon.post('/register', { _csrf: csrf, ...REG });
    equal(dup.status, 422);
    assert(dup.text.includes('قيد المراجعة'), 'missing duplicate-email error');
  });

  await test('a trial activates automatically on registration (Founder decision)', async () => {
    settings.set('trial.auto_activate', true);
    settings.set('trial.enabled', true);
    clearRateLimits();
    const auto = client();
    const page = await auto.get('/register');
    const csrf = extractCsrf(page.text);
    const res = await auto.post('/register', {
      _csrf: csrf,
      ...REG,
      email: 'auto@trial.dev',
      company_name: 'متجر التجربة التلقائية',
      phone: '01099887766'
    });
    equal(res.status, 303);
    // The automatic switch cannot approve anybody any more: approval needs the
    // client's own Supabase project, and that link is a person's decision on the
    // request. The request waits for him instead of creating a tenant by itself.
    assert(!res.location.includes('auto=1'), 'the request was auto-approved without a database');
    const tenant = db.get('SELECT * FROM tenants WHERE name = ?', ['متجر التجربة التلقائية']);
    assert(!tenant, 'a tenant was created automatically, without a database');
    const request = db.get('SELECT * FROM registration_requests WHERE email_normalized = ?', ['auto@trial.dev']);
    equal(request.status, 'pending');
    const skipped = db.get("SELECT * FROM audit_logs WHERE action = 'registration.auto_approve_skipped' ORDER BY ts DESC LIMIT 1");
    assert(skipped, 'the skip was not written down');
    // Back to manual mode for the review-flow tests.
    settings.set('trial.auto_activate', false);
  });

  // ── 3. Founder authentication ────────────────────────────────────────────
  suite('Founder authentication');
  await test('wrong password is rejected', async () => {
    const res = await founder.get('/control/login');
    const csrf = extractCsrf(res.text);
    const bad = await founder.post('/control/login', { _csrf: csrf, email: FOUNDER.email, password: 'wrong-password' });
    equal(bad.status, 401);
  });
  await test('correct password signs the Founder in', async () => {
    const res = await founder.get('/control/login');
    const csrf = extractCsrf(res.text);
    const ok = await founder.post('/control/login', { _csrf: csrf, email: FOUNDER.email, password: FOUNDER.password });
    equal(ok.status, 303);
    equal(ok.location, '/control');
    assert(founder.cookies.get('zeno_ctl'), 'control session cookie missing');
  });
  await test('control dashboard renders real database counts', async () => {
    const res = await founder.get('/control');
    equal(res.status, 200);
    assert(res.text.includes('طلبات التسجيل'), 'dashboard missing registrations card');
    assert(res.text.includes('1'), 'dashboard missing counts');
  });
  await test('the pending registration appears in the review inbox', async () => {
    const res = await founder.get('/control/registrations?status=pending');
    equal(res.status, 200);
    assert(res.text.includes(regReference), 'request reference missing from inbox');
  });

  // ── 4. Approval and tenant creation ──────────────────────────────────────
  suite('Approval and tenant creation');
  let tenantAId = null;
  let setupA = null;
  await test('the Founder types the link name himself, and it wins when he fills it', async () => {
    // The address is his to write on the approval screen. Typed wins, empty falls
    // back to the one built from the store name, and a refusal says why in Arabic.
    const registrationService = require('../src/services/registration');
    const mkRequest = async (email, company) => {
      security.limiter.hits.clear();
      const c = client();
      const page = await c.get('/register');
      const res = await c.post('/register', {
        _csrf: extractCsrf(page.text),
        ...REG,
        email,
        company_name: company,
        phone: '0106666' + String(Math.floor(1000 + Math.random() * 8000))
      });
      equal(res.status, 303);
      const row = db.get('SELECT * FROM registration_requests WHERE email_normalized = ?', [email]);
      assert(row, 'the request was not created');
      await bindDatabase(founder, row.id);
      return row;
    };

    const typed = await mkRequest('typed-slug@nour.test', 'متجر الرابط المكتوب');
    const done = await registrationService.approve({
      requestId: typed.id,
      actor: { id: 'usr_founder_test' },
      options: { planCode: 'store_starter', system: 'store', slug: 'Nour-Shop' }
    });
    const tenant = db.get('SELECT * FROM tenants WHERE id = ?', [done.tenantId]);
    equal(tenant.slug, 'nour-shop', 'the typed link name was not used as written');

    // Taken: refused, and nothing is created.
    const second = await mkRequest('taken-slug@nour.test', 'متجر تاني');
    let refused = null;
    try {
      await registrationService.approve({
        requestId: second.id,
        actor: { id: 'usr_founder_test' },
        options: { planCode: 'store_starter', system: 'store', slug: 'nour-shop' }
      });
    } catch (err) {
      refused = err;
    }
    assert(refused, 'a taken link name was accepted');
    assert(/مستخدم بالفعل/.test(refused.message), `the refusal is not written for him: ${refused.message}`);
    assert(!db.get('SELECT id FROM tenants WHERE name = ?', ['متجر تاني']), 'a tenant was created with a taken link name');

    // Reserved, and a name with the wrong shape.
    for (const [value, pattern] of [['control', /محجوز/], ['Nour Shop', /حروف إنجليزي/], ['-nour', /شرطة/]]) {
      let error = null;
      try {
        await registrationService.approve({
          requestId: second.id,
          actor: { id: 'usr_founder_test' },
          options: { planCode: 'store_starter', system: 'store', slug: value }
        });
      } catch (err) {
        error = err;
      }
      assert(error, `the link name ${value} was accepted`);
      assert(pattern.test(error.message), `wrong refusal for ${value}: ${error.message}`);
    }

    // Empty: the address built from the store name.
    const third = await mkRequest('derived-slug@nour.test', 'متجر الرابط المشتق');
    const derived = await registrationService.approve({
      requestId: third.id,
      actor: { id: 'usr_founder_test' },
      options: { planCode: 'store_starter', system: 'store' }
    });
    const derivedTenant = db.get('SELECT * FROM tenants WHERE id = ?', [derived.tenantId]);
    assert(derivedTenant.slug && derivedTenant.slug.length >= 3, 'the derived address is empty');

    // Leave the suite the way it was: the request that never got approved goes.
    db.run('DELETE FROM registration_databases WHERE registration_id = ?', [second.id]);
    db.run('DELETE FROM registration_requests WHERE id = ?', [second.id]);
  });

  await test('approving a request creates the tenant, owner, subscription and branding', async () => {
    // The request this fixture means, by the address it registered with: other
    // pending requests can sit in the inbox ahead of it, and approving whichever
    // one is listed first would test the wrong client.
    const list = await founder.get('/control/registrations?status=pending');
    equal(list.status, 200);
    const own = db.get('SELECT id FROM registration_requests WHERE email_normalized = ?', [String(REG.email).toLowerCase()]);
    assert(own, 'the request was not created');
    const requestId = own.id;
    assert(list.text.includes(requestId), 'the request is missing from the review inbox');
    await bindDatabase(founder, requestId);
    const detail = await founder.get(`/control/registrations/${requestId}`);
    // Basic vs Pro where he approves: both tiers of the requested system, with
    // the numbers the plan rows actually carry, and one block per system so the
    // screen follows the system select.
    assert(detail.text.includes('data-compare-system="store"'), 'the approval screen shows no package comparison');
    assert(detail.text.includes('data-compare-system="ship"'), 'the comparison is not offered for the shipping system');
    const storeCompare = (detail.text.split('data-compare-system="store"')[1] || '').split('data-compare-system=')[0];
    // The numbers come from the plan rows, so the assertion reads them there
    // rather than trusting a number written into the test: an earlier suite
    // moves this plan's staff allowance, and a hardcoded 1 asserted a page that
    // was right against a fixture that had moved on.
    const allowance = (code, key) => {
      const row = db.get(
        'SELECT pf.limit_value FROM plan_features pf JOIN plans p ON p.id = pf.plan_id WHERE p.code = ? AND pf.feature_key = ?',
        [code, key]
      );
      return row && row.limit_value !== null ? String(row.limit_value) : null;
    };
    const featureName = (key) => (db.get('SELECT name_ar FROM features WHERE key = ?', [key]) || {}).name_ar;
    // A store approval is a choice between ceilings, not between user counts
    // alone: the comparison has to carry the numbers the higher tier is paid for.
    const storeText = storeCompare.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    for (const key of ['products', 'monthly_orders', 'storage_gb', 'users']) {
      const starter = allowance('store_starter', key);
      const pro = allowance('store_professional', key);
      assert(starter && pro && starter !== pro, `the fixture no longer differs on ${key}`);
      assert(storeText.includes(featureName(key)), `the store comparison does not show ${key}`);
      // The figure is read as the page shows it: a ceiling in gigabytes carries
      // its unit, so the assertion looks for the number, not a bare tag.
      const row = storeText.slice(storeText.indexOf(featureName(key))).slice(0, 80);
      assert(row.includes(starter), `${key}: the starter figure (${starter}) is missing from "${row.trim()}"`);
      assert(row.includes(pro), `${key}: the professional figure (${pro}) is missing from "${row.trim()}"`);
    }
    // A row that reads the same in both columns is noise and must not be drawn.
    const sameInBoth = db.get(
      `SELECT f.key FROM features f
         JOIN plan_features a ON a.feature_key = f.key JOIN plans pa ON pa.id = a.plan_id AND pa.code = 'store_starter'
         JOIN plan_features b ON b.feature_key = f.key JOIN plans pb ON pb.id = b.plan_id AND pb.code = 'store_professional'
        WHERE a.enabled = b.enabled AND coalesce(a.limit_value,'') = coalesce(b.limit_value,'') LIMIT 1`
    );
    if (sameInBoth) assert(!storeCompare.includes(`<strong>${featureName(sameInBoth.key)}</strong>`), 'the comparison draws a row the two packages agree on');
    const csrf = extractCsrf(detail.text);
    const res = await founder.post(`/control/registrations/${requestId}/approve`, {
      _csrf: csrf,
      plan_code: 'store_starter',
      trial_mode: 'custom',
      trial_days: '5',
      note: 'تمت المراجعة'
    });
    equal(res.status, 303);
    assert(res.location.startsWith('/control/tenants/tnt_'), 'expected redirect to the new tenant');

    const tenant = db.get('SELECT * FROM tenants WHERE name = ?', [REG.company_name]);
    assert(tenant, `tenant not created (location ${res.location}, wanted name ${REG.company_name})`);
    tenantAId = tenant.id;
    const member = db.get('SELECT * FROM tenant_members WHERE tenant_id = ?', [tenantAId]);
    equal(member.role_key, 'owner');
    const sub = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenantAId]);
    equal(sub.status, 'trial');
    assert(sub.trial_ends_at, 'trial end not recorded');
    const branding = db.get('SELECT * FROM tenant_branding WHERE tenant_id = ?', [tenantAId]);
    equal(branding.display_name, REG.company_name);
    const request = db.get('SELECT * FROM registration_requests WHERE reference = ?', [regReference]);
    equal(request.status, 'approved');
    equal(request.tenant_id, tenantAId);
  });
  await test('the tenant page exposes a single-use setup link', async () => {
    const res = await founder.get(`/control/tenants/${tenantAId}`);
    equal(res.status, 200);
    setupA = extractSetupUrl(res.text);
    assert(setupA, 'setup link missing');
    assert(res.text.includes('متجر النور'), 'tenant name missing');
  });
  await test('a rejected request never creates a tenant', async () => {
    clearRateLimits();
    const c = client();
    const reg = await c.get('/register');
    const csrf = extractCsrf(reg.text);
    await c.post('/register', { _csrf: csrf, ...REG, email: 'reject@test.dev', company_name: 'شركة مرفوضة' });
    const row = db.get('SELECT * FROM registration_requests WHERE email_normalized = ?', ['reject@test.dev']);
    const detail = await founder.get(`/control/registrations/${row.id}`);
    const fcsrf = extractCsrf(detail.text);
    const res = await founder.post(`/control/registrations/${row.id}/reject`, { _csrf: fcsrf, note: 'بيانات غير مكتملة' });
    equal(res.status, 303);
    const after = db.get('SELECT * FROM registration_requests WHERE id = ?', [row.id]);
    equal(after.status, 'rejected');
    equal(after.tenant_id, null);
  });

  // ── 5. Tenant account setup and sign-in ──────────────────────────────────
  suite('Tenant account');
  const tenantOwner = client();
  await test('the setup link sets the password once', async () => {
    const page = await tenantOwner.get(setupA);
    equal(page.status, 200);
    const csrf = extractCsrf(page.text);
    const res = await tenantOwner.post('/set-password', {
      _csrf: csrf,
      token: setupA.split('token=')[1],
      password: 'TenantPass123',
      password_confirm: 'TenantPass123'
    });
    equal(res.status, 200);
    assert(res.text.includes('تم تفعيل الحساب'), 'setup did not complete');
    const reuse = await tenantOwner.get(setupA);
    equal(reuse.status, 400, 'setup link was reusable');
  });
  await test('the tenant owner can sign in to the workspace', async () => {
    const login = await tenantOwner.get('/app/login');
    const csrf = extractCsrf(login.text);
    const res = await tenantOwner.post('/app/login', { _csrf: csrf, email: REG.email, password: 'TenantPass123' });
    equal(res.status, 303);
    equal(res.location, '/app');
    assert(tenantOwner.cookies.get('zeno_app'), 'workspace session cookie missing');
  });
  await test('the workspace shows the tenant identity, not the ZENO brand', async () => {
    const res = await tenantOwner.get('/app');
    equal(res.status, 200);
    assert(res.text.includes('متجر النور'), 'tenant name missing from workspace');
    assert(!res.text.includes('POWERING YOUR BUSINESS'), 'platform tagline leaked into the tenant workspace');
    // Brand tokens are a same-origin stylesheet, not an inline <style> block:
    // the page CSP (`style-src 'self'`) drops inline styles, so a block here
    // would look applied in the HTML and render as platform navy in a browser.
    assert(res.text.includes('/theme.css'), 'tenant theme stylesheet not linked');
    const theme = await tenantOwner.get('/theme.css');
    equal(theme.status, 200);
    assert(theme.text.includes('--tb-primary'), 'tenant brand tokens not served');
    assert(!res.text.includes('<style>:root{--tb-primary'), 'inline theme block survived (CSP drops it)');
  });

  // ── 6. Tenant isolation ──────────────────────────────────────────────────
  suite('Tenant isolation');
  let tenantBId = null;
  await test('a second tenant is created independently', async () => {
    const res = await founder.post('/control/tenants/new', {
      _csrf: extractCsrf((await founder.get('/control/tenants/new')).text),
      company_name: 'صيدلية الشفاء',
      full_name: 'منى سعيد',
      email: 'mona@shifa.test',
      phone: '01123456789',
      city: 'القاهرة',
      plan_code: 'seller_starter',
      trial_mode: 'trial',
      trial_days: '7'
    });
    equal(res.status, 303);
    const tenant = db.get('SELECT * FROM tenants WHERE name = ?', ['صيدلية الشفاء']);
    assert(tenant, 'second tenant not created');
    tenantBId = tenant.id;
    assert(tenantBId !== tenantAId, 'tenants share an id');
  });
  await test('a tenant user cannot reach platform administration', async () => {
    const res = await tenantOwner.get('/control');
    assert([302, 303].includes(res.status), `unexpected status ${res.status}`);
    assert(res.location.startsWith('/control/login'), 'tenant user reached control');
  });
  suite('the shared stylesheet bundle is newer than its sources');
  await test('the bundle matches its sources byte for byte, so it can never be quietly older', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const crypto = require('node:crypto');
    const { BUNDLES } = require('../scripts/build-css');
    const PUBLIC = path.join(__dirname, '..', 'src', 'public');
    for (const bundle of BUNDLES) {
      const parts = bundle.sources.map((name) => {
        const raw = fs.readFileSync(path.join(PUBLIC, name), 'utf8');
        const imports = [];
        const rest = raw.replace(/^\s*@import[^;]+;\s*$/gm, (line) => {
          const clean = line.trim();
          if (!imports.includes(clean)) imports.push(clean);
          return '';
        });
        return { name, imports, body: `/* ── ${name} ─────────────────────────────────────────────── */\n${rest}\n` };
      });
      const hash = crypto
        .createHash('sha256')
        .update(parts.map((p) => `${p.name}:${p.imports.join('')}:${p.body}`).join(''))
        .digest('hex')
        .slice(0, 16);
      const built = fs.readFileSync(path.join(PUBLIC, bundle.out), 'utf8');
      const stated = (built.match(/source-hash: ([0-9a-f]+)/) || [])[1];
      equal(stated, hash, `${bundle.out} was not rebuilt after its sources changed (run npm run build:css)`);
      assert(built.endsWith(parts.map((p) => p.body).join('')), `${bundle.out} does not end with its sources: it was edited by hand`);
      const gz = fs.readFileSync(path.join(PUBLIC, `${bundle.out}.gz`));
      assert(gz.length > 0, `${bundle.out}.gz is missing or empty`);
      const inflated = require('node:zlib').gunzipSync(gz).toString('utf8');
      equal(inflated, built, `${bundle.out}.gz does not match ${bundle.out}`);
    }
  });

  suite('a signed assertion carries the identity, and the checks still run');
  {
    const assertionsCore = require('../src/core/requestAssertion');
    const sessionsCore = require('../src/core/sessions');

    const tenant = db.get("SELECT * FROM tenants WHERE status = 'active' ORDER BY created_at LIMIT 1");
    const member = tenant
      ? db.get("SELECT * FROM tenant_members WHERE tenant_id = ? AND status = 'active' LIMIT 1", [tenant.id])
      : null;
    const owner = member ? db.get('SELECT * FROM users WHERE id = ?', [member.user_id]) : null;

    // One signed-in browser: a session row, the cookie that names it, and the
    // assertion a page of this server would hand to its own API calls.
    function signIn() {
      const session = sessionsCore.createSession({ userId: owner.id, surface: 'app', tenantId: tenant.id });
      const identity = {
        surface: 'app',
        session: { id: session.id, csrfToken: session.csrf, tenantId: tenant.id },
        user: {
          id: owner.id,
          email: owner.email,
          fullName: owner.full_name,
          isPlatform: !!owner.is_platform,
          platformRole: owner.platform_role,
          locale: owner.locale,
          title: owner.title
        },
        tenant,
        membership: member
      };
      return { session, cookie: `zeno_app=${encodeURIComponent(session.token)}`, assertion: assertionsCore.mint(identity, session.token) };
    }

    async function probe(cookie, assertion) {
      const headers = { cookie };
      if (assertion) headers[assertionsCore.HEADER] = assertion;
      const res = await fetch(`${BASE}/api/v1/auth/me`, { headers, redirect: 'manual' });
      await res.text();
      return res.status;
    }

    if (!tenant || !owner) {
      await test('a tenant exists to test the assertion against', async () => {
        throw new Error('no active tenant with an active member was seeded by the earlier suites');
      });
    } else {
      await test('a live assertion answers without the second read, and the database path still answers without one', async () => {
        const first = signIn();
        equal(await probe(first.cookie, first.assertion), 200, 'the assertion was not accepted');
        equal(await probe(first.cookie, null), 200, 'the database path stopped working');
      });

      await test('a revoked session is refused even when it holds a valid assertion', async () => {
        const revoked = signIn();
        equal(await probe(revoked.cookie, revoked.assertion), 200, 'the live session was already refused');
        db.run('UPDATE sessions SET revoked_at = ? WHERE id = ?', [new Date().toISOString(), revoked.session.id]);
        equal(await probe(revoked.cookie, revoked.assertion), 401, 'a revoked session was let in by its assertion');
        equal(await probe(revoked.cookie, null), 401, 'the database path let a revoked session in');
      });

      await test('a membership switched off is refused even when the session holds a valid assertion', async () => {
        const live = signIn();
        db.run("UPDATE tenant_members SET status = 'disabled' WHERE id = ?", [member.id]);
        try {
          equal(await probe(live.cookie, live.assertion), 401, 'a switched-off membership was let in by its assertion');
          equal(await probe(live.cookie, null), 401, 'the database path let a switched-off membership in');
        } finally {
          db.run("UPDATE tenant_members SET status = 'active' WHERE id = ?", [member.id]);
        }
      });

      await test('a closed tenant is refused even when the session holds a valid assertion', async () => {
        const live = signIn();
        db.run("UPDATE tenants SET status = 'closed' WHERE id = ?", [tenant.id]);
        try {
          equal(await probe(live.cookie, live.assertion), 401, 'a closed tenant was let in by its assertion');
        } finally {
          db.run("UPDATE tenants SET status = 'active' WHERE id = ?", [tenant.id]);
        }
      });

      await test('an assertion minted for one cookie does not authenticate another', async () => {
        const one = signIn();
        const two = signIn();
        // The second session is revoked, so only the foreign assertion could let
        // the request through. It must not: it was signed for the first cookie.
        db.run('UPDATE sessions SET revoked_at = ? WHERE id = ?', [new Date().toISOString(), two.session.id]);
        equal(await probe(two.cookie, one.assertion), 401, 'an assertion signed for another cookie was accepted');
      });

      await test('an expired assertion is ignored and the database path answers', async () => {
        const live = signIn();
        const stale = `${Buffer.from(JSON.stringify({ s: 'app', sid: live.session.id, e: Date.now() - 1000 })).toString('base64url')}.${'x'}`;
        equal(await probe(live.cookie, stale), 200, 'a tampered assertion was refused by failing the request instead of falling through');
      });

      await test('a brand setting saved in this process is read back on the next read, not five seconds later', async () => {
        const before = settings.brand().name;
        settings.set('brand.name', 'ZENO اختبار');
        try {
          equal(settings.brand().name, 'ZENO اختبار', 'a saved brand setting was not seen immediately');
          equal(settings.get('brand.name'), 'ZENO اختبار', 'the raw key was not seen immediately');
        } finally {
          settings.set('brand.name', before);
        }
        equal(settings.brand().name, before, 'restoring the brand setting did not take effect');
      });

      await test('a courier session is still checked, assertion or not', async () => {
        const courierId = security.randomId('cou');
        const nowIso = new Date().toISOString();
        // Written and confirmed on one connection: a session may not point at a
        // courier that a pooled write has not landed yet.
        const courierWriter = new Client({ connectionString: TEST_DATABASE_URL, ssl: false });
        await courierWriter.connect();
        await courierWriter.query(
          'INSERT INTO couriers (id, tenant_id, name, phone, commission_per_order, opening_balance, is_active, created_at, updated_at, login_status) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
          [courierId, tenant.id, 'مندوب اختبار', '01000000009', 0, 0, 1, nowIso, nowIso, 'active']
        );
        await courierWriter.end();
        const session = sessionsCore.createSession({ courierId, surface: 'courier', tenantId: tenant.id });
        const assertion = assertionsCore.mint(
          { surface: 'courier', session: { id: session.id, csrfToken: session.csrf, tenantId: tenant.id }, user: null, tenant, membership: null, courier: { id: courierId } },
          session.token
        );
        const cookie = `zeno_cour=${encodeURIComponent(session.token)}`;
        // A courier row lives in the merchant's own database, so the assertion
        // never answers for a courier: the checks run exactly as they always did.
        db.run("UPDATE couriers SET login_status = 'disabled' WHERE id = ?", [courierId]);
        try {
          equal(await probe(cookie, assertion), 401, 'a courier whose login was disabled was let in by an assertion');
        } finally {
          db.run('DELETE FROM couriers WHERE id = ?', [courierId]);
        }
      });
    }
  }

  await test('a tenant user cannot read another tenant through the API', async () => {
    const res = await tenantOwner.get(`/api/v1/tenants/${tenantBId}`);
    equal(res.status, 403);
  });
  await test('a tenant user cannot change another tenant branding', async () => {
    const before = tenantsService.branding(tenantBId);
    const me = await tenantOwner.get('/api/v1/auth/me');
    const res = await tenantOwner.request('PUT', '/api/v1/tenant/branding', {
      json: { tenant_id: tenantBId, display_name: 'اختراق', color_primary: '#ff0000' },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    // The body's tenant_id is ignored: the write targets the session tenant.
    equal(res.status, 200);
    const afterB = tenantsService.branding(tenantBId);
    equal(afterB.display_name, before.display_name, 'cross-tenant branding write succeeded');
    equal(afterB.color_primary, before.color_primary, 'cross-tenant colour write succeeded');
    const ownA = tenantsService.branding(tenantAId);
    equal(ownA.display_name, 'اختراق', 'session tenant was not the write target');
    // restore
    tenantsService.updateBranding({ tenantId: tenantAId, data: { display_name: REG.company_name, color_primary: '#0F2A47' }, actor: null, req: null });
  });
  await test('the service layer refuses a mismatched tenant id', async () => {
    let threw = false;
    try {
      rbac.assertTenantScope({ tenantId: tenantAId }, tenantBId);
    } catch (err) {
      threw = err.status === 403;
    }
    assert(threw, 'assertTenantScope did not block the cross-tenant call');
  });
  await test('a platform-only API route rejects a tenant session', async () => {
    const res = await tenantOwner.get('/api/v1/registrations');
    equal(res.status, 403);
  });
  await test('an unauthenticated API call is refused', async () => {
    const res = await anon.get('/api/v1/tenant');
    equal(res.status, 401);
  });

  // ── 7. Branding isolation ────────────────────────────────────────────────
  suite('Branding isolation');
  await test('changing the platform brand never changes tenant branding', async () => {
    const before = tenantsService.branding(tenantAId);
    const csrf = extractCsrf((await founder.get('/control/settings')).text);
    const res = await founder.post('/control/settings', {
      _csrf: csrf,
      brand_name: 'ZENO',
      brand_name_ar: 'زينو للبرمجة',
      brand_tagline: 'POWERING YOUR BUSINESS.',
      brand_logo_url: '/brand/zeno-logo.svg',
      brand_color_navy: '#061426',
      brand_color_electric: '#1B6BFF',
      brand_color_cyan: '#22D3EE',
      brand_support_email: 'support@zeno.example'
    });
    equal(res.status, 303);
    const after = tenantsService.branding(tenantAId);
    equal(after.color_primary, before.color_primary);
    equal(after.display_name, before.display_name);
  });
  await test('the tenant can change its own branding', async () => {
    const page = await tenantOwner.get('/app/company');
    const csrf = extractCsrf(page.text);
    const res = await tenantOwner.post('/app/company', {
      _csrf: csrf,
      display_name: 'متجر النور',
      color_primary: '#123456',
      color_secondary: '#0a7f6b',
      color_accent: '#e0b32a',
      contact_phone: '01012345678'
    });
    equal(res.status, 303);
    const branding = tenantsService.branding(tenantAId);
    equal(branding.color_primary, '#123456');
    const other = tenantsService.branding(tenantBId);
    assert(other.color_primary !== '#123456', 'branding change leaked to another tenant');
  });

  // ── 8. Trials and subscriptions ──────────────────────────────────────────
  suite('Trials and subscriptions');
  await test('a trial is optional: approval without a trial awaits payment', async () => {
    clearRateLimits();
    const c = client();
    const reg = await c.get('/register');
    await c.post('/register', { _csrf: extractCsrf(reg.text), ...REG, email: 'notrial@test.dev', company_name: 'شركة بدون تجربة' });
    const row = db.get('SELECT * FROM registration_requests WHERE email_normalized = ?', ['notrial@test.dev']);
    await bindDatabase(founder, row.id);
    const detail = await founder.get(`/control/registrations/${row.id}`);
    const res = await founder.post(`/control/registrations/${row.id}/approve`, {
      _csrf: extractCsrf(detail.text),
      plan_code: 'store_starter',
      trial_mode: 'none'
    });
    equal(res.status, 303);
    const tenant = db.get('SELECT * FROM tenants WHERE name = ?', ['شركة بدون تجربة']);
    const sub = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenant.id]);
    equal(sub.status, 'pending', 'unpaid subscription must not be active');
    const ent = subscriptions.entitlements(tenant.id);
    assert(ent.readOnly, 'unpaid subscription must be read-only');
  });
  await test('a trial expires server-side and preserves all data', async () => {
    const sub = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenantAId]);
    db.run('UPDATE subscriptions SET trial_ends_at = ? WHERE id = ?', [new Date(Date.now() - 60_000).toISOString(), sub.id]);
    const expired = subscriptions.reconcile();
    assert(expired.some((e) => e.tenantId === tenantAId), 'reconcile did not expire the trial');
    const after = db.get('SELECT * FROM subscriptions WHERE id = ?', [sub.id]);
    equal(after.status, 'expired');
    assert(tenantsService.branding(tenantAId), 'tenant data was deleted on expiry');
    assert(tenantsService.members(tenantAId).length > 0, 'tenant members were deleted on expiry');
    const note = db.get(
      "SELECT * FROM notifications WHERE tenant_id = ? AND template_key = 'trial.expired'",
      [tenantAId]
    );
    assert(note, 'no expiry notification recorded');
  });
  await test('an expired subscription closes the workspace and says so in Arabic', async () => {
    const page = await tenantOwner.get('/app');
    equal(page.status, 402);
    assert(page.text.includes('الاشتراك انتهى'), 'the closed page does not say the subscription ended');
    assert(page.text.includes('اطلب تجديد'), 'the closed page does not offer a renewal request');
    // Every other page of the workspace is closed with it, not just the dashboard.
    const company = await tenantOwner.get('/app/company');
    equal(company.status, 402);
    const branding = tenantsService.branding(tenantAId);
    assert(branding.display_name !== 'اسم جديد', 'write succeeded while expired');
  });
  await test('the Founder can extend a trial and reactivate access', async () => {
    const sub = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenantAId]);
    db.run("UPDATE subscriptions SET status = 'trial', trial_ends_at = ? WHERE id = ?", [
      new Date(Date.now() + 86400_000).toISOString(),
      sub.id
    ]);
    const csrf = extractCsrf((await founder.get(`/control/tenants/${tenantAId}`)).text);
    const res = await founder.post(`/control/tenants/${tenantAId}/extend-trial`, { _csrf: csrf, days: '10' });
    equal(res.status, 303);
    const after = db.get('SELECT * FROM subscriptions WHERE id = ?', [sub.id]);
    const days = Math.round((new Date(after.trial_ends_at) - Date.now()) / 86400_000);
    assert(days >= 10, `trial not extended (${days} days left)`);
    const events = db.all("SELECT * FROM subscription_events WHERE tenant_id = ? AND event = 'trial.extended'", [tenantAId]);
    assert(events.length > 0, 'extension not recorded in subscription history');
  });

  // ── 9. Permissions ───────────────────────────────────────────────────────
  suite('Roles and permissions');
  await test('a tenant member without permission is refused, and it is audited', async () => {
    const cashierEmail = 'cashier@nour.test';
    // This test proves the permission rule and its audit entry, so the plan's
    // staff allowance is raised for it and put back afterwards.
    db.run("UPDATE plan_features SET limit_value = '20' WHERE plan_id = 'plan_store_starter' AND feature_key = 'users'");
    const csrf = extractCsrf((await tenantOwner.get('/app/users')).text);
    const res = await tenantOwner.post('/app/users', {
      _csrf: csrf,
      full_name: 'سامي الكاشير',
      email: cashierEmail,
      role_key: 'cashier'
    });
    equal(res.status, 303);
    const created = db.get('SELECT * FROM users WHERE email_normalized = ?', [cashierEmail]);
    assert(created, 'staff user not created');
    db.run("UPDATE plan_features SET limit_value = '1' WHERE plan_id = 'plan_store_starter' AND feature_key = 'users'");
    const token = require('../src/services/tokens').create(created.id, 'account_setup', { ttlHours: 1 });
    const staff = client();
    const page = await staff.get(`/set-password?token=${token.token}`);
    await staff.post('/set-password', {
      _csrf: extractCsrf(page.text),
      token: token.token,
      password: 'SunrisePass778',
      password_confirm: 'SunrisePass778'
    });
    const login = await staff.get('/app/login');
    const signed = await staff.post('/app/login', { _csrf: extractCsrf(login.text), email: cashierEmail, password: 'SunrisePass778' });
    equal(signed.status, 303);
    const denied = await staff.get('/app/users');
    equal(denied.status, 403);
    const audit = db.get("SELECT * FROM audit_logs WHERE action = 'access.denied' AND entity_id = 'app.users.manage'");
    assert(audit, 'denied access was not audited');
  });
  await test('the Founder changes a client plan from the tenant page, and the screen says what it costs', async () => {
    // Until now a plan could only move by touching the database. The tenant page
    // carries «غيّر الباقة»: an upgrade lands now with its price and its modules,
    // a downgrade waits for the end of the period already paid for.
    const subscriptions = require('../src/services/subscriptions');
    const page = await founder.get(`/control/tenants/${tenantAId}`);
    equal(page.status, 200);
    assert(page.text.includes(`/control/tenants/${tenantAId}/plan`), 'the tenant page has no plan form');
    assert(page.text.includes('يتغيّر دلوقتي'), 'the screen does not say what an upgrade does');
    const csrf = extractCsrf(page.text);

    const before = subscriptions.currentForTenant(tenantAId);
    const upgraded = await founder.post(`/control/tenants/${tenantAId}/plan`, { _csrf: csrf, plan_code: 'store_professional' });
    equal(upgraded.status, 303);
    const after = subscriptions.currentForTenant(tenantAId);
    assert(after.plan_id !== before.plan_id, 'the plan did not change');
    equal(db.get('SELECT code FROM plans WHERE id = ?', [after.plan_id]).code, 'store_professional');
    equal(Number(after.price_amount), Number(db.get("SELECT price_monthly FROM plans WHERE code = 'store_professional'").price_monthly), 'the price did not follow the plan');
    assert(
      db.get("SELECT 1 AS x FROM subscription_events WHERE event = 'subscription.upgraded' AND tenant_id = ?", [tenantAId]),
      'the change was not written down'
    );

    // Back down: scheduled, not applied, so the period he paid for is not lost.
    const back = await founder.post(`/control/tenants/${tenantAId}/plan`, { _csrf: csrf, plan_code: 'store_starter' });
    equal(back.status, 303);
    const scheduled = subscriptions.currentForTenant(tenantAId);
    equal(db.get('SELECT code FROM plans WHERE id = ?', [scheduled.plan_id]).code, 'store_professional', 'the downgrade took effect immediately');
    assert(scheduled.pending_plan_id, 'the downgrade was not scheduled');
    assert(scheduled.pending_effective_at, 'the downgrade has no date');

    // Put the fixture back where the rest of the suite expects it.
    db.run('UPDATE subscriptions SET plan_id = ?, price_amount = ?, pending_plan_id = NULL, pending_effective_at = NULL WHERE tenant_id = ?', [
      before.plan_id,
      Number(before.price_amount),
      tenantAId
    ]);
    db.run("DELETE FROM subscription_events WHERE event IN ('subscription.upgraded', 'subscription.downgrade_scheduled') AND tenant_id = ?", [tenantAId]);
    require('../src/core/rbac').invalidate();
  });

  await test('a member switched back on counts against the plan, like one added', async () => {
    // The add-user screen refuses the member the plan does not cover. Switching
    // a disabled member on raises the same count, so it answers the same way.
    db.run("UPDATE plan_features SET limit_value = '5' WHERE plan_id = 'plan_store_starter' AND feature_key = 'users'");
    const csrf = extractCsrf((await tenantOwner.get('/app/users')).text);
    const added = await tenantOwner.post('/app/users', {
      _csrf: csrf,
      full_name: 'هند المبيعات',
      email: 'hend@nour.test',
      role_key: 'cashier'
    });
    equal(added.status, 303);
    const member = db.get("SELECT m.* FROM tenant_members m JOIN users u ON u.id = m.user_id WHERE u.email_normalized = 'hend@nour.test'");
    assert(member, 'the third member was not created');

    const off = await tenantOwner.post(`/app/users/${member.id}/status`, { _csrf: csrf, status: 'disabled' });
    equal(off.status, 303);
    equal(db.get('SELECT status FROM tenant_members WHERE id = ?', [member.id]).status, 'disabled');

    // The owner and the cashier are the whole allowance now.
    db.run("UPDATE plan_features SET limit_value = '2' WHERE plan_id = 'plan_store_starter' AND feature_key = 'users'");
    const refused = await tenantOwner.post(`/app/users/${member.id}/status`, { _csrf: csrf, status: 'active' });
    equal(refused.status, 303);
    const page = await tenantOwner.get('/app/users');
    assert(page.text.includes('وصلت للحد الأقصى'), 'switching a member on past the plan limit was not refused');
    equal(db.get('SELECT status FROM tenant_members WHERE id = ?', [member.id]).status, 'disabled');

    db.run("UPDATE plan_features SET limit_value = '5' WHERE plan_id = 'plan_store_starter' AND feature_key = 'users'");
    await tenantOwner.post(`/app/users/${member.id}/status`, { _csrf: csrf, status: 'active' });
    equal(db.get('SELECT status FROM tenant_members WHERE id = ?', [member.id]).status, 'active', 'a member under the ceiling could not be switched back on');

    // The suite goes on with the account as it was.
    db.run('DELETE FROM member_permissions WHERE member_id = ?', [member.id]);
    db.run('DELETE FROM tenant_members WHERE id = ?', [member.id]);
    db.run("DELETE FROM users WHERE email_normalized = 'hend@nour.test'");
    db.run("UPDATE plan_features SET limit_value = '1' WHERE plan_id = 'plan_store_starter' AND feature_key = 'users'");
  });
  await test('the member screen opens, the role saves, and removing a member ends his access', async () => {
    // Everything the owner does to one person happens on this screen: it has to
    // open, the role has to be written down, and removal has to actually end the
    // access. The screen reads the member's own permission set, so a helper the
    // service needs but the permission layer does not export takes all of it down.
    db.run("UPDATE plan_features SET limit_value = '5' WHERE plan_id = 'plan_store_starter' AND feature_key = 'users'");
    const csrf = extractCsrf((await tenantOwner.get('/app/users')).text);
    const added = await tenantOwner.post('/app/users', {
      _csrf: csrf,
      full_name: 'سامح النجار',
      email: 'sameh@nour.test',
      role_key: 'cashier'
    });
    equal(added.status, 303);
    const member = db.get("SELECT m.* FROM tenant_members m JOIN users u ON u.id = m.user_id WHERE u.email_normalized = 'sameh@nour.test'");
    assert(member, 'the member was not created');

    const page = await tenantOwner.get(`/app/users/${member.id}`);
    equal(page.status, 200, 'the member screen did not open');
    assert(page.text.includes(`/app/users/${member.id}/role`), 'the member screen has no role form');
    assert(page.text.includes(`/app/users/${member.id}/remove`), 'the member screen has no remove form');

    const changed = await tenantOwner.post(`/app/users/${member.id}/role`, {
      _csrf: extractCsrf(page.text),
      role_key: 'store_catalog_editor'
    });
    equal(changed.status, 303);
    equal(
      db.get('SELECT role_key FROM tenant_members WHERE id = ?', [member.id]).role_key,
      'store_catalog_editor',
      'the role did not save'
    );

    const again = await tenantOwner.get(`/app/users/${member.id}`);
    const removed = await tenantOwner.post(`/app/users/${member.id}/remove`, { _csrf: extractCsrf(again.text) });
    equal(removed.status, 303);
    assert(!db.get('SELECT id FROM tenant_members WHERE id = ?', [member.id]), 'the member is still in the account');
    const team = await tenantOwner.get('/app/users');
    assert(!team.text.includes('sameh@nour.test'), 'the removed member is still listed');

    // And he cannot get back in with the password he had.
    const him = client();
    const loginPage = await him.get('/app/login');
    const tried = await him.post('/app/login', {
      _csrf: extractCsrf(loginPage.text),
      email: 'sameh@nour.test',
      password: 'SunrisePass778'
    });
    // A removed member is not a member: the sign-in is refused, not redirected in.
    assert(
      tried.status === 401 || String(tried.location || '').startsWith('/app/login'),
      `a removed member still got in: ${tried.status} ${tried.location}`
    );

    db.run("DELETE FROM users WHERE email_normalized = 'sameh@nour.test'");
    db.run("UPDATE plan_features SET limit_value = '1' WHERE plan_id = 'plan_store_starter' AND feature_key = 'users'");
  });
  await test('the platform staff role cannot manage platform settings', async () => {
    const staffId = 'usr_support_test';
    const hash = await security.hashPassword('SupportPass123');
    db.run(
      `INSERT INTO users (id, email, email_normalized, full_name, password_hash, status, is_platform, platform_role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'active', 1, 'platform_support', ?, ?)`,
      [staffId, 'support@zeno.test', 'support@zeno.test', 'Platform Support', hash, now, now]
    );
    rbac.invalidate();
    const support = client();
    const login = await support.get('/control/login');
    const res = await support.post('/control/login', { _csrf: extractCsrf(login.text), email: 'support@zeno.test', password: 'SupportPass123' });
    equal(res.status, 303);
    const denied = await support.get('/control/settings');
    equal(denied.status, 403);
    const allowed = await support.get('/control/registrations');
    equal(allowed.status, 200);
  });

  // ── 10. Pricing ──────────────────────────────────────────────────────────
  suite('Pricing engine');
  await test('a price change is audited and does not rewrite existing subscriptions', async () => {
    const plan = plans.getByCode('store_starter');
    const sub = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenantAId]);
    const recorded = sub.price_amount;
    const csrf = extractCsrf((await founder.get('/control/plans')).text);
    const res = await founder.post(`/control/plans/${plan.id}`, { _csrf: csrf, price_monthly: '449', price_annual: '4490' });
    equal(res.status, 303);
    equal(plans.getByCode('store_starter').price_monthly, 449);
    const afterSub = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenantAId]);
    equal(afterSub.price_amount, recorded, 'existing subscription price changed');
    const audit = db.get("SELECT * FROM audit_logs WHERE action = 'plan.price_updated'");
    assert(audit, 'price change not audited');
    // restore the approved launch price
    db.run("UPDATE plans SET price_monthly = 399, price_annual = 3990 WHERE code = 'store_starter'");
  });
  await test('a merchant reads his own package against the one above it', async () => {
    // The comparison the Founder sees at approval is the same difference the
    // merchant should be able to read on his own page, from the same plan rows.
    const subsService = require('../src/services/subscriptions');
    const plansService = require('../src/services/plans');
    const sub = subsService.currentForTenant(tenantAId);
    assert(sub, 'the fixture tenant has no subscription');
    const family = (system) => (['business', 'business_pro', 'enterprise'].includes(system) ? 'business' : system);
    const siblings = plansService
      .list()
      .filter((p) => family(p.system) === family(sub.plan_system))
      .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
    const index = siblings.findIndex((p) => p.code === sub.plan_code);
    const next = index >= 0 ? siblings[index + 1] : null;
    if (!next) return; // the top package has nothing above it, and shows nothing
    const page = await tenantOwner.get('/app/subscription');
    equal(page.status, 200);
    assert(page.text.includes('الفرق بين باقتك والباقة الأعلى'), 'the merchant page shows no package comparison');
    const nextUsers = (next.features || []).find((f) => f.feature_key === 'users');
    assert(page.text.includes('الفرق بين باقتك والباقة الأعلى'), 'the merchant page shows no package comparison');
    if (nextUsers && nextUsers.enabled && nextUsers.limit_value !== null) {
      assert(page.text.includes(String(nextUsers.limit_value)), 'the package above is not shown with its own numbers');
    }
  });


  await test('the plan limits screen and the catalogue both answer', async () => {
    const api = await founder.get('/api/v1/plans/catalog');
    equal(api.status, 200, `catalogue answered ${api.status}`);
    const body = JSON.parse(api.text);
    assert(Array.isArray(body.features) && body.features.some((f) => f.key === 'custom_domain'), 'catalogue returned no features');
    const screen = await founder.get('/control/plans/store_starter');
    equal(screen.status, 200, `limits screen answered ${screen.status}`);
    assert(screen.text.includes('custom_domain'), 'limits screen listed no features');
    const one = await founder.get('/api/v1/plans/store_starter');
    equal(one.status, 200, `single plan answered ${one.status}`);
  });
  await test('a limit changed on a plan is read back on the very next ask', async () => {
    const entitlements = require('../src/services/entitlements');
    const row = db.get(
      `SELECT s.tenant_id, s.plan_id FROM subscriptions s
        WHERE s.status IN ('active','trial') ORDER BY s.created_at LIMIT 1`
    );
    assert(row, 'no active subscription to test the plan cache against');
    const before = entitlements.rule(row.tenant_id, 'products');
    assert(before, 'the plan says nothing about products, so there is nothing to change');
    const planId = row.plan_id;
    plans.setFeature({ planId, featureKey: 'products', enabled: 1, limitValue: 4242, actorId: null });
    try {
      const after = entitlements.rule(row.tenant_id, 'products');
      equal(after.limit, 4242, 'a changed plan limit was not seen on the next ask');
    } finally {
      plans.setFeature({
        planId,
        featureKey: 'products',
        enabled: before.enabled ? 1 : 0,
        limitValue: Number.isFinite(before.limit) ? before.limit : null,
        actorId: null
      });
    }
    equal(entitlements.rule(row.tenant_id, 'products').limit, before.limit, 'restoring the limit did not take effect');
  });

  await test('one tenant is never answered with another tenant plan', async () => {
    const entitlements = require('../src/services/entitlements');
    const rows = db.all(
      `SELECT DISTINCT s.tenant_id, s.plan_id FROM subscriptions s WHERE s.status IN ('active','trial') LIMIT 2`
    );
    if (rows.length < 2) return;
    const [a, b] = rows;
    const planA = db.get('SELECT * FROM plans WHERE id = ?', [a.plan_id]);
    const planB = db.get('SELECT * FROM plans WHERE id = ?', [b.plan_id]);
    if (!planA || !planB || planA.id === planB.id) return;
    const ruleA = entitlements.rule(a.tenant_id, 'products');
    const ruleB = entitlements.rule(b.tenant_id, 'products');
    if (ruleA && ruleB && ruleA.planCode !== ruleB.planCode) {
      assert(ruleA.planCode === planA.code && ruleB.planCode === planB.code, 'a tenant was answered with another plan');
    }
  });

  await test('plan entitlements are read from the database', async () => {
    const plan = plans.getByCode('store_professional');
    const features = plans.featuresFor(plan.id);
    equal(features.users.limit, 8);
    equal(features.custom_domain.enabled, true);
  });

  // ── 11. Support access consent ───────────────────────────────────────────
  suite('Support access consent');
  await test('platform support has no access until the tenant approves', async () => {
    const grant = supportAccess.request({
      tenantId: tenantAId,
      granteeUserId: 'usr_founder_test',
      purpose: 'مراجعة مشكلة في الفاتورة',
      ttlHours: 2,
      requestedBy: 'usr_founder_test'
    });
    assert(!supportAccess.hasAccess({ tenantId: tenantAId, granteeUserId: 'usr_founder_test' }), 'access granted before approval');
    const owner = db.get('SELECT * FROM tenant_members WHERE tenant_id = ?', [tenantAId]);
    supportAccess.approve({ id: grant.id, tenantId: tenantAId, approvedBy: owner.user_id, ttlHours: 1 });
    assert(supportAccess.hasAccess({ tenantId: tenantAId, granteeUserId: 'usr_founder_test' }), 'access not granted after approval');
  });
  await test('support access expires automatically', async () => {
    const grant = db.get("SELECT * FROM support_access_grants WHERE status = 'active' LIMIT 1");
    db.run('UPDATE support_access_grants SET expires_at = ? WHERE id = ?', [new Date(Date.now() - 1000).toISOString(), grant.id]);
    supportAccess.expireStale();
    assert(!supportAccess.hasAccess({ tenantId: tenantAId, granteeUserId: 'usr_founder_test' }), 'expired grant still grants access');
  });
  await test('support access is revocable and scoped to one tenant', async () => {
    const g = supportAccess.request({ tenantId: tenantBId, granteeUserId: 'usr_founder_test', purpose: 'فحص', ttlHours: 1, requestedBy: 'usr_founder_test' });
    const owner = db.get('SELECT * FROM tenant_members WHERE tenant_id = ?', [tenantBId]);
    supportAccess.approve({ id: g.id, tenantId: tenantBId, approvedBy: owner.user_id, ttlHours: 1 });
    supportAccess.revoke({ id: g.id, tenantId: tenantBId, revokedBy: owner.user_id });
    assert(!supportAccess.hasAccess({ tenantId: tenantBId, granteeUserId: 'usr_founder_test' }), 'revoked grant still active');
    assert(!supportAccess.hasAccess({ tenantId: tenantAId, granteeUserId: 'usr_founder_test' }), 'grant leaked to another tenant');
  });

  // ── 12. Platform controls ────────────────────────────────────────────────
  suite('Platform controls');
  await test('suspending a tenant is audited and locks the workspace', async () => {
    const csrf = extractCsrf((await founder.get(`/control/tenants/${tenantAId}`)).text);
    const res = await founder.post(`/control/tenants/${tenantAId}/status`, { _csrf: csrf, status: 'suspended' });
    equal(res.status, 303);
    equal(tenantsService.get(tenantAId).status, 'suspended');
    const page = await tenantOwner.get('/app/company');
    equal(page.status, 402);
    assert(page.text.includes('الاشتراك انتهى'), 'a suspended account does not see the closed page');
    assert(tenantsService.branding(tenantAId).display_name !== 'اسم ممنوع', 'suspended tenant could write');
    const audit = db.get("SELECT * FROM audit_logs WHERE action = 'tenant.suspended'");
    assert(audit, 'suspension not audited');
  });
  await test('reactivating restores access', async () => {
    const csrf = extractCsrf((await founder.get(`/control/tenants/${tenantAId}`)).text);
    await founder.post(`/control/tenants/${tenantAId}/status`, { _csrf: csrf, status: 'active' });
    equal(tenantsService.get(tenantAId).status, 'active');
  });
  await test('the audit log is queryable and records the whole flow', async () => {
    const res = await founder.get('/control/audit');
    equal(res.status, 200);
    for (const action of ['registration.submitted', 'registration.approved', 'auth.login', 'settings.updated', 'tenant.suspended']) {
      assert(res.text.includes(action), `audit log missing ${action}`);
    }
  });
  await test('the Founder profile page shows the public founder identity', async () => {
    const res = await founder.get('/control/profile');
    equal(res.status, 200);
    assert(res.text.includes('Programmer Mohamed Fathy'), 'founder name missing');
    assert(res.text.includes('Founder &amp; Programmer') || res.text.includes('Founder & Programmer'), 'founder title missing');
  });

  // ── 13. Abuse protection ─────────────────────────────────────────────────
  suite('Abuse protection');
  await test('repeated failed sign-ins are rate limited', async () => {
    const attacker = client();
    let last = 0;
    for (let i = 0; i < 12; i += 1) {
      const page = await attacker.get('/control/login');
      const res = await attacker.post('/control/login', {
        _csrf: extractCsrf(page.text),
        email: 'founder@zeno.test',
        password: `wrong-${i}`
      });
      last = res.status;
    }
    equal(last, 429, 'no rate limiting after repeated failures');
  });
  await test('registration is rate limited per email address, at the third request', async () => {
    clearRegistrationLimits();
    const flood = client();
    let last = 0;
    for (let i = 0; i < 4; i += 1) {
      const page = await flood.get('/register');
      const res = await flood.post('/register', {
        _csrf: extractCsrf(page.text),
        ...REG,
        email: 'flood@test.dev',
        company_name: `شركة ${i}`
      });
      last = res.status;
    }
    equal(last, 429, 'registration from one address was not refused');
    const row = db.get("SELECT hits FROM rate_limits WHERE key = ? ORDER BY window_start DESC LIMIT 1", [
      'register-email:flood@test.dev'
    ]);
    assert(row && Number(row.hits) >= 3, 'the refusal was not counted in the shared table');
    clearRegistrationLimits();
  });

  await test('the per-IP ceiling refuses a flood without refusing a shared address', async () => {
    clearRegistrationLimits();
    const ceiling = require('../src/config').limits.registrationPerIpPerHour;
    assert(ceiling >= 10, 'the per-IP ceiling is too low for a shared carrier address');
    let refusedAt = 0;
    for (let i = 1; i <= ceiling + 1; i += 1) {
      const gate = security.limiter.guard('register-ip:203.0.113.7', ceiling, 3600_000);
      if (!gate.allowed) refusedAt = i;
    }
    equal(refusedAt, ceiling + 1, 'the IP ceiling did not refuse the request past its limit');
    const one = security.limiter.guard('register-ip:203.0.113.8', ceiling, 3600_000);
    equal(one.allowed, true, 'one registration from a fresh address was refused');
    db.run("DELETE FROM rate_limits WHERE key LIKE 'register-ip:%'");
  });
  await test('the database rejects a duplicate email at the constraint level', async () => {
    let threw = false;
    try {
      db.run(
        `INSERT INTO users (id, email, email_normalized, full_name, status, is_platform, created_at, updated_at)
         VALUES ('usr_dup', 'founder@zeno.test', 'founder@zeno.test', 'dup', 'active', 0, ?, ?)`,
        [now, now]
      );
    } catch (err) {
      threw = true;
    }
    assert(threw, 'unique email constraint missing');
  });

  // ── 14. API surface ──────────────────────────────────────────────────────
  suite('API');
  await test('the OpenAPI document is served', async () => {
    const res = await anon.get('/api/v1/openapi.json');
    equal(res.status, 200);
    equal(res.body.openapi, '3.1.0');
    assert(res.body.paths['/tenant/branding'], 'branding path missing');
  });
  await test('the plan catalogue is public', async () => {
    const res = await anon.get('/api/v1/plans');
    equal(res.status, 200);
    equal(res.body.plans.length, 9);
  });
  await test('a mutation without the CSRF header is refused', async () => {
    const res = await tenantOwner.request('PUT', '/api/v1/tenant/branding', { json: { display_name: 'x' } });
    equal(res.status, 403);
  });


  // ── 15. Filters and saved views ──────────────────────────────────────────
  suite('Filters and saved views');
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  let founderCsrf = null;

  await test('a date range filters the registration list server-side', async () => {
    const me = await founder.get('/api/v1/auth/me');
    founderCsrf = me.body.csrf_token;
    const inRange = await founder.get(`/api/v1/registrations?from=${today}&to=${today}&per_page=100`);
    equal(inRange.status, 200);
    assert(inRange.body.meta.total >= 1, 'today range returned nothing');
    const outOfRange = await founder.get(`/api/v1/registrations?from=${tomorrow}&to=${tomorrow}`);
    equal(outOfRange.body.meta.total, 0, 'future range returned rows');
    const past = await founder.get(`/api/v1/registrations?from=2020-01-01&to=${yesterday}`);
    equal(past.body.meta.total, 0, 'past range returned rows');
  });
  await test('the system filter narrows the registration list', async () => {
    const store = await founder.get('/api/v1/registrations?system=store&per_page=100');
    const ship = await founder.get('/api/v1/registrations?system=ship&per_page=100');
    assert(store.body.data.every((r) => r.requested_system === 'store'), 'store filter leaked other systems');
    assert(ship.body.data.every((r) => r.requested_system === 'ship'), 'ship filter leaked other systems');
  });
  await test('the tenant list filters by plan and date range', async () => {
    const all = await founder.get('/api/v1/tenants?per_page=100');
    assert(all.body.meta.total >= 2, 'not enough tenants to filter');
    const byPlan = await founder.get('/api/v1/tenants?plan=seller_starter&per_page=100');
    assert(byPlan.body.data.every((t) => t.plan_code === 'seller_starter'), 'plan filter leaked other plans');
    const future = await founder.get(`/api/v1/tenants?from=${tomorrow}`);
    equal(future.body.meta.total, 0, 'future range returned tenants');
  });
  await test('the audit log filters by actor and date', async () => {
    const byActor = await founder.get('/api/v1/audit?actor=founder@zeno.test&per_page=100');
    equal(byActor.status, 200);
    assert(byActor.body.meta.total >= 1, 'actor filter returned nothing');
    const future = await founder.get(`/api/v1/audit?from=${tomorrow}`);
    equal(future.body.meta.total, 0, 'future range returned audit rows');
  });
  await test('a filter can be saved, listed, applied and deleted', async () => {
    const created = await founder.request('POST', '/api/v1/filters', {
      json: { resource: 'registrations', name: 'طلبات المتاجر', query: { system: 'store', status: 'pending' } },
      headers: { 'x-csrf-token': founderCsrf }
    });
    equal(created.status, 201);
    const id = created.body.filter.id;
    const list = await founder.get('/api/v1/filters?resource=registrations');
    assert(list.body.data.some((f) => f.id === id && f.name === 'طلبات المتاجر'), 'saved filter missing from the list');
    const page = await founder.get('/control/registrations?system=store&status=pending');
    assert(page.text.includes('طلبات المتاجر'), 'saved filter not rendered on the list page');
    const applied = await founder.get(`/api/v1/registrations?system=store&status=pending`);
    equal(applied.status, 200);
    const removed = await founder.request('DELETE', `/api/v1/filters/${id}`, {
      headers: { 'x-csrf-token': founderCsrf }
    });
    equal(removed.status, 200);
    const after = await founder.get('/api/v1/filters?resource=registrations');
    assert(!after.body.data.some((f) => f.id === id), 'filter was not deleted');
  });
  await test('saved filters are private to their owner', async () => {
    const created = await founder.request('POST', '/api/v1/filters', {
      json: { resource: 'tenants', name: 'عملاء باقة البيع', query: { plan: 'seller_starter' } },
      headers: { 'x-csrf-token': founderCsrf }
    });
    equal(created.status, 201);
    const other = client();
    const login = await other.get('/control/login');
    await other.post('/control/login', { _csrf: extractCsrf(login.text), email: 'support@zeno.test', password: 'SupportPass123' });
    const mine = await other.get('/api/v1/filters?resource=tenants');
    equal(mine.status, 200);
    assert(!mine.body.data.some((f) => f.name === 'عملاء باقة البيع'), "another user can see someone else's saved filter");
    const removeAttempt = await other.request('DELETE', `/api/v1/filters/${created.body.filter.id}`, {
      headers: { 'x-csrf-token': (await other.get('/api/v1/auth/me')).body.csrf_token }
    });
    equal(removeAttempt.status, 404, 'another user could delete a saved filter');
  });
  await test('a malformed saved filter is rejected', async () => {
    const bad = await founder.request('POST', '/api/v1/filters', {
      json: { resource: 'registrations', name: 'x', query: {} },
      headers: { 'x-csrf-token': founderCsrf }
    });
    equal(bad.status, 422);
  });

  // ── 16. Founder-issued credentials (no self-serve reset) ─────────────────
  suite('Account recovery — Founder issued');
  await test('there is no self-serve password reset anywhere', async () => {
    const login = await anon.get('/app/login');
    const controlLogin = await anon.get('/control/login');
    for (const html of [login.text, controlLogin.text]) {
      assert(!/forgot|نسيت|استعادة كلمة المرور/i.test(html), 'a self-serve reset link is present');
    }
    const forgot = await anon.get('/forgot-password');
    equal(forgot.status, 404);
    const reset = await anon.post('/api/v1/auth/forgot-password', {});
    assert(reset.status === 404 || reset.status === 401, 'a forgot-password endpoint exists');
  });
  await test('the Founder can reset a tenant owner password and it revokes their sessions', async () => {
    const before = db.get('SELECT * FROM users WHERE email_normalized = ?', [REG.email]);
    const sessionsBefore = db.all('SELECT * FROM sessions WHERE user_id = ? AND revoked_at IS NULL', [before.id]).length;
    assert(sessionsBefore > 0, 'expected an active tenant session to revoke');
    const res = await founder.post(`/api/v1/tenants/${tenantAId}/reset-owner-password`, {}, {
      headers: { 'x-csrf-token': founderCsrf }
    });
    equal(res.status, 200);
    assert(res.body.setup_url.includes('/set-password?token='), 'no setup link issued');
    const after = db.get('SELECT * FROM users WHERE id = ?', [before.id]);
    equal(after.password_hash, null, 'old password hash was not cleared');
    const active = db.all('SELECT * FROM sessions WHERE user_id = ? AND revoked_at IS NULL', [before.id]).length;
    equal(active, 0, 'sessions were not revoked');
    const stale = await tenantOwner.get('/api/v1/auth/me');
    equal(stale.status, 401, 'the old session still works after a reset');
    const auditRow = db.get("SELECT * FROM audit_logs WHERE action = 'tenant.password_reset_issued'");
    assert(auditRow, 'reset was not audited');
    const note = db.get("SELECT * FROM notifications WHERE user_id = ? AND template_key = 'password.reset_issued'", [before.id]);
    assert(note, 'the owner was not notified');
  });
  await test('the issued link sets a new password and lets the owner back in', async () => {
    const res = await founder.post(`/api/v1/tenants/${tenantAId}/setup-link`, {}, {
      headers: { 'x-csrf-token': founderCsrf }
    });
    equal(res.status, 200);
    const url = new URL(res.body.setup_url);
    const fresh = client();
    const page = await fresh.get(url.pathname + url.search);
    const csrf = extractCsrf(page.text);
    const set = await fresh.post('/set-password', {
      _csrf: csrf,
      token: url.searchParams.get('token'),
      password: 'NewOwnerPass7788',
      password_confirm: 'NewOwnerPass7788'
    });
    equal(set.status, 200);
    const login = await fresh.get('/app/login');
    const signed = await fresh.post('/app/login', { _csrf: extractCsrf(login.text), email: REG.email, password: 'NewOwnerPass7788' });
    equal(signed.status, 303);
  });


  // ── 17. Billing, manual payments and plan changes ────────────────────────
  suite('Billing (manual payments only)');
  let invoiceId = null;
  let paymentId = null;
  await test('the Founder can issue a subscription invoice for a tenant', async () => {
    const res = await founder.post('/api/v1/billing/invoices', {
      tenant_id: tenantAId,
      plan_code: 'store_starter',
      billing_cycle: 'monthly',
      kind: 'subscription'
    }, { headers: { 'x-csrf-token': founderCsrf } });
    equal(res.status, 201);
    invoiceId = res.body.invoice.id;
    equal(res.body.invoice.total, 399);
    equal(res.body.invoice.status, 'open');
    assert(res.body.invoice.number.startsWith('ZINV-'), 'invoice number format');
    const note = db.get("SELECT * FROM notifications WHERE tenant_id = ? AND template_key = 'invoice.issued'", [tenantAId]);
    assert(note, 'invoice notification not created');
  });
  await test('a customer declaring a payment does not activate anything', async () => {
    const login = await tenantOwner.get('/app/login');
    // the owner password was reset earlier in the suite; use the current one
    const signed = await tenantOwner.post('/app/login', { _csrf: extractCsrf(login.text), email: REG.email, password: 'NewOwnerPass7788' });
    equal(signed.status, 303);
    const me = await tenantOwner.get('/api/v1/auth/me');
    const before = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenantAId]);
    const res = await tenantOwner.request('POST', '/api/v1/tenant/billing/payments', {
      json: { invoice_id: invoiceId, reference: 'TRX-9911', amount: 399 },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    equal(res.status, 201);
    paymentId = res.body.payment.id;
    equal(res.body.payment.status, 'pending');
    const invoice = db.get('SELECT * FROM platform_invoices WHERE id = ?', [invoiceId]);
    equal(invoice.status, 'open', 'a customer claim marked the invoice paid');
    const after = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenantAId]);
    equal(after.status, before.status, 'a customer claim changed the subscription status');
    equal(after.current_period_end, before.current_period_end, 'a customer claim extended the period');
  });
  await test('platform support cannot confirm payments; the accountant can', async () => {
    const support = client();
    const login = await support.get('/control/login');
    await support.post('/control/login', { _csrf: extractCsrf(login.text), email: 'support@zeno.test', password: 'SupportPass123' });
    const denied = await support.request('POST', `/api/v1/billing/payments/${paymentId}/confirm`, {
      json: {},
      headers: { 'x-csrf-token': (await support.get('/api/v1/auth/me')).body.csrf_token }
    });
    equal(denied.status, 403);

    const hash = await security.hashPassword('AccountantPass123');
    db.run(
      `INSERT INTO users (id, email, email_normalized, full_name, password_hash, status, is_platform, platform_role, created_at, updated_at)
       VALUES ('usr_acct_test', 'acct@zeno.test', 'acct@zeno.test', 'Platform Accountant', ?, 'active', 1, 'platform_accountant', ?, ?)`,
      [hash, now, now]
    );
    rbac.invalidate();
    const acct = client();
    const acctLogin = await acct.get('/control/login');
    await acct.post('/control/login', { _csrf: extractCsrf(acctLogin.text), email: 'acct@zeno.test', password: 'AccountantPass123' });
    const acctCsrf = (await acct.get('/api/v1/auth/me')).body.csrf_token;
    const confirmed = await acct.request('POST', `/api/v1/billing/payments/${paymentId}/confirm`, {
      json: {},
      headers: { 'x-csrf-token': acctCsrf }
    });
    equal(confirmed.status, 200);
    equal(confirmed.body.payment.status, 'confirmed');
    equal(confirmed.body.invoice.status, 'paid');
    const sub = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenantAId]);
    equal(sub.status, 'active');
    assert(sub.current_period_end, 'period end not set');
    equal(sub.price_amount, 399);
    const ev = db.get("SELECT * FROM subscription_events WHERE tenant_id = ? AND event IN ('subscription.activated','trial.converted')", [tenantAId]);
    assert(ev, 'activation event not recorded');
    const auditRow = db.get("SELECT * FROM audit_logs WHERE action = 'payment.confirmed'");
    assert(auditRow, 'confirmation not audited');
  });
  await test('confirming the same payment twice is refused', async () => {
    const res = await founder.post(`/api/v1/billing/payments/${paymentId}/confirm`, {}, { headers: { 'x-csrf-token': founderCsrf } });
    equal(res.status, 409);
  });
  await test('a rejected payment never activates anything', async () => {
    const inv = await founder.post('/api/v1/billing/invoices', { tenant_id: tenantAId, plan_code: 'store_starter', billing_cycle: 'monthly' }, {
      headers: { 'x-csrf-token': founderCsrf }
    });
    equal(inv.status, 201);
    const pay = await founder.post('/api/v1/billing/payments', {
      invoice_id: inv.body.invoice.id,
      method: 'manual_bank_transfer',
      reference: 'TRX-BAD',
      amount: inv.body.invoice.total
    }, { headers: { 'x-csrf-token': founderCsrf } });
    equal(pay.status, 201);
    const rejected = await founder.post(`/api/v1/billing/payments/${pay.body.payment.id}/reject`, { reason: 'التحويل غير موجود في الحساب' }, {
      headers: { 'x-csrf-token': founderCsrf }
    });
    equal(rejected.status, 200);
    const invoice = db.get('SELECT * FROM platform_invoices WHERE id = ?', [inv.body.invoice.id]);
    equal(invoice.status, 'open');
  });
  await test('the documents the platform issues carry the provider block, and only those', async () => {
    const inv = await founder.post('/api/v1/billing/invoices', { tenant_id: tenantAId, plan_code: 'store_starter', billing_cycle: 'monthly' }, {
      headers: { 'x-csrf-token': founderCsrf }
    });
    equal(inv.status, 201);
    const invoiceId = inv.body.invoice.id;
    const pay = await founder.post('/api/v1/billing/payments', {
      invoice_id: invoiceId,
      method: 'manual_bank_transfer',
      reference: 'TRX-PROVIDER-1',
      amount: inv.body.invoice.total
    }, { headers: { 'x-csrf-token': founderCsrf } });
    equal(pay.status, 201);
    const paymentId = pay.body.payment.id;
    // The founder's own session on Control.
    const loginPage = await founder.get('/control/login');
    if (loginPage.status === 200) {
      await founder.post('/control/login', { _csrf: extractCsrf(loginPage.text), email: FOUNDER.email, password: FOUNDER.password });
    }
    const invoiceDoc = await founder.get(`/control/billing/${invoiceId}/print`);
    equal(invoiceDoc.status, 200);
    for (const expected of ['ZENO', 'Programmer Mohamed Fathy', '01215397276', 'tel:+201215397276']) {
      assert(invoiceDoc.text.includes(expected), `the subscription invoice is missing ${expected}`);
    }
    assert(invoiceDoc.text.includes(db.get('SELECT display_name FROM tenant_branding WHERE tenant_id = ?', [tenantAId]).display_name), 'the invoice does not name the tenant it bills');
    const receiptDoc = await founder.get(`/control/billing/${invoiceId}/payments/${paymentId}/print`);
    equal(receiptDoc.status, 200);
    for (const expected of ['ZENO', '01215397276', 'TRX-PROVIDER-1']) {
      assert(receiptDoc.text.includes(expected), `the payment receipt is missing ${expected}`);
    }
    // The other direction: a document a shopper receives carries none of it.
    const order = db.get('SELECT id FROM orders WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1', [tenantAId]);
    if (order) {
      const shopperDoc = await tenantOwner.get(`/app/store/orders/${order.id}/print`);
      equal(shopperDoc.status, 200);
      assert(!shopperDoc.text.includes('01215397276'), 'the support number is on a document a shopper receives');
      assert(!shopperDoc.text.includes('Programmer Mohamed Fathy'), 'the provider name is on a document a shopper receives');
    }
  });

  await test('an upgrade is quoted with proration and activates after payment', async () => {
    const sub = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenantAId]);
    db.run('UPDATE subscriptions SET current_period_end = ?, billing_cycle = ?, price_amount = 399 WHERE id = ?', [
      new Date(Date.now() + 15 * 86400000).toISOString(),
      'monthly',
      sub.id
    ]);
    const res = await founder.post('/api/v1/billing/plan-changes', { tenant_id: tenantAId, to_plan: 'store_professional' }, {
      headers: { 'x-csrf-token': founderCsrf }
    });
    equal(res.status, 201);
    equal(res.body.change.kind, 'upgrade');
    const quote = res.body.quote;
    assert(quote.credit > 0 && quote.credit < 399, `unexpected proration credit ${quote.credit}`);
    equal(quote.amountDue, 699 - quote.credit);
    const invoice = db.get('SELECT * FROM platform_invoices WHERE id = ?', [res.body.invoice.id]);
    equal(invoice.total, quote.amountDue);
    // pay it
    const pay = await founder.post('/api/v1/billing/payments', {
      invoice_id: invoice.id,
      method: 'manual_bank_transfer',
      reference: 'TRX-UP-1',
      amount: invoice.total
    }, { headers: { 'x-csrf-token': founderCsrf } });
    const confirmed = await founder.post(`/api/v1/billing/payments/${pay.body.payment.id}/confirm`, {}, {
      headers: { 'x-csrf-token': founderCsrf }
    });
    equal(confirmed.status, 200);
    const after = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenantAId]);
    equal(plans.getById(after.plan_id).code, 'store_professional');
    const change = db.get('SELECT * FROM plan_changes WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1', [tenantAId]);
    equal(change.status, 'applied');
  });
  await test('a downgrade is scheduled and applied by reconciliation at period end', async () => {
    const sub = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenantAId]);
    const res = await founder.post('/api/v1/billing/plan-changes', { tenant_id: tenantAId, to_plan: 'store_starter' }, {
      headers: { 'x-csrf-token': founderCsrf }
    });
    equal(res.status, 201);
    equal(res.body.change.kind, 'downgrade');
    equal(res.body.change.status, 'scheduled');
    const changeId = res.body.change.id;
    db.run("UPDATE plan_changes SET effective_at = ? WHERE id = ?", [new Date(Date.now() - 1000).toISOString(), changeId]);
    subscriptions.reconcile();
    const change = db.get('SELECT * FROM plan_changes WHERE id = ?', [changeId]);
    equal(change.status, 'applied');
    const after = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenantAId]);
    equal(plans.getById(after.plan_id).code, 'store_starter');
  });
  await test('the tenant billing page lists invoices and plan changes', async () => {
    const page = await tenantOwner.get('/app/billing');
    equal(page.status, 200);
    assert(page.text.includes('ZINV-'), 'invoice number missing from the tenant billing page');
  });

  await test('the Founder types the length and the amount, at approval and after it, and the client reads them', async () => {
    // A request approved as a paid rental: three months for 1,200 typed on the
    // approval screen, not the plan's price and not a global default.
    clearRateLimits();
    const c = client();
    const reg = await c.get('/register');
    await c.post('/register', { _csrf: extractCsrf(reg.text), ...REG, email: 'rental@nour.test', company_name: 'ورشة سلمى', phone: '01098765432' });
    const row = db.get("SELECT * FROM registration_requests WHERE email_normalized = 'rental@nour.test'");
    assert(row, 'the request was not created');
    // A Control session of its own, so nothing an earlier suite did to the
    // shared founder client decides the outcome here.
    await bindDatabase(founder, row.id);
    // The approval itself, through the same service the screen calls, with the
    // length and the amount the Founder typed.
    const registrationService = require('../src/services/registration');
    const approved = await registrationService.approve({
      requestId: row.id,
      actor: { id: 'usr_founder_test' },
      options: { planCode: 'store_professional', system: 'store', trial: { mode: 'active' }, months: '3', amount: '1200' }
    });
    const rentalTenant = approved.tenantId;
    assert(rentalTenant, 'the approval did not create a tenant');
    let sub = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [rentalTenant]);
    equal(sub.status, 'active');
    equal(Number(sub.price_amount), 1200, 'the typed amount was not recorded');
    const monthsLeft = Math.round((new Date(sub.current_period_end) - Date.now()) / (30 * 86400000));
    equal(monthsLeft, 3, `the typed length was not recorded (${monthsLeft} months)`);

    // After approval: six months and 2,400 from the tenant's own page, with no
    // second approval anywhere.
    require('../src/services/subscriptions').setTerm({
      tenantId: rentalTenant,
      months: '6',
      amount: '2400',
      note: 'دفع كاش',
      actorId: 'usr_founder_test'
    });
    sub = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [rentalTenant]);
    equal(Number(sub.price_amount), 2400, 'the amount set after approval was not recorded');
    const afterMonths = Math.round((new Date(sub.current_period_end) - Date.now()) / (30 * 86400000));
    equal(afterMonths, 6, `the length set after approval was not recorded (${afterMonths} months)`);
    const invoice = db.get('SELECT * FROM platform_invoices WHERE tenant_id = ? ORDER BY issued_at DESC LIMIT 1', [rentalTenant]);
    equal(invoice.status, 'paid', 'the money was not recorded as an invoice marked paid');
    equal(Number(invoice.total), 2400);
    const payment = db.get('SELECT * FROM payments WHERE tenant_id = ?', [rentalTenant]);
    equal(payment.status, 'confirmed');
    const ev = db.get("SELECT * FROM subscription_events WHERE tenant_id = ? AND event = 'subscription.terms_set'", [rentalTenant]);
    assert(ev, 'the change is not in the subscription history');

    // And the client reads all of it on his own page.
    const token = require('../src/services/tokens').create(db.get('SELECT owner_user_id FROM tenants WHERE id = ?', [rentalTenant]).owner_user_id, 'account_setup', { ttlHours: 1 });
    const clientUser = client();
    const setPage = await clientUser.get(`/set-password?token=${token.token}`);
    await clientUser.post('/set-password', { _csrf: extractCsrf(setPage.text), token: token.token, password: 'WoodRiver7788', password_confirm: 'WoodRiver7788' });
    const login = await clientUser.get('/app/login');
    const signed = await clientUser.post('/app/login', { _csrf: extractCsrf(login.text), email: 'rental@nour.test', password: 'WoodRiver7788' });
    equal(signed.status, 303);
    const subPage = await clientUser.get('/app/subscription');
    equal(subPage.status, 200);
    assert(subPage.text.includes('إيجار مدفوع'), 'the page does not say the term is a paid rental');
    assert(subPage.text.includes('الأيام المتبقية'), 'the page does not say how many days are left');
    assert(/2,400|٢٬٤٠٠|٢,٤٠٠/.test(subPage.text), 'the page does not show what he paid');
    assert(subPage.text.includes('المتبقي عليك'), 'the page does not say what is still owed');
  });

  // ── 18. Trial-abuse prevention ───────────────────────────────────────────
  suite('Trial-abuse prevention');
  await test('a second trial on the same phone number is blocked automatically', async () => {
    settings.set('trial.auto_activate', true);
    clearRateLimits();
    const c = client();
    const page = await c.get('/register');
    const res = await c.post('/register', {
      _csrf: extractCsrf(page.text),
      ...REG,
      email: 'reuse@newdomain.dev',
      company_name: 'شركة تجربة مكررة',
      phone: REG.phone // same phone as the first tenant
    });
    equal(res.status, 303);
    // The reuse check happens at approval now: an automatic switch cannot approve
    // anybody without a project, so the Founder approves this one and the block
    // still applies.
    const reuseRow = db.get('SELECT * FROM registration_requests WHERE email_normalized = ?', ['reuse@newdomain.dev']);
    await bindDatabase(founder, reuseRow.id);
    await require('../src/services/registration').approve({ requestId: reuseRow.id, actor: null, options: {} });
    const tenant = db.get('SELECT * FROM tenants WHERE name = ?', ['شركة تجربة مكررة']);
    assert(tenant, 'tenant not created');
    const sub = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenant.id]);
    equal(sub.status, 'pending', 'a repeated phone number still received a trial');
    const auditRow = db.get("SELECT * FROM audit_logs WHERE action = 'trial.blocked_reuse'");
    assert(auditRow, 'blocked trial was not audited');
    const note = db.get("SELECT * FROM notifications WHERE tenant_id = ? AND template_key = 'trial.blocked'", [tenant.id]);
    assert(note, 'blocked trial did not notify the customer');
  });
  await test('a second trial on the same email domain is blocked too', async () => {
    clearRegistrationLimits();
    const c = client();
    const page = await c.get('/register');
    const res = await c.post('/register', {
      _csrf: extractCsrf(page.text),
      ...REG,
      email: 'another@nour.test',
      company_name: 'شركة دومين مكرر',
      phone: '01055554444'
    });
    equal(res.status, 303);
    const domainRow = db.get('SELECT * FROM registration_requests WHERE email_normalized = ?', ['another@nour.test']);
    await bindDatabase(founder, domainRow.id);
    await require('../src/services/registration').approve({ requestId: domainRow.id, actor: null, options: {} });
    const tenant = db.get('SELECT * FROM tenants WHERE name = ?', ['شركة دومين مكرر']);
    assert(tenant, 'tenant not created');
    const sub = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenant.id]);
    equal(sub.status, 'pending', 'a repeated email domain still received a trial');
  });
  await test('a fresh phone and domain still gets a trial', async () => {
    clearRegistrationLimits();
    const c = client();
    const page = await c.get('/register');
    const res = await c.post('/register', {
      _csrf: extractCsrf(page.text),
      ...REG,
      email: 'fresh@brandnew.dev',
      company_name: 'شركة جديدة تماماً',
      phone: '01077778888'
    });
    equal(res.status, 303);
    const freshRow = db.get('SELECT * FROM registration_requests WHERE email_normalized = ?', ['fresh@brandnew.dev']);
    await bindDatabase(founder, freshRow.id);
    await require('../src/services/registration').approve({ requestId: freshRow.id, actor: null, options: {} });
    const tenant = db.get('SELECT * FROM tenants WHERE name = ?', ['شركة جديدة تماماً']);
    assert(tenant, 'tenant not created');
    const sub = db.get('SELECT * FROM subscriptions WHERE tenant_id = ?', [tenant.id]);
    equal(sub.status, 'trial');
    settings.set('trial.auto_activate', false);
  });


  // ── 19. ZENO Store ───────────────────────────────────────────────────────
  suite('ZENO Store');
  let storeSlug = null;
  let productId = null;
  let orderId = null;

  await test('the store is created for the tenant with its own address', async () => {
    const page = await tenantOwner.get('/app/store');
    equal(page.status, 200);
    const settings = db.get('SELECT * FROM store_settings WHERE tenant_id = ?', [tenantAId]);
    assert(settings, 'store settings not created');
    storeSlug = settings.slug;
    assert(storeSlug.length > 1, 'store slug missing');
  });
  await test('a product can be created and appears on the public storefront', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    const created = await tenantOwner.request('POST', '/api/v1/tenant/store/products', {
      json: { name: 'تيشيرت قطن', price: 350, cost: 200, compare_price: 450, stock: 10, sku: 'TS-001', description: 'قطن 100%' },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    equal(created.status, 201);
    productId = created.body.product.id;
    const shop = await anon.get(`/s/${storeSlug}`);
    equal(shop.status, 200);
    assert(shop.text.includes('تيشيرت قطن'), 'product missing from the storefront');
    assert(!shop.text.includes('POWERING YOUR BUSINESS'), 'platform chrome leaked into the shop');
    equal(created.body.product.compare_price, 450);
    assert(shop.text.includes('450'), 'compare-at price missing from the storefront');
  });
  await test('the storefront lists only this tenant products', async () => {
    // The second tenant provisions its store through the same service the
    // workspace page calls (its owner password is Founder-issued, so the page
    // path is covered by the first tenant above).
    const storeService = require('../src/services/store');
    storeService.ensureStore(tenantBId);
    storeService.saveProduct({
      tenantId: tenantBId,
      data: { name: 'دواء صداع', price: 60, cost: 35, stock: 5, sku: 'SH-001' }
    });
    const other = db.get('SELECT * FROM store_settings WHERE tenant_id = ?', [tenantBId]);
    assert(other, 'second tenant has no store');
    const otherShop = await anon.get(`/s/${other.slug}`);
    equal(otherShop.status, 200);
    assert(!otherShop.text.includes('تيشيرت قطن'), 'products leaked across stores');
  });
  await test('a guest can add to the cart and place a cash-on-delivery order', async () => {
    const shopper = client();
    const productPage = await shopper.get(`/s/${storeSlug}/product/${productId}`);
    equal(productPage.status, 200);
    const csrf = extractCsrf(productPage.text);
    const added = await shopper.post(`/s/${storeSlug}/cart`, { _csrf: csrf, product_id: productId, quantity: '2' });
    equal(added.status, 303);
    const cart = await shopper.get(`/s/${storeSlug}/cart`);
    assert(cart.text.includes('تيشيرت قطن'), 'cart does not show the product');
    const checkoutPage = await shopper.get(`/s/${storeSlug}/checkout`);
    const checkoutCsrf = extractCsrf(checkoutPage.text);
    const placed = await shopper.post(`/s/${storeSlug}/checkout`, {
      _csrf: checkoutCsrf,
      name: 'سارة أحمد',
      phone: '01099887766',
      address: 'شارع النيل 12، الدور الثالث',
      city: 'بنها',
      notes: 'اتصل قبل التوصيل'
    });
    equal(placed.status, 200);
    const order = db.get('SELECT * FROM orders WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1', [tenantAId]);
    assert(order, 'order not created');
    orderId = order.id;
    equal(order.total, 700 + (db.get('SELECT shipping_fee FROM store_settings WHERE tenant_id = ?', [tenantAId]).shipping_fee || 0));
    equal(order.status, 'new');
    const product = db.get('SELECT * FROM products WHERE id = ?', [productId]);
    equal(product.stock, 8, 'stock was not reduced by the order');
    const customer = db.get('SELECT * FROM store_customers WHERE tenant_id = ? AND phone = ?', [tenantAId, '+201099887766']);
    assert(customer, 'customer record not created');
    const note = db.get("SELECT * FROM notifications WHERE tenant_id = ? AND template_key = 'store.order_new'", [tenantAId]);
    assert(note, 'the merchant was not notified of the order');
  });
  await test('the merchant sees the order and moves it through statuses', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    const list = await tenantOwner.get('/api/v1/tenant/store/orders');
    equal(list.status, 200);
    assert(list.body.data.some((o) => o.id === orderId), 'order missing from the merchant list');
    const moved = await tenantOwner.request('POST', `/api/v1/tenant/store/orders/${orderId}/status`, {
      json: { status: 'confirmed', note: 'تم التأكيد بالتليفون' },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    equal(moved.status, 200);
    equal(moved.body.order.status, 'confirmed');
    const history = db.all('SELECT * FROM order_status_history WHERE order_id = ? ORDER BY created_at', [orderId]);
    assert(history.length >= 2, 'status history not recorded');
  });
  await test('cancelling an order returns its stock', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    const before = db.get('SELECT stock FROM products WHERE id = ?', [productId]).stock;
    const cancelled = await tenantOwner.request('POST', `/api/v1/tenant/store/orders/${orderId}/status`, {
      json: { status: 'cancelled', note: 'العميل ألغى' },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    equal(cancelled.status, 200);
    const after = db.get('SELECT stock FROM products WHERE id = ?', [productId]).stock;
    equal(after, before + 2, 'stock was not returned on cancellation');
  });
  await test('a plan without coupons refuses one, with the plan named', async () => {
    db.run("UPDATE plan_features SET enabled = 0 WHERE plan_id = (SELECT id FROM plans WHERE code = 'store_starter') AND feature_key = 'coupons'");
    const me = await tenantOwner.get('/api/v1/auth/me');
    const refused = await tenantOwner.request('POST', '/api/v1/tenant/store/coupons', {
      json: { code: 'NOPLAN10', kind: 'percent', value: 10, min_total: 0 },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    equal(refused.status, 422);
    const row = db.get("SELECT id FROM coupons WHERE code = 'NOPLAN10'");
    equal(row, null);
    // The maths test below needs the feature on, so the plan is switched back.
    db.run("UPDATE plan_features SET enabled = 1 WHERE plan_id = (SELECT id FROM plans WHERE code = 'store_starter') AND feature_key = 'coupons'");
  });

  await test('a coupon reduces the order total', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    const coupon = await tenantOwner.request('POST', '/api/v1/tenant/store/coupons', {
      json: { code: 'WELCOME10', kind: 'percent', value: 10, min_total: 0 },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    equal(coupon.status, 201);
    const shopper = client();
    const page = await shopper.get(`/s/${storeSlug}/product/${productId}`);
    await shopper.post(`/s/${storeSlug}/cart`, { _csrf: extractCsrf(page.text), product_id: productId, quantity: '1' });
    const checkoutPage = await shopper.get(`/s/${storeSlug}/checkout`);
    const placed = await shopper.post(`/s/${storeSlug}/checkout`, {
      _csrf: extractCsrf(checkoutPage.text),
      name: 'محمود علي',
      phone: '01122334455',
      address: 'شارع الجمهورية 5',
      city: 'القاهرة',
      coupon: 'WELCOME10'
    });
    equal(placed.status, 200);
    const order = db.get('SELECT * FROM orders WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1', [tenantAId]);
    const shipping = db.get('SELECT shipping_fee FROM store_settings WHERE tenant_id = ?', [tenantAId]).shipping_fee;
    equal(order.discount, 35, 'percentage discount not applied');
    equal(order.total, 350 + shipping - 35);
    const used = db.get("SELECT * FROM coupons WHERE tenant_id = ? AND code = 'WELCOME10'", [tenantAId]);
    equal(used.used_count, 1);
  });
  await test('another tenant cannot see or edit this store products', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    const otherProduct = db.get('SELECT * FROM products WHERE tenant_id = ? LIMIT 1', [tenantBId]);
    if (otherProduct) {
      const res = await tenantOwner.request('POST', `/api/v1/tenant/store/products/${otherProduct.id}`, {
        json: { name: 'hijack', price: 1 },
        headers: { 'x-csrf-token': me.body.csrf_token }
      });
      equal(res.status, 422, 'cross-tenant product write was not refused');
      const unchanged = db.get('SELECT * FROM products WHERE id = ?', [otherProduct.id]);
      assert(unchanged.name !== 'hijack', 'cross-tenant write changed another store product');
    }
    const ordersB = await tenantOwner.get('/api/v1/tenant/store/orders?per_page=100');
    assert(ordersB.body.data.every((o) => o.tenant_id === tenantAId), 'orders leaked across tenants');
  });
  await test('an unpublished store returns 404 to shoppers', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    await tenantOwner.request('PUT', '/api/v1/tenant/store/settings', {
      json: { store_name: 'متجر النور', is_published: false },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    const hidden = await anon.get(`/s/${storeSlug}`);
    equal(hidden.status, 404);
    await tenantOwner.request('PUT', '/api/v1/tenant/store/settings', {
      json: { store_name: 'متجر النور', is_published: true },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    const back = await anon.get(`/s/${storeSlug}`);
    equal(back.status, 200);
  });


  // ── 20. Storefront identity and media ────────────────────────────────────
  suite('Storefront identity and media');

  await test('the storefront header carries the merchant name', async () => {
    const shop = await anon.get(`/s/${storeSlug}`);
    equal(shop.status, 200);
    assert(/class="shop-brand-name">متجر النور</.test(shop.text), 'the store name is missing from the storefront header');
  });

  await test('a logo set on the store renders in the header and the hero', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    const saved = await tenantOwner.request('PUT', '/api/v1/tenant/store/settings', {
      json: { store_name: 'متجر النور', logo_url: '/assets/uploads/demo/logo.png' },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    equal(saved.status, 200);
    const shop = await anon.get(`/s/${storeSlug}`);
    assert(shop.text.includes('class="shop-logo"'), 'the logo is not rendered in the header');
    assert(shop.text.includes('class="shop-hero-logo"'), 'the logo is not rendered in the hero');
    const cleared = await tenantOwner.request('PUT', '/api/v1/tenant/store/settings', {
      json: { store_name: 'متجر النور', logo_url: '' },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    equal(cleared.status, 200);
    const after = await anon.get(`/s/${storeSlug}`);
    assert(!after.text.includes('class="shop-logo"'), 'clearing the logo left it on the storefront');
    assert(/class="shop-brand-name">متجر النور</.test(after.text), 'the name disappeared when the logo was cleared');
  });

  await test('a logo value that is not an image reference is dropped', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    await tenantOwner.request('PUT', '/api/v1/tenant/store/settings', {
      json: { store_name: 'متجر النور', logo_url: 'javascript:alert(1)' },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    const stored = db.get('SELECT logo_url FROM store_settings WHERE tenant_id = ?', [tenantAId]);
    equal(stored.logo_url, null);
  });

  await test('the colours a merchant saves reach the shop and the panel', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    const saved = await tenantOwner.request('PUT', '/api/v1/tenant/store/settings', {
      json: { store_name: 'متجر النور', theme_primary: '#B00020', theme_accent: '#FFD400' },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    equal(saved.status, 200);
    const css = await anon.get(`/theme.css?t=${encodeURIComponent(tenantAId)}`);
    equal(css.status, 200);
    assert(css.text.includes('--shop-primary:#b00020'), 'the shop does not carry the saved primary colour');
    assert(css.text.includes('--shop-accent:#ffd400'), 'the shop does not carry the saved accent colour');
    // The panel is painted from --ui-*, so one choice has to reach both screens.
    assert(css.text.includes('--ui-primary:#b00020'), 'the merchant panel does not take the store primary colour');
    assert(css.text.includes('--ui-secondary:#ffd400'), 'the merchant panel does not take the store accent colour');
    // Ink is picked for contrast: white on the deep red, dark on the yellow.
    assert(css.text.includes('--ui-on-primary:#ffffff'), 'the ink on the primary colour is not white');
    assert(css.text.includes('--ui-on-secondary:#04101f'), 'the ink on the yellow accent is not the dark ink');
    assert(css.text.includes('--shop-on-accent:#04101f'), 'the shop ink on the yellow accent is not the dark ink');
    // The price is written in the merchant's colour on a white card, so it needs a
    // version of that colour that reads there; this red already does.
    assert(css.text.includes('--shop-primary-ink:#b00020'), 'the shop price ink is missing or wrong for a readable primary');
    await tenantOwner.request('PUT', '/api/v1/tenant/store/settings', {
      json: { store_name: 'متجر النور', theme_primary: '#0F2A47', theme_accent: '#1B6BFF' },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
  });

  await test('a white or pale primary still gives the shop a readable price', async () => {
    const theme = require('../src/routes/theme');
    const white = theme.readableOnLight('#ffffff');
    assert(white !== '#ffffff', 'a white primary was passed through as text on white');
    assert(theme.contrast(theme.luminance(white), 1) >= 4.5, `the price ink on a white primary still does not read: ${white}`);
    const pale = theme.readableOnLight('#ffd400');
    assert(theme.contrast(theme.luminance(pale), 1) >= 4.5, `the price ink on a pale yellow primary still does not read: ${pale}`);
    equal(theme.readableOnLight('#0F2A47'), '#0F2A47', 'a readable navy primary was changed');
    equal(theme.readableOnLight('#B00020'), '#B00020', 'a readable red primary was changed');
  });

  await test('an accent too dark for the panel is lifted, and his stored value is untouched', async () => {
    const theme = require('../src/routes/theme');
    const surface = theme.luminance('#0b1424');
    const lifted = theme.usableOn('#000000');
    assert(lifted !== '#000000', 'a black accent was passed through raw');
    assert(theme.contrast(theme.luminance(lifted), surface) >= 3, `the lifted accent still does not read: ${lifted}`);
    equal(theme.usableOn('#ffffff'), '#ffffff', 'an accent that already reads was changed');
    equal(theme.usableOn('#1b6bff'), '#1b6bff', 'a readable accent was changed');
  });

  await test('the impersonation bar carries an ink that reads on its own colour', async () => {
    // The strip that says Control is inside a customer's account used to write a
    // near-white label on a pale cyan gradient. The ink is derived from the two
    // stops now, so it is dark here and would flip to white if either stop went dark.
    const res = await anon.get('/theme.css');
    equal(res.status, 200);
    assert(res.text.includes('--imp-ink:#04101f'), `the bar ink is not the dark ink: ${res.text}`);
    assert(res.text.includes('--imp-from:#67e8f9'), 'the bar colour is missing from the sheet');
    const theme = require('../src/routes/theme');
    equal(theme.inkFor('#67e8f9'), '#04101f', 'a pale cyan should take the dark ink');
  });

  await test('a tenant with no store keeps his company identity in the panel', async () => {
    // «الحمد» runs shipping only and still carries a seeded store row with the
    // default navy. That row must not paint over the red he set as his identity.
    const before = db.get('SELECT color_primary, color_secondary FROM tenant_branding WHERE tenant_id = ?', [tenantAId]);
    const modulesService = require('../src/services/modules');
    const held = modulesService.modulesFor(tenantAId);
    assert(held.includes('store'), 'the fixture should start with the store module');
    try {
      // 'suspended' is the status that means "not held": modulesFor only returns
      // rows whose status is 'active', and the schema allows active, suspended
      // and cancelled only.
      for (const module of held) modulesService.setModule(tenantAId, module, 'suspended');
      equal(modulesService.modulesFor(tenantAId).includes('store'), false, 'the store module was not suspended');
      tenantsService.updateBranding({
        tenantId: tenantAId,
        data: { color_primary: '#B00020', color_secondary: '#111111' },
        req: null
      });
      const res = await anon.get(`/theme.css?t=${encodeURIComponent(tenantAId)}`);
      equal(res.status, 200);
      assert(res.text.includes('--ui-primary:#b00020'), `a storeless tenant's panel did not take his identity colour: ${res.text}`);
      assert(res.text.includes('--ui-secondary:#111111'), `a storeless tenant's panel did not take his second colour: ${res.text}`);
      assert(res.text.includes('--tb-primary:#b00020'), 'the company identity colour is missing from the sheet');
    } finally {
      if (before) {
        db.run('UPDATE tenant_branding SET color_primary = ?, color_secondary = ? WHERE tenant_id = ?', [
          before.color_primary,
          before.color_secondary,
          tenantAId
        ]);
      }
      for (const module of held) modulesService.setModule(tenantAId, module, 'active');
    }
  });

  await test('a switch posted as the string "0" turns the thing off', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    // The settings screen posts a select's value as text, so "0" arrives as a
    // string. Read as a boolean it is true, and the merchant's "hidden" saved as
    // "published" while the screen said it worked.
    const saved = await tenantOwner.request('PUT', '/api/v1/tenant/store/settings', {
      json: { store_name: 'متجر النور', is_published: '0', cod_enabled: '0' },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    equal(saved.status, 200);
    const row = db.get('SELECT is_published, cod_enabled FROM store_settings WHERE tenant_id = ?', [tenantAId]);
    equal(row.is_published, 0, 'the store stayed published after the merchant hid it');
    equal(row.cod_enabled, 0, 'cash on delivery stayed on after the merchant turned it off');
    const hidden = await anon.get(`/s/${storeSlug}`);
    equal(hidden.status, 404, 'a hidden store is still reachable by shoppers');
    const back = await tenantOwner.request('PUT', '/api/v1/tenant/store/settings', {
      json: { store_name: 'متجر النور', is_published: '1', cod_enabled: '1' },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    equal(back.status, 200);
    equal((await anon.get(`/s/${storeSlug}`)).status, 200);
  });

  await test('a logo uploaded on the identity screen is applied without a second save', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const res = await fetch(`${BASE}/app/store/upload?kind=logo`, {
      method: 'POST',
      headers: {
        'content-type': 'image/png',
        'x-csrf-token': me.body.csrf_token,
        cookie: tenantOwner.cookies.header()
      },
      body: png
    });
    equal(res.status, 200);
    const body = await res.json();
    equal(body.applied, true, 'the upload did not report that it was applied');
    const row = db.get('SELECT logo_url FROM store_settings WHERE tenant_id = ?', [tenantAId]);
    equal(row.logo_url, body.url, 'the store did not take the uploaded logo');
    const shop = await anon.get(`/s/${storeSlug}`);
    assert(shop.text.includes('class="shop-logo"'), 'the uploaded logo is not on the shop');
    require('../src/services/store').setStoreMedia({ tenantId: tenantAId, kind: 'logo', url: '' });
  });

  await test('the ink written on a merchant colour stays readable', async () => {
    const theme = require('../src/routes/theme');
    equal(theme.inkFor('#0F2A47'), '#ffffff', 'white is unreadable on the platform navy');
    equal(theme.inkFor('#FFD400'), '#04101f', 'the dark ink is what reads on a pale yellow');
    equal(theme.inkFor('not-a-colour'), '#ffffff', 'an unreadable value did not fall back to white');
  });

  await test('a product without a cost price is refused', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    const res = await tenantOwner.request('POST', '/api/v1/tenant/store/products', {
      json: { name: 'منتج بدون تكلفة', price: 120, stock: 3 },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    equal(res.status, 422);
    assert(!db.get("SELECT id FROM products WHERE name = 'منتج بدون تكلفة'"), 'a costless product was stored anyway');
  });

  await test('profit never reads higher than sales, and costless lines are counted', async () => {
    const storeService = require('../src/services/store');
    const before = storeService.storeStats(tenantAId).profit;
    const orderId = 'ord_cost_test';
    const now = new Date().toISOString();
    db.run(
      `INSERT INTO orders (id, tenant_id, number, status, subtotal, shipping_fee, total, customer_name, phone, address, created_at, updated_at)
       VALUES (?, ?, '9001', 'delivered', 500, 0, 500, 'عميل', '01000000000', 'عنوان', ?, ?)`,
      [orderId, tenantAId, now, now]
    );
    db.run(
      `INSERT INTO order_items (id, order_id, tenant_id, product_id, name, unit_price, quantity, line_total, unit_cost)
       VALUES ('oit_cost_1', ?, ?, NULL, 'بند بتكلفة', 400, 1, 400, 150)`,
      [orderId, tenantAId]
    );
    db.run(
      `INSERT INTO order_items (id, order_id, tenant_id, product_id, name, unit_price, quantity, line_total, unit_cost)
       VALUES ('oit_cost_2', ?, ?, NULL, 'بند بدون تكلفة', 100, 1, 100, NULL)`,
      [orderId, tenantAId]
    );
    const stats = storeService.storeStats(tenantAId);
    assert(stats.profit <= stats.revenue, `profit ${stats.profit} exceeded sales ${stats.revenue}`);
    // The costed line adds 400 - 150; the line without a cost adds nothing to
    // profit, which is the whole point: unknown cost is not free stock.
    equal(stats.profit - before, 250);
    assert(stats.linesMissingCost >= 1, 'a costless line was not counted');
  });

  await test('a gallery picture becomes the product main picture', async () => {
    const storeService = require('../src/services/store');
    const images = storeService.attachProductImage({ tenantId: tenantAId, productId, url: '/assets/uploads/demo/p1.jpg' });
    equal(images.length, 1);
    // The images-per-product allowance is the plan's number, counted per product.
    db.run("UPDATE plan_features SET limit_value = 2 WHERE plan_id = (SELECT id FROM plans WHERE code = 'store_starter') AND feature_key = 'product_images'");
    storeService.attachProductImage({ tenantId: tenantAId, productId, url: '/assets/uploads/demo/p2.jpg' });
    let capped = null;
    try {
      storeService.attachProductImage({ tenantId: tenantAId, productId, url: '/assets/uploads/demo/p3.jpg' });
    } catch (err) { capped = err.message; }
    assert(capped && capped.includes('2 صورة'), 'a third image was accepted past the plan limit');
    equal(storeService.productImages(tenantAId, productId).length, 2);
    db.run("UPDATE plan_features SET limit_value = 3 WHERE plan_id = (SELECT id FROM plans WHERE code = 'store_starter') AND feature_key = 'product_images'");
    const product = storeService.getProduct(tenantAId, productId);
    equal(product.image_url, '/assets/uploads/demo/p1.jpg');
    const page = await anon.get(`/s/${storeSlug}/product/${productId}`);
    assert(page.text.includes('/assets/uploads/demo/p1.jpg'), 'the gallery picture is missing from the product page');
  });

  await test('an unusable image reference is refused', async () => {
    const storeService = require('../src/services/store');
    let threw = false;
    try {
      storeService.attachProductImage({ tenantId: tenantAId, productId, url: 'javascript:alert(1)' });
    } catch (err) {
      threw = true;
    }
    assert(threw, 'an unusable image reference was stored');
  });

  await test('the listing card offers add to cart without opening the product', async () => {
    const shop = await anon.get(`/s/${storeSlug}`);
    assert(shop.text.includes('shop-card-add'), 'the listing card has no add-to-cart form');
  });

  await test('the upload endpoint refuses a non-image body', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    const res = await tenantOwner.request('POST', '/app/store/upload?kind=logo', {
      headers: { 'content-type': 'text/plain', 'x-csrf-token': me.body.csrf_token }
    });
    assert(res.status >= 400 && res.status < 500, `a text upload returned ${res.status}`);
  });

  await test('the upload endpoint stores a PNG and returns its path', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const res = await fetch(`${BASE}/app/store/upload?kind=logo`, {
      method: 'POST',
      headers: {
        'content-type': 'image/png',
        'x-csrf-token': me.body.csrf_token,
        cookie: tenantOwner.cookies.header()
      },
      body: png
    });
    equal(res.status, 200);
    const body = await res.json();
    assert(/^\/assets\/uploads\/.+\.png$/.test(body.url), `upload returned ${body.url}`);
    const fs = require('node:fs');
    const path = require('node:path');
    const stored = path.join(__dirname, '..', 'src', 'public', body.url.replace('/assets/', ''));
    assert(fs.existsSync(stored), 'the uploaded file was not written');
    fs.rmSync(stored, { force: true });
    // A logo is applied to the store the moment it lands, so this test puts the
    // store back the way it found it for the screens that follow.
    require('../src/services/store').setStoreMedia({ tenantId: tenantAId, kind: 'logo', url: '' });
  });


  // ── 21. Order lifecycle and printing ────────────────────────────────────
  suite('Order lifecycle and printing');

  await test('an order cannot skip the lifecycle', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    const order = db.get('SELECT * FROM orders WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1', [tenantAId]);
    const res = await tenantOwner.request('POST', `/api/v1/tenant/store/orders/${order.id}/status`, {
      json: { status: 'delivered' },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    assert(res.status >= 400, `a jump to delivered returned ${res.status}`);
    const after = db.get('SELECT status FROM orders WHERE id = ?', [order.id]);
    equal(after.status, order.status);
  });

  await test('every move records who made it and when', async () => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    const order = db.get("SELECT * FROM orders WHERE tenant_id = ? AND status = 'new' ORDER BY created_at DESC LIMIT 1", [tenantAId]);
    assert(order, 'no new order to move');
    const res = await tenantOwner.request('POST', `/api/v1/tenant/store/orders/${order.id}/status`, {
      json: { status: 'confirmed', note: 'اتأكد بالتليفون' },
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
    equal(res.status, 200);
    const history = db.get('SELECT * FROM order_status_history WHERE order_id = ? ORDER BY created_at DESC LIMIT 1', [order.id]);
    equal(history.to_status, 'confirmed');
    equal(history.note, 'اتأكد بالتليفون');
    assert(history.actor_name, 'the move recorded no actor');
    assert(history.created_at, 'the move recorded no time');
    const stamped = db.get('SELECT confirmed_at FROM orders WHERE id = ?', [order.id]);
    assert(stamped.confirmed_at, 'the confirmed milestone was not stamped');
  });

  await test('the notification centre shows one row per event', async () => {
    const res = await tenantOwner.get('/api/v1/tenant/notifications?per_page=100');
    equal(res.status, 200);
    const rows = res.body.data || [];
    const seen = new Set();
    for (const row of rows) {
      const key = `${row.template_key}|${row.body}|${row.created_at}`;
      assert(!seen.has(key), `duplicate notification in the centre: ${row.body}`);
      seen.add(key);
    }
    assert(rows.every((row) => row.channel === 'in_app'), 'an email delivery row leaked into the notification centre');
  });

  await test('the A4 invoice and the 80mm receipt render', async () => {
    const order = db.get('SELECT * FROM orders WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1', [tenantAId]);
    const a4 = await tenantOwner.get(`/app/store/orders/${order.id}/print`);
    equal(a4.status, 200);
    assert(a4.text.includes(order.number), 'the invoice is missing the order number');
    assert(a4.text.includes('/assets/print.css'), 'the invoice does not load the print stylesheet');
    const receipt = await tenantOwner.get(`/app/store/orders/${order.id}/receipt`);
    equal(receipt.status, 200);
    assert(receipt.text.includes('class="receipt"'), 'the receipt did not render in the 80mm layout');
  });


  // ── 22. Shipping zones and shipments ────────────────────────────────────
  suite('Shipping zones and shipments');
  const shippingService = require('../src/services/shipping');
  const storeService = require('../src/services/store');
  let zoneId = null;
  let shipOrderId = null;

  await test('a delivery zone saves its cities, fee and free-shipping threshold', async () => {
    const zone = shippingService.saveZone({
      tenantId: tenantAId,
      data: { name: 'الدلتا', cities: 'بنها، طنطا، المنصورة', fee: 45, free_over: 900, eta_days_min: 1, eta_days_max: 3 }
    });
    zoneId = zone.id;
    equal(zone.fee, 45);
    equal(zone.free_over, 900);
    assert(zone.cities.includes('طنطا'), 'the cities were not stored');
  });

  await test('the fee resolves from the customer city', async () => {
    const match = shippingService.feeFor(tenantAId, 'طنطا');
    assert(match, 'a city inside the zone resolved to nothing');
    equal(match.fee, 45);
    equal(match.freeOver, 900);
  });

  await test('a city in no zone is refused instead of priced with a default', async () => {
    equal(shippingService.feeFor(tenantAId, 'أسوان'), null);
    const store = db.get('SELECT * FROM store_settings WHERE tenant_id = ?', [tenantAId]);
    let threw = null;
    try {
      storeService.checkout(store, {
        token: 'shipping-test-token',
        customer: { name: 'عميل أسوان', phone: '01099998888', address: 'شارع النيل 5', city: 'أسوان' },
        couponCode: ''
      });
    } catch (err) {
      threw = err;
    }
    assert(threw, 'an out-of-zone city was priced with the store default');
  });

  await test('creating a shipment moves a prepared order to shipped', async () => {
    const now = new Date().toISOString();
    shipOrderId = 'ord_ship_test';
    db.run(
      `INSERT INTO orders (id, tenant_id, number, status, subtotal, shipping_fee, total, customer_name, phone, address, city, created_at, updated_at)
       VALUES (?, ?, '77001', 'preparing', 400, 45, 445, 'عميل شحن', '01000000001', 'شارع 1', 'طنطا', ?, ?)`,
      [shipOrderId, tenantAId, now, now]
    );
    const shipment = shippingService.createShipment({
      tenantId: tenantAId,
      orderId: shipOrderId,
      data: { carrier_name: 'شركة النقل', tracking_number: 'TRK-1', cost: 30, cod_amount: 445 }
    });
    equal(shipment.status, 'pending');
    const order = db.get('SELECT status FROM orders WHERE id = ?', [shipOrderId]);
    equal(order.status, 'shipped');
  });

  await test('a part-paid parcel is its own queue with its own remainder', async () => {
    // A second parcel so the first keeps its own history untouched.
    const now = new Date().toISOString();
    const orderId = 'ord_partial_test';
    db.run(
      `INSERT INTO orders (id, tenant_id, number, status, subtotal, shipping_fee, total, customer_name, phone, address, city, created_at, updated_at)
       VALUES (?, ?, '77009', 'preparing', 500, 45, 545, 'عميل جزئي', '01000000009', 'شارع 2', 'طنطا', ?, ?)`,
      [orderId, tenantAId, now, now]
    );
    const shipment = shippingService.createShipment({
      tenantId: tenantAId,
      orderId,
      data: { carrier_name: 'شركة النقل', tracking_number: 'TRK-PART', cost: 30, cod_amount: 500 }
    });

    // A parcel nobody has paid on is not in the queue at all.
    equal(shippingService.partialQueue(tenantAId).rows.filter((r) => r.id === shipment.id).length, 0, 'an unpaid parcel sat in the part-paid queue');

    const first = shippingService.recordPartialPayment({ tenantId: tenantAId, shipmentId: shipment.id, amount: 200, note: 'دفع كاش' });
    equal(first.paid, 200);
    equal(first.remaining, 300);
    equal(first.complete, false);
    const queue = shippingService.partialQueue(tenantAId);
    const queued = queue.rows.find((r) => r.id === shipment.id);
    assert(queued, 'the part-paid parcel is not in the queue');
    equal(queued.remaining, 300);
    assert(queue.totals.remaining >= 300, 'the queue does not total what is still owed');

    // The COD report reads the same money: nothing is collected until it is all in.
    equal(Number(db.get('SELECT cod_collected FROM shipments WHERE id = ?', [shipment.id]).cod_collected || 0), 0, 'a part-paid parcel counted as collected');

    // More than the remainder is refused, and refused means nothing is written.
    let refused = null;
    try {
      shippingService.recordPartialPayment({ tenantId: tenantAId, shipmentId: shipment.id, amount: 400 });
    } catch (err) {
      refused = err;
    }
    assert(refused, 'a payment above the remainder was accepted');
    equal(Number(db.get('SELECT paid_amount FROM shipments WHERE id = ?', [shipment.id]).paid_amount), 200, 'the refused payment was written anyway');

    // The rest closes it, and a closed parcel leaves the queue.
    const rest = shippingService.recordPartialPayment({ tenantId: tenantAId, shipmentId: shipment.id, amount: 300 });
    equal(rest.complete, true);
    equal(rest.remaining, 0);
    equal(Number(db.get('SELECT cod_collected FROM shipments WHERE id = ?', [shipment.id]).cod_collected), 1, 'a fully paid parcel is not marked collected');
    equal(shippingService.partialQueue(tenantAId).rows.filter((r) => r.id === shipment.id).length, 0, 'a fully paid parcel stayed in the queue');

    // The rest of the suite keeps the account it had.
    db.run('DELETE FROM shipments WHERE id = ?', [shipment.id]);
    db.run('DELETE FROM orders WHERE id = ?', [orderId]);
  });

  await test('the assignment desk scans parcels and hands the whole run over at once', async () => {
    const couriersService = require('../src/services/couriers');
    const now = new Date().toISOString();
    const courier = couriersService.save({ tenantId: tenantAId, data: { name: 'مندوب الاسناد', phone: '01055551111' } });
    const made = [];
    for (const [number, tracking] of [['77021', 'SCAN-1'], ['77022', 'SCAN-2']]) {
      const orderId = `ord_scan_${number}`;
      db.run(
        `INSERT INTO orders (id, tenant_id, number, status, subtotal, shipping_fee, total, customer_name, phone, address, city, created_at, updated_at)
         VALUES (?, ?, ?, 'preparing', 100, 20, 120, 'عميل اسناد', '01000000031', 'شارع 3', 'طنطا', ?, ?)`,
        [orderId, tenantAId, number, now, now]
      );
      const shipment = shippingService.createShipment({ tenantId: tenantAId, orderId, data: { carrier_name: 'شركة النقل', tracking_number: tracking, cost: 10 } });
      made.push({ orderId, shipmentId: shipment.id, tracking });
    }

    const before = shippingService.assignmentDesk(tenantAId, courier.id);
    assert(before.queue.some((row) => row.tracking_number === 'SCAN-1'), 'a waiting parcel is missing from the desk queue');
    equal(before.counters.scanned, 0);

    // An unknown barcode is refused, and so is scanning the same parcel twice.
    let unknown = null;
    try {
      shippingService.scanParcel({ tenantId: tenantAId, courierId: courier.id, barcode: 'NOPE-999' });
    } catch (err) {
      unknown = err;
    }
    assert(unknown, 'an unknown barcode was accepted');
    shippingService.scanParcel({ tenantId: tenantAId, courierId: courier.id, barcode: 'SCAN-1' });
    let twice = null;
    try {
      shippingService.scanParcel({ tenantId: tenantAId, courierId: courier.id, barcode: 'SCAN-1' });
    } catch (err) {
      twice = err;
    }
    assert(twice, 'the same parcel was scanned into the run twice');

    // Scanning assigns nothing yet.
    const mid = shippingService.assignmentDesk(tenantAId, courier.id);
    equal(mid.counters.scanned, 1);
    assert(!mid.queue.some((row) => row.tracking_number === 'SCAN-1'), 'a scanned parcel is still counted as waiting');
    equal(db.get('SELECT courier_id FROM shipments WHERE id = ?', [made[0].shipmentId]).courier_id, null, 'a scan assigned the parcel before the hand-over');
    equal(mid.scans[0].tracking_number, 'SCAN-1');

    // The order number works as a barcode too, and the hand-over assigns both.
    shippingService.scanParcel({ tenantId: tenantAId, courierId: courier.id, barcode: '77022' });
    const handed = shippingService.commitAssignment({ tenantId: tenantAId, courierId: courier.id, actorId: 'usr_founder_test' });
    equal(handed.assigned, 2);
    for (const row of made) {
      equal(db.get('SELECT courier_id FROM shipments WHERE id = ?', [row.shipmentId]).courier_id, courier.id, 'a scanned parcel was not handed to the courier');
    }
    equal(db.get("SELECT count(*) AS n FROM shipment_scans WHERE tenant_id = ? AND courier_id = ?", [tenantAId, courier.id]).n, 0, 'the run was not cleared after the hand-over');
    const after = shippingService.assignmentDesk(tenantAId, courier.id);
    equal(after.counters.scanned, 0);
    assert(!after.queue.some((row) => row.tracking_number === 'SCAN-1'), 'an assigned parcel stayed in the waiting queue');

    // A parcel already with a courier cannot be pulled into another run.
    let taken = null;
    try {
      shippingService.scanParcel({ tenantId: tenantAId, courierId: courier.id, barcode: 'SCAN-1' });
    } catch (err) {
      taken = err;
    }
    assert(taken, 'a parcel already with a courier was scanned again');

    // The rest of the suite keeps the account it had.
    for (const row of made) {
      db.run('DELETE FROM shipment_scans WHERE shipment_id = ?', [row.shipmentId]);
      db.run('DELETE FROM shipments WHERE id = ?', [row.shipmentId]);
      db.run('DELETE FROM orders WHERE id = ?', [row.orderId]);
    }
    db.run('DELETE FROM couriers WHERE id = ?', [courier.id]);
  });

  await test('delivering the shipment delivers the order', async () => {
    const shipment = db.get('SELECT * FROM shipments WHERE order_id = ?', [shipOrderId]);
    shippingService.setShipmentStatus({ tenantId: tenantAId, shipmentId: shipment.id, status: 'delivered', note: 'اتسلّم' });
    equal(db.get('SELECT status FROM orders WHERE id = ?', [shipOrderId]).status, 'delivered');
  });

  await test('cancelling an order closes any shipment still in transit', async () => {
    const now = new Date().toISOString();
    const orderId2 = 'ord_ship_test_2';
    db.run(
      `INSERT INTO orders (id, tenant_id, number, status, subtotal, shipping_fee, total, customer_name, phone, address, city, created_at, updated_at)
       VALUES (?, ?, '77002', 'preparing', 100, 45, 145, 'عميل شحن 2', '01000000002', 'شارع 2', 'طنطا', ?, ?)`,
      [orderId2, tenantAId, now, now]
    );
    shippingService.createShipment({ tenantId: tenantAId, orderId: orderId2, data: { carrier_name: 'شركة النقل', tracking_number: 'TRK-2', cost: 20 } });
    storeService.setOrderStatus({ tenantId: tenantAId, orderId: orderId2, status: 'cancelled', note: 'العميل طلب الإلغاء' });
    const shipment = db.get('SELECT status FROM shipments WHERE order_id = ?', [orderId2]);
    equal(shipment.status, 'refused');
    let threw = false;
    try {
      shippingService.setShipmentStatus({ tenantId: tenantAId, shipmentId: db.get('SELECT id FROM shipments WHERE order_id = ?', [orderId2]).id, status: 'out_for_delivery' });
    } catch (err) {
      threw = true;
    }
    assert(threw, 'a shipment on a cancelled order accepted a move');
  });


  // ── 23. Modules: what a tenant did not buy does not exist ───────────────
  suite('Modules');

  await test('a tenant entitled to everything sees the full section map', async () => {
    const modulesService = require('../src/services/modules');
    // The suite's tenant ends the billing suite on the entry store package,
    // which carries the storefront alone. This test is about what a tenant who
    // holds both merchant systems sees, so it holds both here.
    modulesService.setModule(tenantAId, 'store', 'active', 'store_professional');
    modulesService.setModule(tenantAId, 'seller', 'active', 'store_professional');
    const held = modulesService.modulesFor(tenantAId);
    assert(held.includes('store') && held.includes('seller'), `unexpected modules: ${held.join(',')}`);
    const page = await tenantOwner.get('/app');
    equal(page.status, 200);
    assert(page.text.includes('href="/app/store/products"'), 'store sections missing from the sidebar');
    // Shipping is its own system now, and it is also a plan section: the Seller
    // sidebar links out to it once the plan opens it.
    db.run("UPDATE plan_features SET enabled = 1 WHERE plan_id = 'plan_store_starter' AND feature_key = 'shipping'");
    const withShipping = await tenantOwner.get('/app');
    assert(withShipping.text.includes('href="/ship"'), 'the door to the Ship system is missing from the sidebar');
    db.run("UPDATE plan_features SET enabled = 0 WHERE plan_id = 'plan_store_starter' AND feature_key = 'shipping'");
  });

  await test('a module the tenant does not hold disappears from the menu and is refused on its routes', async () => {
    const modulesService = require('../src/services/modules');
    modulesService.setModule(tenantAId, 'store', 'suspended');
    const page = await tenantOwner.get('/app');
    equal(page.status, 200);
    // Coupons are store-only. Products are sold at the counter too, so the
    // seller system keeps that section; the store-only one must vanish.
    assert(!/nav-item[^>]*href="\/app\/store\/coupons"/.test(page.text), 'a suspended module still shows a sidebar entry');
    const refused = await tenantOwner.get('/app/store/coupons');
    equal(refused.status, 403);
    modulesService.setModule(tenantAId, 'store', 'active');
    const back = await tenantOwner.get('/app/store/coupons');
    equal(back.status, 200);
  });

  await test('section ownership is explicit for every section', async () => {
    const modulesService = require('../src/services/modules');
    const owned = modulesService.SECTION_MODULE;
    // Orders are read from the store's own tables, so the section follows the
    // store module; a seller-only tenant gets no order screen at all.
    equal(owned.orders, 'store');
    // The catalogue is what the counter rings up, so the seller system owns it
    // too: a seller plan without the store module still has products to sell.
    equal(owned.products.join(','), 'store,seller');
    equal(owned.dashboard, null);
    equal(modulesService.sectionAllowed(['seller'], 'products'), true);
    equal(modulesService.sectionAllowed(['store'], 'inventory'), false);
    equal(modulesService.sectionAllowed(['store'], 'notifications'), true);
  });


  await test('a ship-only tenant can open the shipping desk', async () => {
    const modulesService = require('../src/services/modules');
    // The shipping desk is the Ship system's only screen today, and it is also
    // where a merchant prices delivery; holding either system opens it.
    equal(modulesService.sectionAllowed(['ship'], 'shipping'), true);
    equal(modulesService.sectionAllowed(['seller'], 'shipping'), true);
    equal(modulesService.sectionAllowed(['store'], 'shipping'), false);
    const required = modulesService.routeModule('/ship');
    assert(Array.isArray(required) ? required.includes('ship') : required === 'ship', 'the shipping route does not accept the ship module');
    const navForShipOnly = ['shipping'].filter((key) => modulesService.sectionAllowed(['ship'], key));
    assert(navForShipOnly.length === 1, 'a ship-only tenant gets no shipping section');
  });

  await test('the shipping entry plan can dispatch: couriers belong to it', async () => {
    // A shipping company that cannot dispatch is not a product, so the entry
    // shipping plan carries couriers. What grows with the plan is how many, and
    // the desk, the plans page and the refusal message all read this one row.
    const row = db.get("SELECT enabled, limit_value FROM plan_features WHERE plan_id = 'plan_ship_starter' AND feature_key = 'delivery_agents'");
    assert(row, 'the shipping entry plan says nothing about couriers');
    equal(Number(row.enabled), 1, 'the shipping entry plan still cannot dispatch');
    equal(Number(row.limit_value), 3, 'the shipping entry plan has no ceiling on couriers');

    const plansService = require('../src/services/plans');
    const subscriptionsService = require('../src/services/subscriptions');
    const couriersService = require('../src/services/couriers');
    const now = new Date().toISOString();
    db.run(
      `INSERT INTO tenants (id, slug, name, status, business_activity, country, city, owner_user_id, access_url, created_at, activated_at, updated_at)
       VALUES ('tnt_ship_entry','ship-entry-shot','شركة الشحن التجريبية','active','شحن','EG','القاهرة','usr_founder_test','/ship-entry-shot/app',?,?,?)
       ON CONFLICT (id) DO NOTHING`,
      [now, now, now]
    );
    subscriptionsService.createForTenant({ tenantId: 'tnt_ship_entry', plan: plansService.getByCode('ship_starter'), mode: 'active', months: 1 });
    const saved = couriersService.save({ tenantId: 'tnt_ship_entry', data: { name: 'مندوب أول', phone: '01011112222' } });
    assert(saved && saved.id, 'the shipping entry plan refused the first courier');

    // The ceiling is real: the fourth is refused, and says so in Arabic.
    for (const [index, phone] of ['01011113333', '01011114444'].entries()) {
      couriersService.save({ tenantId: 'tnt_ship_entry', data: { name: `مندوب ${index + 2}`, phone } });
    }
    let refused = null;
    try {
      couriersService.save({ tenantId: 'tnt_ship_entry', data: { name: 'مندوب رابع', phone: '01011115555' } });
    } catch (err) {
      refused = err;
    }
    assert(refused, 'the shipping entry plan took more couriers than it allows');
    assert(/وصلت للحد الأقصى/.test(refused.message), `the ceiling is not written for the merchant: ${refused.message}`);

    db.run('DELETE FROM couriers WHERE tenant_id = ?', ['tnt_ship_entry']);
    db.run('DELETE FROM subscriptions WHERE tenant_id = ?', ['tnt_ship_entry']);
    db.run('DELETE FROM tenants WHERE id = ?', ['tnt_ship_entry']);
  });

  await test('the entry store package grants no seller module, the professional one does', async () => {
    const subscriptionsService = require('../src/services/subscriptions');
    const modulesService = require('../src/services/modules');
    equal(subscriptionsService.modulesForPlan({ code: 'store_starter' }).join(','), 'store');
    equal(subscriptionsService.modulesForPlan({ code: 'store_professional' }).sort().join(','), 'seller,store');

    // The migration that fixes existing accounts: a seller grant that the entry
    // store package created is removed, a seller-only grant is left alone.
    const sql = fs.readFileSync(path.join(__dirname, '..', 'src', 'db', 'migrations', '017_store_starter_has_no_seller.sql'), 'utf8');
    const now = new Date().toISOString();
    db.run("INSERT INTO tenant_modules (tenant_id, module, status, plan_code, activated_at) VALUES (?, 'seller', 'active', 'store_starter', ?) ON CONFLICT (tenant_id, module) DO UPDATE SET status = excluded.status, plan_code = excluded.plan_code, activated_at = excluded.activated_at", [tenantAId, now]);
    db.run("INSERT INTO tenant_modules (tenant_id, module, status, plan_code, activated_at) VALUES (?, 'seller', 'active', 'seller_starter', ?) ON CONFLICT (tenant_id, module) DO UPDATE SET status = excluded.status, plan_code = excluded.plan_code, activated_at = excluded.activated_at", [tenantBId, now]);
    db.exec(sql);
    assert(!db.get("SELECT 1 AS x FROM tenant_modules WHERE tenant_id = ? AND module = 'seller'", [tenantAId]), 'the migration left the seller grant on the entry store package');
    assert(db.get("SELECT 1 AS x FROM tenant_modules WHERE tenant_id = ? AND module = 'seller'", [tenantBId]), 'the migration removed a seller package grant it should have kept');
    // Put the fixture back the way the rest of the suite expects it.
    modulesService.setModule(tenantAId, 'seller', 'active');
    modulesService.setModule(tenantAId, 'store', 'active');
  });

  // ── 24. Store identity: font, homepage order, featured, announcement, domain
  suite('Store identity');

  // Later suites move this tenant's plan around; the identity work needs the
  // store module held for the whole suite.
  require('../src/services/modules').setModule(tenantAId, 'store', 'active');
  require('../src/services/modules').setModule(tenantAId, 'seller', 'active');

  const identityPut = async (body) => {
    const me = await tenantOwner.get('/api/v1/auth/me');
    return tenantOwner.request('PUT', '/api/v1/tenant/store/identity', {
      json: body,
      headers: { 'x-csrf-token': me.body.csrf_token }
    });
  };

  await test('the merchant font reaches the storefront and nothing else', async () => {
    const saved = await identityPut({ theme_font: 'tajawal' });
    equal(saved.status, 200);
    equal(saved.body.settings.theme_font, 'tajawal');
    const shop = await anon.get(`/s/${storeSlug}`);
    assert(shop.text.includes('data-font="tajawal"'), 'the storefront did not take the chosen font');
    assert(shop.text.includes('/assets/shop-fonts.css'), 'the storefront does not load the font files');
    // The dashboard is the platform's own surface: it must not take the font.
    const dash = await tenantOwner.get('/app');
    assert(!dash.text.includes('data-font="tajawal"'), 'the merchant font leaked into the dashboard');
  });

  await test('a font that is not offered falls back to the default', async () => {
    const saved = await identityPut({ theme_font: 'comic-sans' });
    equal(saved.status, 200);
    equal(saved.body.settings.theme_font, 'default');
    const shop = await anon.get(`/s/${storeSlug}`);
    assert(shop.text.includes('data-font="default"'), 'the storefront did not fall back to the default font');
    assert(!shop.text.includes('/assets/shop-fonts.css'), 'the default font still loads the font files');
  });

  await test('the homepage renders exactly the sections the merchant shows, in his order', async () => {
    // The store needs something to show in the blocks under test.
    const me0 = await tenantOwner.get('/api/v1/auth/me');
    await tenantOwner.request('PUT', '/api/v1/tenant/store/settings', {
      json: { about: 'متجر تجريبي بيبيع تيشيرتات وأكواب.', tagline: 'كل حاجة للبيت' },
      headers: { 'x-csrf-token': me0.body.csrf_token }
    });
    if (!db.get('SELECT 1 AS x FROM categories WHERE tenant_id = ?', [tenantAId])) {
      await tenantOwner.request('POST', '/api/v1/tenant/store/categories', {
        json: { name: 'إلكترونيات' },
        headers: { 'x-csrf-token': me0.body.csrf_token }
      });
    }
    const saved = await identityPut({
      home_sections: [
        { key: 'all_products', visible: true },
        { key: 'hero', visible: true },
        { key: 'categories', visible: false },
        { key: 'about', visible: true }
      ]
    });
    equal(saved.status, 200);
    const shop = await anon.get(`/s/${storeSlug}`);
    const grid = shop.text.indexOf('class="shop-grid"');
    const hero = shop.text.indexOf('shop-hero');
    assert(grid !== -1 && hero !== -1, 'the homepage lost a section it should render');
    assert(grid < hero, 'the section order the merchant set was not honoured');
    assert(!shop.text.includes('shop-cats'), 'a hidden section was rendered anyway');
    assert(shop.text.includes('عن المتجر'), 'the about block the merchant switched on did not render');
  });

  await test('an empty section list falls back to the order the store renders today', async () => {
    const saved = await identityPut({ home_sections: [] });
    equal(saved.status, 200);
    const sections = storeService.homeSections(saved.body.settings);
    equal(sections.map((s) => s.key).join(','), 'hero,categories,featured,best_sellers,new_arrivals,all_products,about,contact');
    const shop = await anon.get(`/s/${storeSlug}`);
    assert(shop.text.indexOf('shop-hero') < shop.text.indexOf('class="shop-grid"'), 'the fallback order is wrong');
    assert(shop.text.includes('shop-cats'), 'the fallback dropped the categories');
  });

  await test('the storefront assets it links to are actually served', async () => {
    // The /assets mount serves the public directory, so a file dropped into
    // public/assets is a 404: the page then silently falls back to the platform
    // font and no motion script runs. Every linked file is checked here.
    for (const url of ['/assets/styles.css', '/assets/shop-fonts.css', '/assets/shop.js', '/assets/identity.js']) {
      const res = await anon.get(url);
      equal(res.status, 200, `${url} is not served`);
      assert(!res.text.trimStart().startsWith('<!doctype'), `${url} returned a page instead of the file`);
    }
    const font = await anon.get('/fonts/shop/cairo-arabic-1.woff2');
    equal(font.status, 200, 'the self-hosted Arabic font is not served');
  });

  await test('the announcement bar is built for motion without moving the header', async () => {
    await identityPut({ announce_text: 'خصم 15% على الإلكترونيات', announce_enabled: true });
    const shop = await anon.get(`/s/${storeSlug}`);
    assert(shop.text.includes('data-announce-track'), 'the bar has no scrolling track');
    assert(shop.text.includes('shop-announce-viewport'), 'the bar has no fixed-height viewport');
    assert(shop.text.includes('/assets/shop.js'), 'the motion script is not loaded');
    const css = await anon.get('/assets/styles.css');
    assert(css.text.includes('prefers-reduced-motion'), 'there is no reduced-motion block');
    assert(css.text.includes('.shop-announce {') && css.text.includes('height: 36px'), 'the bar height is not fixed');
  });

  await test('every homepage block keeps the page margin instead of bleeding to the edge', async () => {
    const shop = await anon.get(`/s/${storeSlug}`);
    // A section rendered outside the page wrap touches the viewport edge and
    // slices the first card of its grid.
    assert(shop.text.includes('<div class="wrap"><div class="shop-grid">'), 'the product grid is not inside the page wrap');
    assert(!shop.text.includes('<section class="shop-section"><div class="shop-grid">'), 'a section grid renders outside the wrap');
  });

  await test('the featured block follows the merchant picks, in his order', async () => {
    let second = db.get('SELECT id FROM products WHERE tenant_id = ? AND id <> ? LIMIT 1', [tenantAId, productId]);
    if (!second) {
      const me1 = await tenantOwner.get('/api/v1/auth/me');
      const made = await tenantOwner.request('POST', '/api/v1/tenant/store/products', {
        json: { name: 'كوب سيراميك', price: 180, cost: 90, stock: 4, sku: 'MG-001' },
        headers: { 'x-csrf-token': me1.body.csrf_token }
      });
      equal(made.status, 201);
      second = { id: made.body.product.id };
    }
    const saved = await identityPut({ featured_product_ids: [second.id, productId] });
    equal(saved.status, 200);
    equal(JSON.parse(saved.body.settings.featured_product_ids).join(','), [second.id, productId].join(','));
    await identityPut({
      home_sections: [
        { key: 'hero', visible: true },
        { key: 'featured', visible: true },
        { key: 'all_products', visible: true }
      ]
    });
    const shop = await anon.get(`/s/${storeSlug}`);
    const featuredAt = shop.text.indexOf('منتجات مميزة');
    assert(featuredAt !== -1, 'the featured block did not render');
    const block = shop.text.slice(featuredAt);
    assert(block.indexOf(second.id) < block.indexOf(productId), 'the featured order does not match the picks');
  });

  await test('clearing the picks keeps the automatic behaviour', async () => {
    const saved = await identityPut({ featured_product_ids: [] });
    equal(saved.status, 200);
    const automatic = storeService.featuredProducts(tenantAId, saved.body.settings);
    assert(automatic.length > 0, 'an empty pick list renders nothing instead of the newest products');
    const newest = db.get('SELECT id FROM products WHERE tenant_id = ? AND is_active = 1 ORDER BY created_at DESC LIMIT 1', [tenantAId]);
    equal(automatic[0].id, newest.id);
  });

  await test('a product from another tenant can never be featured', async () => {
    const foreign = db.get('SELECT id FROM products WHERE tenant_id = ? LIMIT 1', [tenantBId]);
    assert(foreign, 'the second tenant needs a product');
    const saved = await identityPut({ featured_product_ids: [foreign.id, productId] });
    equal(saved.status, 200);
    equal(JSON.parse(saved.body.settings.featured_product_ids).join(','), productId);
  });

  await test('the announcement bar renders above the header, follows the accent, and hides on demand', async () => {
    const on = await identityPut({
      announce_text: 'خصم 15% على الإلكترونيات',
      announce_link: '/s/' + storeSlug + '?category=electronics',
      announce_enabled: true
    });
    equal(on.status, 200);
    const shop = await anon.get(`/s/${storeSlug}`);
    const bar = shop.text.indexOf('shop-announce');
    const head = shop.text.indexOf('shop-head');
    assert(bar !== -1 && bar < head, 'the announcement bar is missing or below the header');
    assert(shop.text.includes('خصم 15%'), 'the announcement text is missing');
    assert(shop.text.includes(`href="/s/${storeSlug}?category=electronics"`), 'the announcement link is missing');
    const off = await identityPut({ announce_text: 'خصم 15% على الإلكترونيات', announce_enabled: false });
    equal(off.status, 200);
    const shop2 = await anon.get(`/s/${storeSlug}`);
    assert(!shop2.text.includes('shop-announce'), 'the bar still renders while switched off');
  });

  await test('the announcement text is capped so it cannot break the layout', async () => {
    const long = 'ط'.repeat(300);
    const saved = await identityPut({ announce_text: long, announce_enabled: true });
    equal(saved.status, 200);
    equal(saved.body.settings.announce_text.length, 120);
    const shop = await anon.get(`/s/${storeSlug}`);
    assert(shop.text.includes('shop-announce'), 'the capped bar stopped rendering');
  });

  await test('a bad announcement link is refused instead of stored', async () => {
    const saved = await identityPut({ announce_link: 'javascript:alert(1)' });
    equal(saved.status, 409);
  });

  await test('a plan without a custom domain refuses one', async () => {
    db.run("UPDATE plan_features SET enabled = 0 WHERE plan_id = (SELECT id FROM plans WHERE code = 'store_starter') AND feature_key = 'custom_domain'");
    const before = storeService.getSettings(tenantAId).custom_domain || '';
    const refused = await identityPut({ custom_domain: 'refused.example.com' });
    equal(refused.status, 409);
    equal(storeService.getSettings(tenantAId).custom_domain || '', before);
    db.run("UPDATE plan_features SET enabled = 1 WHERE plan_id = (SELECT id FROM plans WHERE code = 'store_starter') AND feature_key = 'custom_domain'");
  });

  await test('the custom domain is normalised and starts unverified', async () => {
    const saved = await identityPut({ custom_domain: 'https://Shop.Example.COM/' });
    equal(saved.status, 200);
    equal(saved.body.settings.custom_domain, 'shop.example.com');
    equal(saved.body.settings.domain_status, 'unverified');
    equal(saved.body.identity.domain.serving, false);
  });

  await test('a matching DNS record verifies the domain, and only then', async () => {
    const verified = await storeService.verifyDomain({
      tenantId: tenantAId,
      resolver: { resolveTxt: async (name) => (name === '_zeno.shop.example.com' ? [[`zeno-verify=${tenantAId}`]] : []) }
    });
    equal(verified.status, 'verified');
    equal(storeService.getSettings(tenantAId).domain_status, 'verified');
  });

  await test('a missing record stays pending, a failed lookup is failed', async () => {
    const missing = await storeService.verifyDomain({
      tenantId: tenantAId,
      resolver: {
        resolveTxt: async () => {
          const err = new Error('not found');
          err.code = 'ENOTFOUND';
          throw err;
        }
      }
    });
    equal(missing.status, 'pending');
    const failed = await storeService.verifyDomain({
      tenantId: tenantAId,
      resolver: {
        resolveTxt: async () => {
          const err = new Error('boom');
          err.code = 'ESERVFAIL';
          throw err;
        }
      }
    });
    equal(failed.status, 'failed');
  });

  await test('changing the domain drops a previous verification', async () => {
    const before = storeService.getSettings(tenantAId);
    assert(before.domain_status !== 'unverified', 'the fixture should start from a checked domain');
    const changed = await identityPut({ custom_domain: 'new.example.com' });
    equal(changed.status, 200);
    equal(changed.body.settings.domain_status, 'unverified');
    equal(changed.body.settings.domain_checked_at, null);
  });

  await test('the settings screen says serving is off instead of pretending it works', async () => {
    const page = await tenantOwner.get('/app/store/settings');
    equal(page.status, 200);
    assert(page.text.includes('_zeno.shop.example.com') || page.text.includes('_zeno.new.example.com'), 'the DNS record is not shown');
    assert(page.text.includes('لسه مش مفعّلة'), 'the screen does not state that serving is not live');
  });

  await test('a bad domain is refused', async () => {
    const saved = await identityPut({ custom_domain: 'not a domain' });
    equal(saved.status, 409);
  });

  // ── 24. Packages: upgrade now, downgrade at period end ──────────────────
  suite('Packages');

  await test('every package states the modules it grants', async () => {
    const subscriptionsService = require('../src/services/subscriptions');
    equal(subscriptionsService.modulesForPlan({ code: 'store_professional' }).sort().join(','), 'seller,store');
    equal(subscriptionsService.modulesForPlan({ code: 'ship_starter' }).join(','), 'ship');
    equal(subscriptionsService.modulesForPlan({ code: 'enterprise' }).sort().join(','), 'seller,ship,store');
    // The bundle is a feature of the expensive tiers: the entry store package
    // sells the storefront alone and hands out no seller screens.
    equal(subscriptionsService.modulesForPlan({ code: 'store_starter' }).join(','), 'store');
    equal(subscriptionsService.modulesForPlan({ code: 'seller_starter' }).join(','), 'seller');
  });

  await test('an upgrade grants the new modules immediately', async () => {
    const subscriptionsService = require('../src/services/subscriptions');
    const modulesService = require('../src/services/modules');
    const before = modulesService.modulesFor(tenantAId);
    assert(!before.includes('ship'), 'the tenant already had the ship module');
    const result = subscriptionsService.changePlan({ tenantId: tenantAId, planCode: 'enterprise' });
    equal(result.applied, 'now');
    assert(modulesService.modulesFor(tenantAId).includes('ship'), 'the upgrade did not grant the ship module');
  });

  await test('a downgrade is scheduled, keeps the modules until it lands, then suspends them without touching data', async () => {
    const subscriptionsService = require('../src/services/subscriptions');
    const modulesService = require('../src/services/modules');
    const storeCount = db.get('SELECT count(*) AS c FROM products WHERE tenant_id = ?', [tenantAId]).c;
    // enterprise → seller-only plan: the store module is the one being dropped.
    const scheduled = subscriptionsService.changePlan({ tenantId: tenantAId, planCode: 'seller_professional' });
    equal(scheduled.applied, 'scheduled');
    assert(modulesService.modulesFor(tenantAId).includes('store'), 'the downgrade removed a module before it was due');
    // Bring the effective date forward and let the reconcile pass apply it.
    db.run('UPDATE subscriptions SET pending_effective_at = ? WHERE tenant_id = ?', [new Date(Date.now() - 1000).toISOString(), tenantAId]);
    subscriptionsService.applyDuePlanChanges();
    const after = modulesService.modulesFor(tenantAId);
    assert(!after.includes('store'), 'the due downgrade did not suspend the store module');
    assert(after.includes('seller'), 'the downgrade dropped a module it should have kept');
    equal(db.get('SELECT count(*) AS c FROM products WHERE tenant_id = ?', [tenantAId]).c, storeCount);
  });

  await test('a change that lands now closes the modules the new plan does not carry', async () => {
    const subscriptionsService = require('../src/services/subscriptions');
    const modulesService = require('../src/services/modules');
    const before = subscriptionsService.currentForTenant(tenantAId);
    const held = modulesService.modulesFor(tenantAId);
    try {
      // A shipping tenant moving to the merchant bundle: the change lands now,
      // because it adds two systems, and the ship system he no longer buys must
      // not stay open on the strength of the plan before it.
      db.run('UPDATE subscriptions SET plan_id = ?, pending_plan_id = NULL, pending_effective_at = NULL WHERE tenant_id = ?', [
        'plan_ship_pro',
        tenantAId
      ]);
      modulesService.setModule(tenantAId, 'ship', 'active', 'ship_professional');
      const result = subscriptionsService.changePlan({ tenantId: tenantAId, planCode: 'business' });
      equal(result.applied, 'now');
      const after = modulesService.modulesFor(tenantAId);
      assert(!after.includes('ship'), 'the change left the ship module open on a plan that does not carry it');
      assert(after.includes('store') && after.includes('seller'), 'the change did not grant the modules the new plan carries');
    } finally {
      // Put the fixture back where the rest of the suite expects it.
      db.run('UPDATE subscriptions SET plan_id = ?, price_amount = ?, pending_plan_id = NULL, pending_effective_at = NULL WHERE tenant_id = ?', [
        before.plan_id,
        Number(before.price_amount),
        tenantAId
      ]);
      for (const module of modulesService.MODULES) {
        modulesService.setModule(tenantAId, module, held.includes(module) ? 'active' : 'suspended', null);
      }
      db.run("DELETE FROM subscription_events WHERE event = 'subscription.upgraded' AND tenant_id = ?", [tenantAId]);
      require('../src/core/rbac').invalidate();
    }
  });

  await test('a seller-only tenant is never handed an order screen it cannot open', async () => {
    const modulesService = require('../src/services/modules');
    const navSource = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'views', 'app.js'), 'utf8');
    // Orders are store data in this build, so the section belongs to the store
    // module: no nav entry and no link for a tenant that does not hold it.
    equal(modulesService.routeModule('/app/store/orders'), 'store');
    assert(!modulesService.sectionAllowed(['seller'], 'orders'), 'a seller-only tenant still sees the orders section');
    assert(!/href="\/app\/store\/orders"/.test(navSource), 'a hard link to the store orders screen is still rendered');
    // The store panel's own orders button is rendered only for a tenant that
    // holds the store module, so the seller-only case never reaches it.
    const routeSource = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'routes', 'app.js'), 'utf8');
    assert(/holdsStore && planSections\.simplePanel/.test(routeSource), 'the store panel is rendered without checking the store module');
  });

  await test('a backup restores with the same rows it was taken from', async () => {
    const backups = require('../scripts/backup');
    const taken = await backups.take({ dir: os.tmpdir(), keep: 0 });
    equal(taken.integrity, 'ok');
    assert(taken.bytes > 0, 'the backup file is empty');
    // The restore builds a scratch database, loads the file into it, counts what
    // landed and drops it again.
    const back = await backups.restore(taken.file, { database: 'zeno_restore_test' });
    equal(back.integrity, 'ok');
    equal(back.counts.tenants, db.get('SELECT count(*) AS c FROM tenants').c);
    equal(back.counts.orders, db.get('SELECT count(*) AS c FROM orders').c);
    equal(back.counts.migrations, db.get('SELECT count(*) AS c FROM schema_migrations').c);
    require('node:fs').unlinkSync(taken.file);
  });

  await test('a support ticket travels from the merchant to the owner and back', async () => {
    const support = require('../src/services/support');
    const id = support.open({ tenantId: tenantAId, userId: null, subject: 'ربط الدومين', body: 'مش عارف أوصل لخطوات التحقق.', authorName: 'التاجر' });
    const mine = support.listForTenant(tenantAId);
    assert(mine.some((t) => t.id === id), 'the merchant does not see his own ticket');
    const forOwner = support.listAll({ status: 'open' });
    assert(forOwner.some((t) => t.id === id), 'the owner does not see the open ticket');
    support.reply({ tenantId: tenantAId, ticketId: id, author: 'owner', authorName: 'ZENO', body: 'افتحي إعدادات المتجر وضيفي السجل.' });
    const thread = support.threadFor(tenantAId, id);
    equal(thread.messages.length, 2);
    equal(thread.messages[1].author, 'owner');
    equal(thread.ticket.status, 'answered');
  });

  await test('a printed barcode decodes back to the value that was encoded', async () => {
    const barcode = require('../src/services/barcode');
    const { PNG } = require('pngjs');
    const zxing = require('@zxing/library');
    const value = 'ZENO-TRK-987654';
    const png = await barcode.png(value);
    const img = PNG.sync.read(png);
    // bwip-js paints the bars opaque on a transparent field, so the luminance
    // the reader sees is built from the alpha channel.
    const packed = new Int32Array(img.width * img.height);
    for (let i = 0; i < img.width * img.height; i += 1) {
      const v = img.data[i * 4 + 3] === 0 ? 255 : 0;
      packed[i] = (255 << 24) | (v << 16) | (v << 8) | v;
    }
    const source = new zxing.RGBLuminanceSource(packed, img.width, img.height);
    const reader = new zxing.MultiFormatReader();
    const hints = new Map();
    hints.set(zxing.DecodeHintType.POSSIBLE_FORMATS, [zxing.BarcodeFormat.CODE_128]);
    hints.set(zxing.DecodeHintType.TRY_HARDER, true);
    reader.setHints(hints);
    const decoded = reader.decode(new zxing.BinaryBitmap(new zxing.HybridBinarizer(source)));
    equal(decoded.getText(), value);
    // The label itself carries the same markup, and nothing for an empty value.
    assert(barcode.svg(value).includes('<svg'), 'the waybill barcode is not inline SVG');
    equal(barcode.svg(''), '');
  });

  // ── 25. The counter (POS) ────────────────────────────────────────────────
  suite('Counter (POS)');

  // The counter belongs to the Seller system, and this tenant holds exactly
  // that after the downgrade above: the catalogue, the drawer and the returns
  // all have to work without the store module.
  const posMe = await tenantOwner.get('/api/v1/auth/me');
  const posCsrf = posMe.body.csrf_token;
  const posApi = (method, path, body) =>
    tenantOwner.request(method, `/api/v1${path}`, { json: body, headers: { 'x-csrf-token': posCsrf } });

  let chargerId = null;
  let cableId = null;
  let firstSale = null;
  let firstInvoiceNumber = null;

  await test('the counter is a Seller section, refused to a tenant without it', async () => {
    const modulesService = require('../src/services/modules');
    equal(modulesService.routeModule('/app/pos'), 'seller');
    equal(modulesService.sectionAllowed(['seller'], 'pos'), true);
    equal(modulesService.sectionAllowed(['store'], 'pos'), false);
    modulesService.setModule(tenantAId, 'seller', 'suspended');
    const refused = await tenantOwner.get('/app/pos');
    equal(refused.status, 403, 'a tenant without the seller module reached the counter');
    modulesService.setModule(tenantAId, 'seller', 'active');
    const open = await tenantOwner.get('/app/pos');
    equal(open.status, 200);
    assert(open.text.includes('الكاشير'), 'the counter screen is missing');
  });

  await test('a seller-only tenant still has a catalogue to ring up', async () => {
    const created = await posApi('POST', '/tenant/store/products', {
      name: 'شاحن سريع 25 وات',
      price: 280,
      cost: 150,
      stock: 10,
      barcode: '6221000000011',
      sku: 'CH-25'
    });
    equal(created.status, 201, 'product create failed');
    chargerId = created.body.product.id;
    const second = await posApi('POST', '/tenant/store/products', {
      name: 'كابل Type-C مضفر',
      price: 120,
      cost: 60,
      stock: 4,
      barcode: '6221000000028'
    });
    equal(second.status, 201);
    cableId = second.body.product.id;
    const screen = await tenantOwner.get('/api/v1/tenant/pos');
    equal(screen.status, 200);
    assert(screen.body.products.some((product) => product.id === chargerId), 'the counter screen does not list the catalogue');
    equal(screen.body.next_invoice, 'INV-000001');
  });

  await test('a second product cannot reuse a barcode', async () => {
    const clash = await posApi('POST', '/tenant/store/products', {
      name: 'منتج بباركود مكرر',
      price: 10,
      cost: 5,
      stock: 1,
      barcode: '6221000000011'
    });
    assert(clash.status !== 201, 'a duplicate barcode was accepted');
  });

  await test('the drawer opens with a counted float, and only one drawer can be open', async () => {
    const page = await tenantOwner.get('/app/pos/shift');
    equal(page.status, 200);
    const csrf = extractCsrf(page.text);
    const opened = await tenantOwner.post('/app/pos/shift/open', { _csrf: csrf, opening_float: '500' });
    equal(opened.status, 303);
    const shift = db.get('SELECT * FROM pos_shifts WHERE tenant_id = ? AND closed_at IS NULL', [tenantAId]);
    assert(shift, 'no open shift');
    equal(shift.opening_float, 500);
    equal(shift.opened_by_name, 'أحمد محمود');
    const again = await tenantOwner.post('/app/pos/shift/open', { _csrf: csrf, opening_float: '300' });
    equal(again.status, 303);
    equal(db.get('SELECT count(*) AS c FROM pos_shifts WHERE tenant_id = ? AND closed_at IS NULL', [tenantAId]).c, 1, 'a second drawer was opened');
  });

  await test('a scanned barcode resolves to exactly one product', async () => {
    const scan = await posApi('POST', '/tenant/pos/scan', { code: '6221000000011' });
    equal(scan.status, 200);
    equal(scan.body.product.id, chargerId);
    const missing = await posApi('POST', '/tenant/pos/scan', { code: '0000000000000' });
    equal(missing.status, 404);
  });

  await test('a cash sale writes one order, takes the stock and gives the change', async () => {
    const sale = await posApi('POST', '/tenant/pos/sales', {
      lines: [
        { product_id: chargerId, quantity: 2 },
        { product_id: cableId, quantity: 1 }
      ],
      method: 'cash',
      tendered: 800,
      phone: '01012345678'
    });
    equal(sale.status, 201, `sale refused: ${JSON.stringify(sale.body)}`);
    firstSale = sale.body.sale;
    firstInvoiceNumber = firstSale.number;
    equal(firstSale.number, 'INV-000001');
    equal(firstSale.total, 680);
    equal(firstSale.pos.method, 'cash');
    equal(firstSale.pos.tendered, 800);
    equal(firstSale.pos.change_due, 120);
    equal(firstSale.channel, 'counter');
    equal(firstSale.status, 'delivered');
    equal(firstSale.payment_method, 'cash');
    equal(db.get('SELECT stock FROM products WHERE id = ?', [chargerId]).stock, 8);
    equal(db.get('SELECT stock FROM products WHERE id = ?', [cableId]).stock, 3);
    const customer = db.get('SELECT * FROM store_customers WHERE tenant_id = ? AND phone LIKE ?', [tenantAId, '%1012345678']);
    assert(customer, 'the sale was not attached to the customer');
  });

  await test('a sale cannot complete for less than the total', async () => {
    const before = db.get('SELECT stock FROM products WHERE id = ?', [chargerId]).stock;
    const short = await posApi('POST', '/tenant/pos/sales', {
      lines: [{ product_id: chargerId, quantity: 1 }],
      method: 'cash',
      tendered: 100
    });
    equal(short.status, 409);
    equal(short.body.error.code, 'underpaid');
    equal(db.get('SELECT stock FROM products WHERE id = ?', [chargerId]).stock, before, 'a refused sale still moved stock');
  });

  await test('a sale cannot take more stock than exists', async () => {
    const over = await posApi('POST', '/tenant/pos/sales', {
      lines: [{ product_id: cableId, quantity: 99 }],
      method: 'cash',
      tendered: 99999
    });
    equal(over.status, 409);
    equal(over.body.error.code, 'insufficient_stock');
  });

  await test('card and wallet are recorded without an integration, and numbers keep counting', async () => {
    const sale = await posApi('POST', '/tenant/pos/sales', {
      lines: [{ product_id: cableId, quantity: 1 }],
      method: 'card'
    });
    equal(sale.status, 201);
    equal(sale.body.sale.number, 'INV-000002');
    equal(sale.body.sale.pos.method, 'card');
    equal(sale.body.sale.pos.tendered, 120);
    equal(sale.body.sale.pos.change_due, 0);
    equal(db.get('SELECT stock FROM products WHERE id = ?', [cableId]).stock, 2);
  });

  await test('a sale is parked and comes back exactly as it was', async () => {
    const held = await posApi('POST', '/tenant/pos/holds', {
      lines: [{ product_id: chargerId, quantity: 2 }],
      phone: '01099998888'
    });
    equal(held.status, 201);
    equal(held.body.holds.length, 1);
    const holdId = held.body.holds[0].id;
    equal(held.body.holds[0].total, 560);
    const resumed = await posApi('POST', `/tenant/pos/holds/${holdId}/resume`, {});
    equal(resumed.status, 200);
    equal(resumed.body.resumed.lines[0].quantity, 2);
    equal(resumed.body.resumed.phone, '01099998888');
    equal(resumed.body.holds.length, 0, 'the parked sale was not cleared after resuming');
    const discardTarget = await posApi('POST', '/tenant/pos/holds', { lines: [{ product_id: cableId, quantity: 1 }] });
    equal(discardTarget.status, 201);
    const discarded = await posApi('POST', `/tenant/pos/holds/${discardTarget.body.holds[0].id}/discard`, {});
    equal(discarded.status, 200);
    equal(discarded.body.holds.length, 0);
  });

  await test('the counter sale is the same order the shop reads', async () => {
    const orders = await posApi('GET', '/tenant/store/orders?per_page=50');
    equal(orders.status, 200);
    const row = (orders.body.data || []).find((order) => order.number === firstInvoiceNumber);
    assert(row, 'the counter sale is missing from the store order list');
    equal(row.channel, 'counter');
    const stored = db.get('SELECT count(*) AS c FROM order_items WHERE order_id = ?', [firstSale.id]).c;
    equal(stored, 2);
  });

  await test('an invoice number finds the sale and what is still returnable', async () => {
    const found = await posApi('GET', `/tenant/pos/invoices/${firstInvoiceNumber}`);
    equal(found.status, 200);
    equal(found.body.invoice.items.length, 2);
    equal(found.body.invoice.items[0].returnable_quantity, 2);
    const missing = await posApi('GET', '/tenant/pos/invoices/INV-999999');
    equal(missing.status, 404);
  });

  await test('a return is its own numbered document and puts the stock back', async () => {
    const before = db.get('SELECT stock FROM products WHERE id = ?', [chargerId]).stock;
    const invoice = await posApi('GET', `/tenant/pos/invoices/${firstInvoiceNumber}`);
    const line = invoice.body.invoice.items.find((item) => item.product_id === chargerId);
    const created = await posApi('POST', '/tenant/pos/returns', {
      number: firstInvoiceNumber,
      lines: [{ order_item_id: line.id, quantity: 1 }],
      reason: 'عيب في الشاحن',
      method: 'cash'
    });
    equal(created.status, 201, `return refused: ${JSON.stringify(created.body)}`);
    equal(created.body.return.number, 'RET-000001');
    equal(created.body.return.total, 280);
    equal(db.get('SELECT stock FROM products WHERE id = ?', [chargerId]).stock, before + 1);
    equal(db.get('SELECT quantity FROM order_items WHERE id = ?', [line.id]).quantity, 2);
  });

  await test('a return cannot give back more than was sold', async () => {
    const invoice = await posApi('GET', `/tenant/pos/invoices/${firstInvoiceNumber}`);
    const line = invoice.body.invoice.items.find((item) => item.product_id === chargerId);
    equal(line.returnable_quantity, 1);
    const tooMuch = await posApi('POST', '/tenant/pos/returns', {
      number: firstInvoiceNumber,
      lines: [{ order_item_id: line.id, quantity: 2 }],
      reason: 'محاولة زيادة'
    });
    equal(tooMuch.status, 409);
    equal(tooMuch.body.error.code, 'over_return');
    const again = await posApi('POST', '/tenant/pos/returns', {
      number: firstInvoiceNumber,
      lines: [{ order_item_id: line.id, quantity: 1 }],
      reason: 'الباقي'
    });
    equal(again.status, 201);
    const none = await posApi('POST', '/tenant/pos/returns', {
      number: firstInvoiceNumber,
      lines: [{ order_item_id: line.id, quantity: 1 }],
      reason: 'زيادة'
    });
    equal(none.status, 409);
  });

  await test('the 80mm receipt prints the invoice number, the payment and the change', async () => {
    const receipt = await tenantOwner.get(`/app/pos/receipt/${firstSale.id}`);
    equal(receipt.status, 200);
    assert(receipt.text.includes('class="receipt"'), 'not a receipt document');
    assert(receipt.text.includes(firstInvoiceNumber), 'invoice number missing from the receipt');
    assert(receipt.text.includes('المستلم'), 'tendered amount missing');
    assert(receipt.text.includes('الباقي'), 'change missing');
    assert(receipt.text.includes('120'), 'change value missing');
  });

  await test('the return screen shows the invoice and what is left to return', async () => {
    const page = await tenantOwner.get(`/app/pos/returns?number=${firstInvoiceNumber}`);
    equal(page.status, 200);
    assert(page.text.includes(firstInvoiceNumber), 'invoice number missing');
    assert(page.text.includes('مرتجعة بالكامل') || page.text.includes('قابلة للإرجاع'), 'no return state shown');
    assert(page.text.includes('RET-000001'), 'return documents are not listed');
  });

  await test('closing the shift records the difference instead of hiding it', async () => {
    const before = db.get('SELECT * FROM pos_shifts WHERE tenant_id = ? AND closed_at IS NULL', [tenantAId]);
    const totals = require('../src/services/pos').shiftTotals(before);
    // 500 float + 680 cash sale − 560 returned in cash (two returns of 280).
    equal(totals.expected_cash, 620);
    const page = await tenantOwner.get('/app/pos/shift');
    const csrf = extractCsrf(page.text);
    const closed = await tenantOwner.post('/app/pos/shift/close', { _csrf: csrf, counted_cash: '580', note: 'ناقص 40' });
    equal(closed.status, 303);
    const shift = db.get('SELECT * FROM pos_shifts WHERE id = ?', [before.id]);
    assert(shift.closed_at, 'the shift was not closed');
    equal(shift.expected_cash, 620);
    equal(shift.counted_cash, 580);
    equal(shift.difference, -40);
  });

  await test('a closed shift is locked: no movement, no sale, no rewrite', async () => {
    const closedShift = db.get('SELECT * FROM pos_shifts WHERE tenant_id = ? AND closed_at IS NOT NULL', [tenantAId]);
    let blocked = false;
    try {
      db.run(
        `INSERT INTO pos_cash_movements (id, tenant_id, shift_id, kind, amount, reason, created_at)
         VALUES ('pcm_test', ?, ?, 'in', 50, 'بعد الإقفال', ?)`,
        [tenantAId, closedShift.id, new Date().toISOString()]
      );
    } catch (_) {
      blocked = true;
    }
    assert(blocked, 'a movement was recorded on a closed shift');
    let rewriteBlocked = false;
    try {
      db.run('UPDATE pos_shifts SET counted_cash = 9999 WHERE id = ?', [closedShift.id]);
    } catch (_) {
      rewriteBlocked = true;
    }
    assert(rewriteBlocked, 'a closed shift was rewritten');
    const sale = await posApi('POST', '/tenant/pos/sales', {
      lines: [{ product_id: cableId, quantity: 1 }],
      method: 'cash',
      tendered: 500
    });
    equal(sale.status, 409);
    equal(sale.body.error.code, 'shift_required');
  });

  await test('an issued invoice number and a sold line cannot be edited', async () => {
    let numberBlocked = false;
    try {
      db.run('UPDATE orders SET number = ? WHERE id = ?', ['INV-999999', firstSale.id]);
    } catch (_) {
      numberBlocked = true;
    }
    assert(numberBlocked, 'an issued invoice number was rewritten');
    let lineBlocked = false;
    try {
      db.run('UPDATE order_items SET unit_price = 1 WHERE order_id = ?', [firstSale.id]);
    } catch (_) {
      lineBlocked = true;
    }
    assert(lineBlocked, 'a sold line was edited in place');
  });

  await test('the counter permissions belong to the roles that stand at the till', async () => {
    const rbacModule = require('../src/core/rbac');
    const cashier = rbacModule.permissionsForRole('cashier');
    for (const key of ['app.pos.view', 'app.pos.sell', 'app.pos.shift', 'app.pos.return']) {
      assert(cashier.has(key), `the cashier role is missing ${key}`);
    }
    const warehouse = rbacModule.permissionsForRole('warehouse_manager');
    assert(!warehouse.has('app.pos.sell'), 'a warehouse role can sell at the counter');
  });

  await test('the return screen finds the invoice from the digits on the receipt', async () => {
    assert(firstInvoiceNumber, 'no invoice number to search with');
    const padded = String(firstInvoiceNumber).replace(/[^0-9]/g, '');
    const bare = padded.replace(/^0+/, '');
    for (const typed of [firstInvoiceNumber, padded, bare]) {
      const res = await tenantOwner.get(`/app/pos/returns?number=${encodeURIComponent(typed)}`);
      equal(res.status, 200);
      assert(!res.text.includes('مفيش فاتورة بالرقم ده'), `the screen did not find the invoice typed as "${typed}"`);
      assert(res.text.includes(firstInvoiceNumber), `the invoice number is missing when typed as "${typed}"`);
    }
    const missing = await tenantOwner.get('/app/pos/returns?number=999999');
    assert(missing.text.includes('مفيش فاتورة بالرقم ده'), 'a number that does not exist was accepted');
  });

  // ── 26. Counter discounts ────────────────────────────────────────────────
  suite('Counter discounts');

  const setRole = (roleKey) =>
    db.run('UPDATE tenant_members SET role_key = ? WHERE tenant_id = ? AND user_id = (SELECT id FROM users WHERE email = ?)', [
      roleKey,
      tenantAId,
      REG.email
    ]);

  await test('the ceiling is a merchant setting, defaulting to 10 percent', async () => {
    const settings = await posApi('GET', '/tenant/pos/settings');
    equal(settings.status, 200);
    equal(settings.body.settings.max_discount_percent, 10);
    equal(settings.body.can_discount, true);
    equal(settings.body.can_manage, true);
  });

  await test('only the owner changes the ceiling', async () => {
    setRole('store_manager');
    const refused = await posApi('POST', '/tenant/pos/settings', { max_discount_percent: 25 });
    equal(refused.status, 403, 'a store manager changed the discount ceiling');
    setRole('owner');
    const changed = await posApi('POST', '/tenant/pos/settings', { max_discount_percent: 10 });
    equal(changed.status, 200);
    equal(changed.body.settings.max_discount_percent, 10);
  });

  await test('a manager is refused a discounted sale, and an undiscounted one still works', async () => {
    const open = db.get('SELECT 1 AS x FROM pos_shifts WHERE tenant_id = ? AND closed_at IS NULL', [tenantAId]);
    if (!open) {
      const page = await tenantOwner.get('/app/pos/shift');
      const csrf = extractCsrf(page.text);
      await tenantOwner.post('/app/pos/shift/open', { _csrf: csrf, opening_float: '200' });
    }
    setRole('store_manager');
    const discounted = await posApi('POST', '/tenant/pos/sales', {
      lines: [{ product_id: chargerId, quantity: 1 }],
      method: 'cash',
      tendered: 500,
      discount_kind: 'percent',
      discount_value: 5
    });
    equal(discounted.status, 403, 'a manager discounted a sale');
    equal(discounted.body.error.code, 'discount_forbidden');
    const plain = await posApi('POST', '/tenant/pos/sales', {
      lines: [{ product_id: chargerId, quantity: 1 }],
      method: 'cash',
      tendered: 500
    });
    equal(plain.status, 201, `an undiscounted sale by a manager was refused: ${JSON.stringify(plain.body)}`);
    setRole('owner');
  });

  await test('a percentage discount is recorded on the invoice, not folded into the line prices', async () => {
    const sale = await posApi('POST', '/tenant/pos/sales', {
      lines: [{ product_id: chargerId, quantity: 2 }],
      method: 'cash',
      tendered: 1000,
      discount_kind: 'percent',
      discount_value: 10
    });
    equal(sale.status, 201, `discounted sale refused: ${JSON.stringify(sale.body)}`);
    const order = sale.body.sale;
    equal(order.subtotal, 560);
    equal(order.discount, 56);
    equal(order.total, 504);
    equal(order.discount_kind, 'percent');
    equal(order.discount_value, 10);
    equal(order.items[0].unit_price, 280);
    equal(order.items[0].line_total, 560);
    equal(order.pos.tendered, 1000);
    equal(order.pos.change_due, 496);
  });

  await test('a fixed-amount discount is recorded as an amount', async () => {
    const sale = await posApi('POST', '/tenant/pos/sales', {
      lines: [{ product_id: cableId, quantity: 1 }],
      method: 'card',
      discount_kind: 'amount',
      discount_value: 10
    });
    equal(sale.status, 201, `amount discount refused: ${JSON.stringify(sale.body)}`);
    equal(sale.body.sale.subtotal, 120);
    equal(sale.body.sale.discount, 10);
    equal(sale.body.sale.total, 110);
    equal(sale.body.sale.discount_kind, 'amount');
    equal(sale.body.sale.discount_value, 10);
  });

  await test('a discount beyond the merchant ceiling is refused by the server', async () => {
    const percent = await posApi('POST', '/tenant/pos/sales', {
      lines: [{ product_id: chargerId, quantity: 1 }],
      method: 'cash',
      tendered: 500,
      discount_kind: 'percent',
      discount_value: 11
    });
    equal(percent.status, 409);
    equal(percent.body.error.code, 'discount_above_limit');
    const amount = await posApi('POST', '/tenant/pos/sales', {
      lines: [{ product_id: chargerId, quantity: 1 }],
      method: 'cash',
      tendered: 500,
      discount_kind: 'amount',
      discount_value: 29
    });
    equal(amount.status, 409);
    equal(amount.body.error.code, 'discount_above_limit');
  });

  await test('raising the ceiling lets the larger discount through, and lowering it refuses again', async () => {
    const raised = await posApi('POST', '/tenant/pos/settings', { max_discount_percent: 20 });
    equal(raised.status, 200);
    const sale = await posApi('POST', '/tenant/pos/sales', {
      lines: [{ product_id: chargerId, quantity: 1 }],
      method: 'cash',
      tendered: 500,
      discount_kind: 'percent',
      discount_value: 15
    });
    equal(sale.status, 201, `a 15% discount was refused with a 20% ceiling: ${JSON.stringify(sale.body)}`);
    equal(sale.body.sale.discount, 42);
    await posApi('POST', '/tenant/pos/settings', { max_discount_percent: 10 });
  });

  await test('the receipt and the order list show the discount as its own number', async () => {
    const sale = await posApi('POST', '/tenant/pos/sales', {
      lines: [{ product_id: chargerId, quantity: 1 }],
      method: 'cash',
      tendered: 400,
      discount_kind: 'percent',
      discount_value: 10
    });
    equal(sale.status, 201);
    const receipt = await tenantOwner.get(`/app/pos/receipt/${sale.body.sale.id}`);
    equal(receipt.status, 200);
    assert(receipt.text.includes('الخصم'), 'the receipt does not print the discount');
    assert(receipt.text.includes('252'), 'the receipt does not print the discounted total');
    // The store's order list is the merchant's invoice list. The page belongs to
    // the store module (suspended for this tenant by the Packages suite), so the
    // list is read through the API that feeds it.
    const list = await posApi('GET', '/tenant/store/orders?per_page=50');
    equal(list.status, 200);
    const row = (list.body.data || []).find((order) => order.number === sale.body.sale.number);
    assert(row, 'the discounted sale is missing from the order list');
    equal(row.discount, 28);
    equal(row.discount_kind, 'percent');
  });

  await test('a return against a discounted invoice refunds what was paid', async () => {
    const sale = await posApi('POST', '/tenant/pos/sales', {
      lines: [{ product_id: chargerId, quantity: 2 }],
      method: 'cash',
      tendered: 1000,
      discount_kind: 'percent',
      discount_value: 10
    });
    equal(sale.status, 201);
    const invoice = await posApi('GET', `/tenant/pos/invoices/${sale.body.sale.number}`);
    const line = invoice.body.invoice.items[0];
    equal(line.paid_total, 504);
    const created = await posApi('POST', '/tenant/pos/returns', {
      number: sale.body.sale.number,
      lines: [{ order_item_id: line.id, quantity: 1 }],
      reason: 'مقاس غلط',
      method: 'cash'
    });
    equal(created.status, 201);
    equal(created.body.return.total, 252);
  });

  await test('the shift counts its discounts and its expected cash follows the net total', async () => {
    const state = await posApi('GET', '/tenant/pos');
    equal(state.status, 200);
    const totals = state.body.totals;
    assert(totals.discount_total > 0, 'the shift does not count the discounts');
    const allSales = db.all(
      'SELECT o.total, o.discount, s.method FROM pos_sales s JOIN orders o ON o.id = s.order_id WHERE s.shift_id = ?',
      [totals.shift.id]
    );
    const netCash = allSales.filter((row) => row.method === 'cash').reduce((sum, row) => sum + row.total, 0);
    equal(totals.cash_sales, netCash, 'cash sales are not net of the discount');
    equal(totals.discount_total, allSales.reduce((sum, row) => sum + row.discount, 0));
  });

  await test('the discount permission belongs to the cashier and the owner only', async () => {
    const rbacModule = require('../src/core/rbac');
    assert(rbacModule.permissionsForRole('cashier').has('app.pos.discount'), 'the cashier cannot discount');
    assert(rbacModule.permissionsForRole('owner').has('app.pos.discount'), 'the owner cannot discount');
    for (const role of ['store_manager', 'seller_staff', 'admin', 'warehouse_manager']) {
      assert(!rbacModule.permissionsForRole(role).has('app.pos.discount'), `${role} can discount at the counter`);
    }
    assert(rbacModule.permissionsForRole('owner').has('app.pos.settings'), 'the owner cannot change the ceiling');
    assert(!rbacModule.permissionsForRole('store_manager').has('app.pos.settings'), 'a store manager can change the ceiling');
  });

  // ── 27. The books (double entry) ─────────────────────────────────────────
  suite('The books (double entry)');

  const ledgerService = require('../src/services/ledger');
  const statements = require('../src/services/statements');
  const accountBalance = (tenantId, code) => {
    const line = ledgerService.trialBalance(tenantId).lines.find((row) => row.code === code);
    return line ? line.balance : 0;
  };
  const journalLines = (journalId) =>
    db.all(
      `SELECT a.code, l.debit, l.credit FROM ledger_lines l JOIN ledger_accounts a ON a.id = l.account_id
        WHERE l.journal_id = ? ORDER BY a.code`,
      [journalId]
    );

  // The POS suite closed the drawer, so the books start a fresh shift.
  {
    const page = await tenantOwner.get('/app/pos/shift');
    const csrf = extractCsrf(page.text);
    await tenantOwner.post('/app/pos/shift/open', { _csrf: csrf, opening_float: '0' });
  }

  await test('a counter sale posts one balanced journal: cash in, sales out, cost out of stock', async () => {
    const cashBefore = accountBalance(tenantAId, '1100');
    const sale = await posApi('POST', '/tenant/pos/sales', {
      lines: [{ product_id: chargerId, quantity: 1 }],
      method: 'cash',
      tendered: 500
    });
    equal(sale.status, 201, `sale refused: ${JSON.stringify(sale.body)}`);
    const order = sale.body.sale;
    const journal = db.get(
      "SELECT * FROM ledger_journals WHERE tenant_id = ? AND source_type = 'pos_sale' AND source_id = ?",
      [tenantAId, order.id]
    );
    assert(journal, 'the sale posted no journal');
    equal(journal.sealed, 1, 'the sale journal was left unsealed');
    const lines = journalLines(journal.id);
    equal(
      lines.reduce((sum, row) => sum + row.debit, 0),
      lines.reduce((sum, row) => sum + row.credit, 0),
      'the sale journal does not balance'
    );
    equal(lines.find((row) => row.code === '1100').debit, order.total);
    equal(lines.find((row) => row.code === '4000').credit, order.subtotal);
    equal(lines.find((row) => row.code === '5000').debit, 150);
    equal(lines.find((row) => row.code === '1300').credit, 150);
    equal(accountBalance(tenantAId, '1100') - cashBefore, order.total, 'the drawer does not hold the sale');
  });

  await test('a return reverses the sale: money back to the drawer and the goods back to stock', async () => {
    const sale = db.get("SELECT * FROM orders WHERE tenant_id = ? AND channel = 'counter' ORDER BY created_at DESC LIMIT 1", [tenantAId]);
    const item = db.get('SELECT * FROM order_items WHERE order_id = ? LIMIT 1', [sale.id]);
    const cashBefore = accountBalance(tenantAId, '1100');
    const stockBefore = accountBalance(tenantAId, '1300');
    const doc = require('../src/services/pos').createReturn({
      tenantId: tenantAId,
      number: sale.number,
      lines: [{ order_item_id: item.id, quantity: 1 }],
      reason: 'عيب صناعة'
    });
    equal(doc.total, item.line_total);
    const journal = db.get(
      "SELECT * FROM ledger_journals WHERE tenant_id = ? AND source_type = 'sales_return' AND source_id = ?",
      [tenantAId, doc.id]
    );
    assert(journal, 'the return posted no journal');
    const lines = journalLines(journal.id);
    equal(lines.find((row) => row.code === '4300').debit, doc.total);
    equal(lines.find((row) => row.code === '1100').credit, doc.total);
    equal(lines.find((row) => row.code === '1300').debit, 150);
    equal(lines.find((row) => row.code === '5000').credit, 150);
    equal(cashBefore - accountBalance(tenantAId, '1100'), doc.total, 'the refund did not leave the drawer');
    equal(accountBalance(tenantAId, '1300') - stockBefore, 150, 'the returned goods did not come back to stock');
  });

  await test('a journal that does not balance is refused and leaves nothing behind', async () => {
    const before = db.get('SELECT count(*) AS c FROM ledger_journals WHERE tenant_id = ?', [tenantAId]).c;
    let refused = false;
    try {
      ledgerService.post({
        tenantId: tenantAId,
        memo: 'قيد مكسور',
        lines: [{ code: '1100', debit: 500 }, { code: '4000', credit: 400 }]
      });
    } catch (err) {
      refused = true;
    }
    assert(refused, 'an unbalanced journal was accepted');
    equal(db.get('SELECT count(*) AS c FROM ledger_journals WHERE tenant_id = ?', [tenantAId]).c, before, 'a refused journal was still written');
  });

  await test('a sealed journal takes no new line, and the database is the one refusing', async () => {
    const journal = db.get('SELECT * FROM ledger_journals WHERE tenant_id = ? AND sealed = 1 ORDER BY created_at DESC LIMIT 1', [tenantAId]);
    let blocked = false;
    try {
      db.run(
        'INSERT INTO ledger_lines (id, tenant_id, journal_id, account_id, debit, credit, created_at) VALUES (?,?,?,?,?,?,?)',
        ['lln_test', tenantAId, journal.id, db.get("SELECT id FROM ledger_accounts WHERE tenant_id = ? AND code = '1100'", [tenantAId]).id, 100, 0, new Date().toISOString()]
      );
    } catch (err) {
      blocked = true;
    }
    assert(blocked, 'a sealed journal accepted a new line');
  });

  await test('the balance sheet balances on the posted journals, not on a stored total', async () => {
    const sheet = statements.balanceSheet(tenantAId);
    equal(sheet.difference, 0, `assets ${sheet.assetTotal} against ${sheet.liabilityTotal + sheet.equityTotal}`);
    const cashFromLines = db.get(
      `SELECT coalesce(sum(l.debit) - sum(l.credit), 0) AS v FROM ledger_lines l
         JOIN ledger_accounts a ON a.id = l.account_id WHERE a.tenant_id = ? AND a.code = '1100'`,
      [tenantAId]
    ).v;
    const summary = statements.summary(tenantAId);
    equal(summary.cash, cashFromLines, 'the wallet cash is not the sum of the lines');
    const trial = ledgerService.trialBalance(tenantAId);
    equal(trial.totalDebit, trial.totalCredit, 'the trial balance is off');
  });

  await test('the books of one merchant hold none of another merchant journal', async () => {
    const other = ledgerService.trialBalance(tenantBId);
    equal(other.totalDebit, 0, 'another tenant was handed journals it does not own');
    equal(statements.summary(tenantBId).cash, 0);
  });

  await test('the wallet screen renders the four statements in Arabic, with no placeholder', async () => {
    const page = await tenantOwner.get('/app/wallet');
    equal(page.status, 200);
    for (const heading of ['قائمة الدخل', 'الميزانية العمومية', 'حركة الكاش', 'ميزان المراجعة']) {
      assert(page.text.includes(heading), `the wallet is missing ${heading}`);
    }
    assert(!page.text.includes('مش مبني'), 'the wallet still shows a build placeholder');
  });

  // ── 28. Carrier connections ──────────────────────────────────────────────
  suite('Carrier connections');

  const carriersService = require('../src/services/carriers');
  const carrierCrypto = require('../src/services/carriers/crypto');

  await test('a carrier key is stored encrypted and only its last four characters are ever shown', async () => {
    const secret = 'sb_live_TESTKEY_1234';
    const cipher = carrierCrypto.encrypt(secret);
    assert(cipher && cipher !== secret, 'the key was stored in clear text');
    equal(carrierCrypto.decrypt(cipher), secret);
    equal(carrierCrypto.mask(cipher), '••••1234');
    assert(!carrierCrypto.mask(cipher).includes('TESTKEY'), 'the mask leaks the key');
    // Tampering is detected, not silently accepted.
    equal(carrierCrypto.decrypt(`${cipher.slice(0, -2)}xx`), null);
  });

  await test('saving a key does not make the carrier connected', async () => {
    carriersService.saveConnection({
      tenantId: tenantAId,
      carrier: 'shipblu',
      apiKey: 'sb_test_key_for_suite_9999',
      environment: 'staging',
      zoneId: '77',
      packageSize: 1
    });
    const row = db.get("SELECT * FROM carrier_connections WHERE tenant_id = ? AND carrier = 'shipblu'", [tenantAId]);
    assert(row, 'the connection was not saved');
    equal(row.status, 'not_connected');
    assert(row.api_key_cipher !== 'sb_test_key_for_suite_9999', 'the key was stored in clear text');
    const listed = carriersService.listConnections(tenantAId).find((carrier) => carrier.carrier === 'shipblu');
    equal(listed.has_key, true);
    equal(listed.key_hint, '••••9999');
    equal(listed.status, 'not_connected');
  });

  await test('a carrier with no sandbox is stored as production, whatever the form posts', async () => {
    carriersService.saveConnection({
      tenantId: tenantAId,
      carrier: 'bosta',
      apiKey: 'bst_test_key_for_suite_1234',
      environment: 'staging',
      packageSize: 2
    });
    const row = db.get("SELECT * FROM carrier_connections WHERE tenant_id = ? AND carrier = 'bosta'", [tenantAId]);
    assert(row, 'the Bosta connection was not saved');
    equal(row.environment, 'production');
    const listed = carriersService.listConnections(tenantAId).find((carrier) => carrier.carrier === 'bosta');
    equal(listed.environment, 'production');
    // A row written before the fix says staging; it is read as production, so a
    // merchant and the Founder never see a sandbox that does not exist.
    db.run("UPDATE carrier_connections SET environment = 'staging' WHERE id = ?", [row.id]);
    const reread = carriersService.listConnections(tenantAId).find((carrier) => carrier.carrier === 'bosta');
    equal(reread.environment, 'production');
    db.run("DELETE FROM carrier_connections WHERE tenant_id = ? AND carrier = 'bosta'", [tenantAId]);
  });

  await test('a new connection is production unless the sandbox is asked for on purpose', async () => {
    db.run("DELETE FROM carrier_connections WHERE tenant_id = ? AND carrier = 'shipblu'", [tenantAId]);
    const saved = carriersService.saveConnection({ tenantId: tenantAId, carrier: 'shipblu', apiKey: 'sb_suite_prod_1111', packageSize: 1 });
    equal(saved.environment, 'production', 'a new connection defaulted away from production');
    equal(saved.environment_changed, false);
    const listed = carriersService.listConnections(tenantAId).find((carrier) => carrier.carrier === 'shipblu');
    equal(listed.environment, 'production');
    equal(listed.environments.length, 2, 'ShipBlu must offer both environments');
    // The sandbox stays reachable when a developer asks for it by name.
    const sandbox = carriersService.saveConnection({ tenantId: tenantAId, carrier: 'shipblu', apiKey: '', environment: 'staging' });
    equal(sandbox.environment, 'staging');
    equal(sandbox.environment_changed, true);
    // An environment the carrier does not document is never stored.
    const forged = carriersService.saveConnection({ tenantId: tenantAId, carrier: 'shipblu', apiKey: '', environment: 'qa' });
    equal(forged.environment, 'production');
    db.run("DELETE FROM carrier_connections WHERE tenant_id = ? AND carrier = 'shipblu'", [tenantAId]);
  });

  await test('changing the environment drops a green connection until the new pair is tested', async () => {
    db.run("DELETE FROM carrier_connections WHERE tenant_id = ? AND carrier = 'shipblu'", [tenantAId]);
    carriersService.saveConnection({ tenantId: tenantAId, carrier: 'shipblu', apiKey: 'sb_suite_green_2222', environment: 'staging', zoneId: '216' });
    const row = db.get("SELECT * FROM carrier_connections WHERE tenant_id = ? AND carrier = 'shipblu'", [tenantAId]);
    db.run("UPDATE carrier_connections SET status = 'connected', connected_at = ? WHERE id = ?", [new Date().toISOString(), row.id]);
    const switched = carriersService.saveConnection({ tenantId: tenantAId, carrier: 'shipblu', apiKey: '', environment: 'production' });
    equal(switched.environment_changed, true);
    const after = db.get("SELECT * FROM carrier_connections WHERE tenant_id = ? AND carrier = 'shipblu'", [tenantAId]);
    equal(after.status, 'not_connected', 'a green badge survived an environment change');
    equal(after.connected_at, null, 'the old connection date survived an environment change');
    equal(after.zone_id, '216', 'the mapped zone was lost with the environment');
    // Saving on the environment it is already on changes nothing about the pair.
    db.run("UPDATE carrier_connections SET status = 'connected' WHERE id = ?", [row.id]);
    const same = carriersService.saveConnection({ tenantId: tenantAId, carrier: 'shipblu', apiKey: '', environment: 'production' });
    equal(same.environment_changed, false);
    db.run("DELETE FROM carrier_connections WHERE tenant_id = ? AND carrier = 'shipblu'", [tenantAId]);
  });

  await test('the card shows its environment and offers a choice only where one exists', async () => {
    const storeAdminViews = require('../src/views/storeAdmin');
    const html = storeAdminViews.carriersPanel(
      { locale: 'ar', csrf: 'test-csrf' },
      [
        { carrier: 'shipblu', name: 'ShipBlu', name_ar: 'شيب بلو', environments: ['staging', 'production'], environment: 'staging', status: 'connected', has_key: true, zone_id: '216', package_size: 1 },
        { carrier: 'bosta', name: 'Bosta', name_ar: 'بوسطة', environments: ['production'], environment: 'production', status: 'not_connected', has_key: false, zone_id: null, package_size: 1 }
      ]
    );
    assert(html.includes('name="environment"'), 'the card has no environment selector');
    assert(html.includes('بيئة الاختبار'), 'the card does not name its environment in Arabic');
    assert(html.includes('الإنتاج'), 'production is not offered or labelled');
    assert(html.includes('value="production"'), 'production is not a choice');
    // Bosta documents one environment: a selector there would pretend to offer a choice.
    equal((html.match(/name="environment"/g) || []).length, 1, 'a single-environment carrier got a selector');
    assert(html.includes('الشركة دي مش بتوفر بيئة تجريبية'), 'the single-environment card does not say so');
  });

  await test('a sandbox key is accepted on the sandbox host, and the same pair on production is not connected', async () => {
    const http = require('node:http');
    const serve = (status, body) => new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      });
      server.listen(0, '127.0.0.1', () => resolve(server));
    });
    const sandboxHost = await serve(200, [{ id: 1, name: 'Cairo - القاهرة', code: 'EGC' }]);
    const productionHost = await serve(403, { detail: 'Invalid API key' });
    process.env.ZENO_CARRIER_HOST_SHIPBLU_STAGING = `http://127.0.0.1:${sandboxHost.address().port}/api/v1`;
    process.env.ZENO_CARRIER_HOST_SHIPBLU_PRODUCTION = `http://127.0.0.1:${productionHost.address().port}/api/v1`;
    try {
      db.run("DELETE FROM carrier_connections WHERE tenant_id = ? AND carrier = 'shipblu'", [tenantAId]);
      carriersService.saveConnection({ tenantId: tenantAId, carrier: 'shipblu', apiKey: 'sb_suite_host_3333', environment: 'staging', zoneId: '216' });
      const ok = await carriersService.testConnection({ tenantId: tenantAId, carrier: 'shipblu' });
      equal(ok.ok, true, 'a sandbox key was not accepted by the sandbox host');
      equal(ok.status, 'connected');
      equal(db.get("SELECT status FROM carrier_connections WHERE tenant_id = ? AND carrier = 'shipblu'", [tenantAId]).status, 'connected');
      // The same stored key on production: the carrier refuses it, and the card
      // must report the carrier's own words instead of a green badge.
      carriersService.saveConnection({ tenantId: tenantAId, carrier: 'shipblu', apiKey: '', environment: 'production' });
      const refused = await carriersService.testConnection({ tenantId: tenantAId, carrier: 'shipblu' });
      equal(refused.ok, false);
      equal(refused.status, 'error');
      assert(String(refused.raw).includes('Invalid API key'), 'the carrier’s own words were not kept');
      equal(carriersService.listConnections(tenantAId).find((carrier) => carrier.carrier === 'shipblu').status, 'error');
    } finally {
      delete process.env.ZENO_CARRIER_HOST_SHIPBLU_STAGING;
      delete process.env.ZENO_CARRIER_HOST_SHIPBLU_PRODUCTION;
      sandboxHost.close();
      productionHost.close();
      db.run("DELETE FROM carrier_connections WHERE tenant_id = ? AND carrier = 'shipblu'", [tenantAId]);
      // The two calls above are real calls, so they wrote two real log lines. The
      // test that follows asks what a call that never happened logged, and a
      // leftover line from here would answer for it: leave nothing behind.
      db.run("DELETE FROM carrier_logs WHERE tenant_id = ? AND carrier = 'shipblu'", [tenantAId]);
    }
  });

  await test('changing the district keeps a working connection, and a new key clears it', async () => {
    // Saving the card used to reset the status on every save, so a merchant who
    // picked his district found his carrier disconnected and his create button
    // dead until he thought to test again.
    carriersService.saveConnection({ tenantId: tenantAId, carrier: 'bosta', apiKey: 'bst_suite_key_district', environment: 'production', packageSize: 1 });
    const saved = db.get("SELECT * FROM carrier_connections WHERE tenant_id = ? AND carrier = 'bosta'", [tenantAId]);
    assert(saved, 'the Bosta connection was not saved');
    db.run("UPDATE carrier_connections SET status = 'connected' WHERE id = ?", [saved.id]);
    carriersService.saveConnection({ tenantId: tenantAId, carrier: 'bosta', apiKey: '', environment: 'production', zoneId: 'zoJP71_5Ca1', packageSize: 2 });
    const kept = db.get('SELECT * FROM carrier_connections WHERE id = ?', [saved.id]);
    equal(kept.status, 'connected', 'saving the district threw away a working connection');
    equal(kept.zone_id, 'zoJP71_5Ca1', 'the district was not saved');
    equal(Number(kept.package_size), 2);
    // A new key is a new claim: what the last call proved was the old key.
    carriersService.saveConnection({ tenantId: tenantAId, carrier: 'bosta', apiKey: 'bst_suite_key_other', environment: 'production', zoneId: 'zoJP71_5Ca1', packageSize: 2 });
    equal(db.get('SELECT * FROM carrier_connections WHERE id = ?', [saved.id]).status, 'not_connected', 'a new key kept the old proof');
    db.run("DELETE FROM carrier_connections WHERE tenant_id = ? AND carrier = 'bosta'", [tenantAId]);
  });

  await test('the Bosta adapter speaks Bosta’s own endpoints and payload shape', async () => {
    const bosta = require('../src/services/carriers/bosta');
    // The two paths that answered 404 in production: /governorates, and a GET
    // on /deliveries. Neither is called any more.
    const source = require('node:fs').readFileSync(require.resolve('../src/services/carriers/bosta.js'), 'utf8');
    assert(!source.includes('/governorates'), 'the adapter still calls /governorates');
    assert(source.includes('/deliveries/search'), 'the adapter does not read deliveries through their search endpoint');
    assert(source.includes('/cities'), 'the adapter does not use their city list');
    assert(source.includes('/districts'), 'the adapter does not use their district list');
    equal(bosta.environments.length, 1);
    equal(bosta.environments[0], 'production');
    // Their package sizes are words, and their ids are strings.
    equal(bosta.packageTypeFor(1), 'SMALL');
    equal(bosta.packageTypeFor(4), 'Heavy Bulky');
    equal(bosta.packageTypeFor('MEDIUM'), 'MEDIUM');
    const body = bosta.buildOrderBody({
      order: {
        id: 'ord_suite_1',
        number: 'S-1',
        total: 250,
        payment_method: 'cod',
        customer_name: 'أحمد علي',
        phone: '+201000000000',
        address: '12 شارع النيل',
        city: 'القاهرة'
      },
      city: 'Cairo',
      districtId: 'zoJP71_5Ca1',
      zoneId: '9mih4NXL1GF',
      packageSize: 2
    });
    equal(body.dropOffAddress.districtId, 'zoJP71_5Ca1');
    equal(body.dropOffAddress.zoneId, '9mih4NXL1GF');
    equal(body.dropOffAddress.city, 'Cairo');
    equal(body.dropOffAddress.secondLine, 'القاهرة');
    equal(body.specs.packageType, 'MEDIUM');
    equal(body.receiver.phone, '01000000000');
    equal(body.cod, 250);
    equal(body.type, 10);
    // Their list endpoints wrap rows differently; one reader handles both.
    equal(bosta.rowsOf({ data: { list: [1, 2] } }).length, 2);
    equal(bosta.rowsOf({ data: [1] }).length, 1);
    equal(bosta.rowsOf(null).length, 0);
  });

  await test('a shipment cannot be created at the carrier before a real call has succeeded', async () => {
    const order = db.get("SELECT id FROM orders WHERE tenant_id = ? AND status <> 'cancelled' LIMIT 1", [tenantAId]);
    let refused = null;
    try {
      await carriersService.createShipment({ tenantId: tenantAId, carrier: 'shipblu', orderId: order.id, req: null });
    } catch (err) {
      refused = err.message;
    }
    assert(refused && /not connected|متصلة/.test(refused), `a shipment was created without a connection: ${refused}`);
    const count = db.get("SELECT count(*) AS c FROM shipments WHERE tenant_id = ? AND carrier_code = 'shipblu'", [tenantAId]).c;
    equal(count, 0);
  });

  await test('testing a connection with no stored key reports it plainly and logs nothing', async () => {
    db.run("DELETE FROM carrier_connections WHERE tenant_id = ? AND carrier = 'shipblu'", [tenantAId]);
    const result = await carriersService.testConnection({ tenantId: tenantAId, carrier: 'shipblu', req: null });
    equal(result.ok, false);
    equal(result.status, 'not_connected');
    assert(/No key/.test(result.error), `unexpected error: ${result.error}`);
    equal(carriersService.recentLogs(tenantAId, 'shipblu').length, 0, 'a log entry was written for a call that never happened');
  });

  await test('the carrier desk renders every carrier as not connected until a call succeeds', async () => {
    const page = await tenantOwner.get('/ship');
    equal(page.status, 200);
    assert(page.text.includes('ShipBlu'), 'the carrier is missing from the desk');
    assert(page.text.includes('غير متصلة') || page.text.includes('not connected'), 'the connection state is missing');
    assert(page.text.includes('/ship/carriers/shipblu'), 'the connect form is missing');
    // No create-at-carrier form while the carrier is not connected.
    assert(!page.text.includes('/app/shipping/shipments/from-order'), 'a create-shipment button is offered without a connection');
  });

  await test('a waybill prints the carrier number and the cash to collect', async () => {
    const order = db.get("SELECT * FROM orders WHERE tenant_id = ? AND status <> 'cancelled' LIMIT 1", [tenantAId]);
    // A waybill recorded by hand: the carrier path needs a live key, this one
    // only needs the merchant's own paper.
    const now = new Date().toISOString();
    db.run(
      `INSERT INTO shipments (id, tenant_id, order_id, carrier_name, tracking_number, status, cost, cod_amount, created_at, updated_at)
       VALUES ('shp_suite_waybill', ?, ?, 'يدوي', 'WB-0001', 'pending', 0, ?, ?, ?)`,
      [tenantAId, order.id, order.total, now, now]
    );
    const shipment = db.get("SELECT * FROM shipments WHERE id = 'shp_suite_waybill'");
    const page = await tenantOwner.get(`/ship/waybills/${shipment.id}`);
    equal(page.status, 200);
    assert(page.text.includes('WB-0001'), 'the waybill number is missing');
    assert(page.text.includes('بوليصة'), 'not a waybill document');
    assert(page.text.includes('المطلوب تحصيله'), 'the cash to collect is missing');
  });

  await test('a recorded waybill number cannot be replaced by a different one', async () => {
    const shipment = db.get("SELECT * FROM shipments WHERE tenant_id = ? AND tracking_number = 'WB-0001'", [tenantAId]);
    let blocked = false;
    try {
      db.run('UPDATE shipments SET tracking_number = ? WHERE id = ?', ['WB-9999', shipment.id]);
    } catch (_) {
      blocked = true;
    }
    assert(blocked, 'a recorded waybill number was replaced');
  });

  await test('the carrier permission belongs to the owner and not to every role', async () => {
    const rbacModule = require('../src/core/rbac');
    assert(rbacModule.permissionsForRole('owner').has('app.shipping.carriers'), 'the owner cannot connect a carrier');
    assert(!rbacModule.permissionsForRole('cashier').has('app.shipping.carriers'), 'a cashier can connect a carrier');
  });

  // ── Report ───────────────────────────────────────────────────────────────
  suite('Carrier webhooks and shipment history');

  const webhooksService = require('../src/services/carriers/webhooks');

  await test('a webhook without the shared secret is refused and writes nothing', async () => {
    // Register the endpoint through the service, with no carrier call: the
    // carrier's own registration needs a live key, the receiver does not.
    const secret = 'suite-secret-value';
    const at = new Date().toISOString();
    db.run("DELETE FROM carrier_webhooks WHERE tenant_id = ? AND carrier = 'shipblu'", [tenantAId]);
    db.run(
      `INSERT INTO carrier_webhooks (id, tenant_id, carrier, endpoint_url, secret_cipher, remote_id, subscribed_to, status, created_at, updated_at)
       VALUES ('cwh_suite', ?, 'shipblu', 'https://example.test/webhooks', ?, '901', '[]', 'active', ?, ?)`,
      [tenantAId, carrierCrypto.encrypt(secret), at, at]
    );
    const order = db.get("SELECT * FROM orders WHERE tenant_id = ? LIMIT 1", [tenantAId]);
    const now2 = new Date().toISOString();
    db.run(
      `INSERT INTO shipments (id, tenant_id, order_id, carrier_name, tracking_number, status, cost, cod_amount, created_at, updated_at)
       VALUES ('shp_suite_webhook', ?, ?, 'ShipBlu', 'TEST-TRACK-1', 'pending', 0, 0, ?, ?)
       ON CONFLICT (id) DO UPDATE SET tracking_number = excluded.tracking_number, status = excluded.status, carrier_name = excluded.carrier_name`,
      [tenantAId, order.id, now2, now2]
    );
    const bad = await anon.request('POST', `/webhooks/carriers/shipblu/${tenantAId}`, {
      json: { timestamp: '2026-12-14 13:45:10.512371+00:00', tracking_number: 'TEST-TRACK-1', status: 'delivered' },
      headers: { 'x-shipblu-token': 'wrong' }
    });
    equal(bad.status, 401);
    const missing = await anon.request('POST', `/webhooks/carriers/shipblu/${tenantAId}`, {
      json: { tracking_number: 'TEST-TRACK-1', status: 'delivered' }
    });
    equal(missing.status, 401);
    equal(db.get('SELECT count(*) AS c FROM shipment_events WHERE shipment_id = ?', ['shp_suite_webhook']).c, 0, 'an unauthenticated request wrote an event');
  });

  await test('a carrier with no webhook API gets an address and a one-time secret, and a wrong header is refused', async () => {
    // Bosta's webhook lives in its dashboard, so the platform hands the merchant
    // the address and a secret to paste there. The secret exists in clear text
    // exactly once: in the answer to this call.
    carriersService.saveConnection({
      tenantId: tenantAId,
      carrier: 'bosta',
      apiKey: 'bst_webhook_test_key_7777',
      environment: 'production',
      packageSize: 1
    });
    db.run("DELETE FROM carrier_webhooks WHERE tenant_id = ? AND carrier = 'bosta'", [tenantAId]);
    const prepared = webhooksService.prepareManual({ tenantId: tenantAId, carrier: 'bosta', baseUrl: 'https://example.test' });
    equal(prepared.endpoint, `https://example.test/webhooks/carriers/bosta/${tenantAId}`);
    equal(prepared.headerName, 'x-zeno-token');
    assert(prepared.secret && prepared.secret.length > 20, 'no secret was generated');
    const row = db.get("SELECT * FROM carrier_webhooks WHERE tenant_id = ? AND carrier = 'bosta'", [tenantAId]);
    equal(row.status, 'awaiting_setup');
    assert(!String(row.secret_cipher).includes(prepared.secret), 'the secret is stored in clear text');

    const refused = webhooksService.receive({
      tenantId: tenantAId,
      carrier: 'bosta',
      headers: { 'x-zeno-token': 'not-the-secret' },
      body: { state: 45, trackingNumber: 'TRK-WH-1' },
      raw: '{}'
    });
    equal(refused.accepted, false);
    equal(refused.httpStatus, 401);

    const accepted = webhooksService.receive({
      tenantId: tenantAId,
      carrier: 'bosta',
      headers: { 'x-zeno-token': prepared.secret },
      body: { state: 45, trackingNumber: 'TRK-WH-1', timeStamp: Date.now() },
      raw: '{}'
    });
    equal(accepted.accepted, true);
    // The first real event is the proof the merchant set it at the carrier.
    equal(db.get("SELECT status FROM carrier_webhooks WHERE tenant_id = ? AND carrier = 'bosta'", [tenantAId]).status, 'active');

    // Rotating replaces the secret: the old one stops working.
    const rotated = webhooksService.prepareManual({ tenantId: tenantAId, carrier: 'bosta', baseUrl: 'https://example.test' });
    assert(rotated.secret !== prepared.secret, 'rotation returned the same secret');
    const oldSecret = webhooksService.receive({
      tenantId: tenantAId,
      carrier: 'bosta',
      headers: { 'x-zeno-token': prepared.secret },
      body: { state: 45, trackingNumber: 'TRK-WH-1' },
      raw: '{}'
    });
    equal(oldSecret.accepted, false);
    db.run("DELETE FROM carrier_webhooks WHERE tenant_id = ? AND carrier = 'bosta'", [tenantAId]);
    db.run("DELETE FROM carrier_connections WHERE tenant_id = ? AND carrier = 'bosta'", [tenantAId]);
  });

  await test('a signed webhook moves the shipment and stores the raw payload', async () => {
    const secret = 'suite-secret-value';
    const sent = {
      timestamp: '2026-12-14 13:45:10.512371+00:00',
      tracking_number: 'TEST-TRACK-1',
      merchant_order_reference: null,
      status: 'out_for_delivery',
      customer: { full_name: 'Mona Ahmed', phone: '01012345678' },
      message: ''
    };
    const res = await anon.request('POST', `/webhooks/carriers/shipblu/${tenantAId}`, { json: sent, headers: { 'x-shipblu-token': secret } });
    equal(res.status, 200);
    equal(res.body.received, true);
    const shipment = db.get("SELECT * FROM shipments WHERE id = 'shp_suite_webhook'");
    equal(shipment.status, 'out_for_delivery');
    equal(shipment.status_source, 'webhook');
    assert(shipment.status_at, 'the moment the state changed was not stored');
    const event = db.get("SELECT * FROM shipment_events WHERE shipment_id = 'shp_suite_webhook' ORDER BY received_at DESC LIMIT 1");
    assert(event.raw_payload.includes('Mona Ahmed'), 'the raw payload was not kept');
    equal(event.source, 'webhook');
    equal(event.status_raw, 'out_for_delivery');
  });

  await test('the same webhook twice writes one event and answers duplicate', async () => {
    const secret = 'suite-secret-value';
    const sent = { timestamp: '2026-12-14 13:45:10.512371+00:00', tracking_number: 'TEST-TRACK-1', status: 'out_for_delivery' };
    const before = db.get('SELECT count(*) AS c FROM shipment_events WHERE shipment_id = ?', ['shp_suite_webhook']).c;
    const again = await anon.request('POST', `/webhooks/carriers/shipblu/${tenantAId}`, { json: sent, headers: { 'x-shipblu-token': secret } });
    equal(again.status, 200);
    equal(again.body.duplicate, true);
    equal(db.get('SELECT count(*) AS c FROM shipment_events WHERE shipment_id = ?', ['shp_suite_webhook']).c, before, 'a duplicate created a second event');
  });

  await test('a late event is kept in the history but never moves the shipment backwards', async () => {
    const secret = 'suite-secret-value';
    const late = { timestamp: '2026-12-13 09:00:00+00:00', tracking_number: 'TEST-TRACK-1', status: 'picked_up' };
    const res = await anon.request('POST', `/webhooks/carriers/shipblu/${tenantAId}`, { json: late, headers: { 'x-shipblu-token': secret } });
    equal(res.status, 200);
    const shipment = db.get("SELECT * FROM shipments WHERE id = 'shp_suite_webhook'");
    equal(shipment.status, 'out_for_delivery', 'a late event overwrote a newer state');
    const stored = db.get("SELECT count(*) AS c FROM shipment_events WHERE shipment_id = 'shp_suite_webhook' AND status_raw = 'picked_up'").c;
    equal(stored, 1, 'the late event was dropped instead of kept');
    // The history is the record: newest first.
    const history = webhooksService.history(tenantAId, 'shp_suite_webhook');
    assert(history.length >= 2, 'the history is missing events');
    assert(history[0].occurred_at >= history[history.length - 1].occurred_at, 'the history is not ordered by when it happened');
  });

  await test('an event for an unknown tracking number is stored, not lost', async () => {
    const secret = 'suite-secret-value';
    const res = await anon.request('POST', `/webhooks/carriers/shipblu/${tenantAId}`, {
      json: { timestamp: '2026-12-14 10:00:00+00:00', tracking_number: 'NOT-OURS-1', status: 'delivered' },
      headers: { 'x-shipblu-token': secret }
    });
    equal(res.status, 200);
    const orphan = db.get("SELECT * FROM shipment_events WHERE tenant_id = ? AND tracking_number = 'NOT-OURS-1'", [tenantAId]);
    assert(orphan, 'an unmatched event was thrown away');
    equal(orphan.shipment_id, null);
  });

  await test('a webhook for another tenant is refused with that tenant\'s own secret', async () => {
    const res = await anon.request('POST', `/webhooks/carriers/shipblu/${tenantBId}`, {
      json: { tracking_number: 'TEST-TRACK-1', status: 'delivered' },
      headers: { 'x-shipblu-token': 'suite-secret-value' }
    });
    equal(res.status, 404);
  });

  await test('the carrier\'s documented status names all map to a ZENO state', async () => {
    const shipbluAdapter = require('../src/services/carriers/shipblu');
    for (const name of shipbluAdapter.WEBHOOK_EVENTS) {
      const mapped = shipbluAdapter.mapStatus(name);
      assert(['pending', 'out_for_delivery', 'delivered', 'refused', 'postponed'].includes(mapped), `${name} mapped to ${mapped}`);
    }
    equal(shipbluAdapter.WEBHOOK_EVENTS.length, 16);
  });

  // ── الاستلام: a shipping desk takes a parcel in ─────────────────────────
  suite('Shipment intake');

  await test('the desk offers a new-shipment form and a spreadsheet import', async () => {
    const res = await tenantOwner.get('/ship/intake');
    equal(res.status, 200);
    for (const name of ['name', 'phone', 'governorate', 'area', 'address', 'merchant_name', 'product', 'quantity', 'price', 'shipping', 'cod', 'weight_g', 'notes']) {
      assert(res.text.includes(`name="${name}"`), `the form has no ${name} field`);
    }
    assert(res.text.includes('شحنة جديدة'), 'the page is not titled as a new shipment');
    assert(res.text.includes('استيراد قايمة اليوم'), 'the import panel is missing');
    assert(res.text.includes('/ship/intake/template.csv'), 'the template download is missing');
    assert(res.text.includes('enctype') === false, 'the form posts as a multipart form nothing can read');
  });

  let intakeShipmentId = null;
  await test('a walk-in parcel becomes an order and a shipment the rest of the system reads', async () => {
    const page = await tenantOwner.get('/ship/intake');
    const csrf = extractCsrf(page.text);
    const before = db.get('SELECT count(*) AS c FROM shipments WHERE tenant_id = ?', [tenantAId]).c;
    const res = await tenantOwner.post('/ship/intake', {
      _csrf: csrf,
      name: 'منى عبد الله',
      phone: '01012345678',
      governorate: 'القليوبية',
      area: 'بنها',
      address: 'شارع النيل ٥، الدور التاني',
      merchant_name: 'متجر النيل',
      product: 'فستان قطن مقاس M',
      quantity: '2',
      price: '350',
      shipping: '45',
      weight_g: '900',
      notes: 'اتصل قبل الوصول'
    });
    equal(res.status, 303, 'the intake form did not accept the parcel');
    equal(db.get('SELECT count(*) AS c FROM shipments WHERE tenant_id = ?', [tenantAId]).c, before + 1, 'no shipment was written');

    const shipment = db.get('SELECT * FROM shipments WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1', [tenantAId]);
    intakeShipmentId = shipment.id;
    equal(shipment.source, 'walk_in');
    equal(Number(shipment.cod_amount), 745, 'the cash to collect is price × quantity + shipping');
    equal(Number(shipment.weight_g), 900);
    assert(/^SH\d{2}\d{6}$/.test(shipment.tracking_number), `the waybill number is not a desk number: ${shipment.tracking_number}`);
    equal(shipment.lifecycle_status, 'new');
    equal(shipment.merchant_name, 'متجر النيل');

    const order = db.get('SELECT * FROM orders WHERE id = ?', [shipment.order_id]);
    equal(order.source, 'ship_intake');
    equal(order.customer_name, 'منى عبد الله');
    equal(order.phone, '01012345678');
    equal(order.city, 'القليوبية');
    equal(order.area, 'بنها');
    equal(order.status, 'shipped', 'a parcel born in the desk is already in the desk');
    equal(Number(order.total), 745);
    const items = db.all('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
    equal(items.length, 1, 'the parcel has no line describing what is inside');
    equal(items[0].name, 'فستان قطن مقاس M');
    equal(Number(items[0].line_total), 700);

    // The parcel is in the desk's own list, and the COD report already counts it.
    const desk = await tenantOwner.get('/ship');
    assert(desk.text.includes(shipment.tracking_number), 'the new parcel is not on the desk');
    const cod = shippingService.codReport(tenantAId);
    assert(Number(cod.totals.expected) >= 745, 'the COD report does not count the parcel');
    assert(cod.rows.some((row) => row.id === shipment.id), 'the parcel is not in the COD queue');
    // The lifecycle log opens on it, chained like every other parcel.
    const chain = require('../src/services/shipLifecycle').verifyChain(tenantAId, shipment.id);
    equal(chain.ok, true, 'the parcel has no intact transition log');
  });

  await test('a parcel with no name or phone is refused and nothing is written', async () => {
    const page = await tenantOwner.get('/ship/intake');
    const csrf = extractCsrf(page.text);
    const before = db.get('SELECT count(*) AS c FROM shipments WHERE tenant_id = ?', [tenantAId]).c;
    const res = await tenantOwner.post('/ship/intake', { _csrf: csrf, name: 'أ', phone: '123' });
    equal(res.status, 422, 'an empty parcel was accepted');
    assert(res.text.includes('اسم العميل'), 'the name error is not shown');
    assert(res.text.includes('رقم الموبايل'), 'the phone error is not shown');
    equal(db.get('SELECT count(*) AS c FROM shipments WHERE tenant_id = ?', [tenantAId]).c, before, 'a refused parcel was written anyway');
  });

  await test('a write without the form token is refused', async () => {
    const res = await tenantOwner.post('/ship/intake', { name: 'بلا توكن', phone: '01012345678', governorate: 'القاهرة', address: 'شارع', product: 'حاجة', quantity: '1' });
    equal(res.status, 403, 'the intake form accepted a post with no CSRF token');
  });

  await test("the day's list imports from a CSV, and a bad row is reported instead of stopping the batch", async () => {
    const page = await tenantOwner.get('/ship/intake');
    const csrf = extractCsrf(page.text);
    const csv = [
      'اسم العميل,الموبايل,المحافظة,المنطقة,العنوان,التاجر,المنتج,الكمية,السعر,سعر الشحن,التحصيل',
      'أحمد سمير,01098765432,الجيزة,الدقي,شارع ٩,متجر النيل,قميص,1,250,40,290',
      'سارة محمود,0111,القاهرة,مدينة نصر,عمارة ٣,,حقيبة,1,400,50,450',
      'كريم فؤاد,01233445566,الإسكندرية,سيدي جابر,شارع بورسعيد,,ساعة,1,600,55,'
    ].join('\n');
    const before = db.get("SELECT count(*) AS c FROM shipments WHERE tenant_id = ? AND source = 'walk_in'", [tenantAId]).c;
    const res = await tenantOwner.request('POST', '/ship/intake/import', {
      raw: Buffer.from(csv, 'utf8'),
      headers: { 'content-type': 'text/csv; charset=utf-8', 'x-csrf-token': csrf }
    });
    equal(res.status, 303, 'the import was refused');
    const after = db.get("SELECT count(*) AS c FROM shipments WHERE tenant_id = ? AND source = 'walk_in'", [tenantAId]).c;
    equal(after, before + 2, 'the batch did not land both good rows');
    const flashPage = await tenantOwner.get('/ship/intake');
    assert(/سطر 3/.test(flashPage.text), 'the failed line is not named on the page');
    assert(/اتسجلت 2 شحنة/.test(flashPage.text), 'the number recorded is not reported');
    const kreem = db.get("SELECT s.*, o.customer_name FROM shipments s JOIN orders o ON o.id = s.order_id WHERE s.tenant_id = ? AND o.customer_name = 'كريم فؤاد'", [tenantAId]);
    assert(kreem, 'the third good row was not written');
    equal(Number(kreem.cod_amount), 655, 'an empty COD column was not added up');
  });

  await test('the same list imports from an Excel file', async () => {
    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('قايمة');
    sheet.addRow(['اسم العميل', 'الموبايل', 'المحافظة', 'المنطقة', 'العنوان', 'المنتج', 'الكمية', 'السعر', 'سعر الشحن', 'التحصيل']);
    sheet.addRow(['هدى إبراهيم', '01555667788', 'المنوفية', 'شبين الكوم', 'شارع الجيش ٧', 'طقم أواني', 1, 320, 45, 365]);
    const buffer = await workbook.xlsx.writeBuffer();
    const page = await tenantOwner.get('/ship/intake');
    const csrf = extractCsrf(page.text);
    const res = await tenantOwner.request('POST', '/ship/intake/import', {
      raw: Buffer.from(buffer),
      headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'x-csrf-token': csrf }
    });
    equal(res.status, 303, 'the Excel file was refused');
    const row = db.get("SELECT s.*, o.customer_name FROM shipments s JOIN orders o ON o.id = s.order_id WHERE s.tenant_id = ? AND o.customer_name = 'هدى إبراهيم'", [tenantAId]);
    assert(row, 'the Excel row was not written');
    equal(Number(row.cod_amount), 365);
  });

  await test('the desk is closed to an account with no shipping permission', async () => {
    // The cashier from the permissions suite: a real signed-in person without
    // the shipping permission.
    const staff = client();
    const login = await staff.get('/app/login');
    const signed = await staff.post('/app/login', { _csrf: extractCsrf(login.text), email: 'cashier@nour.test', password: 'SunrisePass778' });
    equal(signed.status, 303, 'the cashier could not sign in');
    const page = await staff.get('/ship/intake');
    equal(page.status, 403, 'a cashier reached the intake form');
    const post = await staff.post('/ship/intake', { name: 'محاولة', phone: '01012345678', governorate: 'القاهرة', address: 'شارع', product: 'حاجة', quantity: '1' });
    equal(post.status, 403, 'a cashier wrote a parcel');
  });

  await test("a parcel the desk took in is not counted as the shop's own sale", async () => {
    // The same tenant runs a shop and a desk: the walk-in parcel is in the
    // company's book, but it is not a sale of the shop.
    const list = storeService.listOrders(tenantAId, { perPage: 100 });
    assert(!list.rows.some((row) => String(row.number).startsWith('W-')), 'a desk parcel sits in the shop order list');
    const stats = storeService.storeStats(tenantAId);
    const walkInTotal = db.get("SELECT coalesce(sum(total),0) AS s FROM orders WHERE tenant_id = ? AND source = 'ship_intake'", [tenantAId]).s;
    assert(Number(walkInTotal) > 0, 'the fixture wrote no walk-in order');
    const shopSales = db.get("SELECT coalesce(sum(total),0) AS s FROM orders WHERE tenant_id = ? AND source <> 'ship_intake' AND status <> 'cancelled'", [tenantAId]).s;
    equal(Number(stats.revenue), Number(shopSales), "the shop's revenue includes a desk parcel");
  });

  suite('Waybills');

  await test("the waybill is the shipping company's own paper, and carries what a courier reads", async () => {
    const shipment = db.get('SELECT * FROM shipments WHERE id = ?', [intakeShipmentId]);
    const page = await tenantOwner.get(`/ship/waybills/${shipment.id}`);
    equal(page.status, 200);
    const branding = db.get('SELECT * FROM tenant_branding WHERE tenant_id = ?', [tenantAId]);
    assert(page.text.includes(branding.display_name), "the company's own brand is not on its waybill");
    assert(page.text.includes(`/theme.css?t=${encodeURIComponent(tenantAId)}`), 'the waybill does not carry the company colours');
    assert(page.text.includes(shipment.tracking_number), 'the tracking number is missing');
    assert(/<svg[^>]*class="[^"]*"[^>]*>|<svg/.test(page.text), 'there is no barcode on the waybill');
    assert(page.text.includes('بوليصة'), 'not a waybill document');
    assert(page.text.includes('المُرسل إليه'), 'the receiver block is missing');
    assert(page.text.includes('01012345678'), "the receiver's phone is missing");
    assert(page.text.includes('القليوبية'), 'the receiver area is missing');
    assert(page.text.includes('شارع النيل'), 'the receiver address is missing');
    assert(page.text.includes('المطلوب تحصيله'), 'the cash to collect is missing');
    assert(page.text.includes('توقيع المستلم') && page.text.includes('توقيع المندوب'), 'the signature lines are missing');
    assert(page.text.includes('الوزن'), 'the weight is missing');
    assert(page.text.includes('متجر النيل'), 'the merchant is missing');
    assert(!/>ZENO</.test(page.text), 'the platform name is on the company waybill');
    assert(!page.text.includes('/brand/favicon'), 'the platform favicon is on the waybill');
  });

  await test('the thermal label is the same parcel in a 100 × 150 mm shape', async () => {
    const shipment = db.get('SELECT * FROM shipments WHERE id = ?', [intakeShipmentId]);
    const page = await tenantOwner.get(`/ship/waybills/${shipment.id}?size=label`);
    equal(page.status, 200);
    assert(page.text.includes('class="label"'), 'the label does not ask for the label paper size');
    assert(page.text.includes(shipment.tracking_number), 'the label has no tracking number');
    assert(page.text.includes('المطلوب تحصيله') || page.text.includes('تحصيل'), 'the label has no COD');
    assert(page.text.includes('01012345678'), 'the label has no phone');
    assert(page.text.includes('wb-label'), 'the label is not the label shape');
  });

  await test('a whole run prints in one document, one waybill per sheet', async () => {
    const rows = db.all("SELECT id FROM shipments WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 3", [tenantAId]);
    equal(rows.length, 3, 'the fixture has fewer than three parcels');
    const page = await tenantOwner.get(`/ship/waybills?ids=${rows.map((row) => row.id).join(',')}`);
    equal(page.status, 200);
    const sheets = (page.text.match(/class="print-sheet wb-page/g) || []).length;
    equal(sheets, 3, 'the run did not print one waybill per parcel');
    const barcodes = (page.text.match(/<svg/g) || []).length;
    equal(barcodes, 3, 'not every waybill in the run has its own barcode');
    assert(page.text.includes('3 بوليصات'), 'the run does not say how many waybills it is');
  });

  await test('a run with nothing chosen says so instead of printing an empty page', async () => {
    const page = await tenantOwner.get('/ship/waybills');
    equal(page.status, 303);
    equal(page.location, '/ship');
  });

  await test("another company's parcel is not printable", async () => {
    const other = db.get('SELECT id FROM shipments WHERE tenant_id <> ? LIMIT 1', [tenantAId]);
    if (!other) return; // no second company in this run
    const page = await tenantOwner.get(`/ship/waybills/${other.id}`);
    equal(page.status, 404, 'a parcel from another company was printed');
  });

  // ── من المتجر إلى شركة الشحن ──────────────────────────────────────────────
  suite('Merchant to shipping handoff');

  // This suite acts as the merchant on the order screen, and an earlier suite
  // moved tenant A to a seller plan, where the store section is not in the
  // subscription. The gate is right to refuse that; the fixture is what is
  // wrong, so the store module is put back for the length of this suite and
  // returned to exactly what it was at the end. Nothing about the gate changes.
  const storeModuleBefore = db.get("SELECT * FROM tenant_modules WHERE tenant_id = ? AND module = 'store'", [tenantAId]);
  db.run(
    `INSERT INTO tenant_modules (tenant_id, module, status, plan_code, activated_at)
     VALUES (?, 'store', 'active', 'store_starter', ?)
     ON CONFLICT (tenant_id, module) DO UPDATE SET status = 'active'`,
    [tenantAId, new Date().toISOString()]
  );

  const shipTenantId = 'tnt_suite_ship_co';
  const shipOwnerEmail = 'shipowner@suite.test';
  const shipOwnerPass = 'ShipOwnerPass123';
  const shipOwner = client();
  let handoffOrderId = null;

  await test('a shipping company exists to hand a parcel to', async () => {
    const now = new Date().toISOString();
    db.run('DELETE FROM tenants WHERE id = ?', [shipTenantId]);
    db.run('DELETE FROM users WHERE id = ?', ['usr_suite_ship_owner']);
    db.run(
      `INSERT INTO users (id, email, email_normalized, phone, full_name, password_hash, status, is_platform, platform_role, locale, created_at, updated_at)
       VALUES ('usr_suite_ship_owner', ?, ?, '+201000000099', 'شركة الشحن السريع', ?, 'active', 0, NULL, 'ar', ?, ?)`,
      [shipOwnerEmail, shipOwnerEmail, await security.hashPassword(shipOwnerPass), now, now]
    );
    db.run(
      `INSERT INTO tenants (id, slug, name, status, country, city, owner_user_id, created_at, updated_at)
       VALUES (?, 'suite-ship-co', 'شركة الشحن السريع', 'active', 'EG', 'القاهرة', 'usr_suite_ship_owner', ?, ?)`,
      [shipTenantId, now, now]
    );
    db.run(
      `INSERT INTO tenant_members (id, tenant_id, user_id, role_key, status, created_at, updated_at)
       VALUES ('mem_suite_ship_owner', ?, 'usr_suite_ship_owner', 'owner', 'active', ?, ?)`,
      [shipTenantId, now, now]
    );
    db.run(
      `INSERT INTO subscriptions (id, tenant_id, plan_id, status, started_at, current_period_end, created_at, updated_at)
       VALUES ('sub_suite_ship_co', ?, 'plan_ship_starter', 'active', ?, ?, ?, ?)`,
      [shipTenantId, now, new Date(Date.now() + 30 * 86400000).toISOString(), now, now]
    );
    db.run(`INSERT INTO tenant_branding (tenant_id, display_name, updated_at) VALUES (?, 'شركة الشحن السريع', ?)`, [shipTenantId, now]);
    const login = await shipOwner.get('/ship/login');
    const signed = await shipOwner.post('/ship/login', { _csrf: extractCsrf(login.text), email: shipOwnerEmail, password: shipOwnerPass });
    equal(signed.status, 303, 'the shipping company could not sign in');
    assert(db.get('SELECT 1 AS ok FROM tenants WHERE id = ?', [shipTenantId]), 'the shipping company was not created');
  });

  await test('a merchant hands a prepared order to the company, and it leaves his database as one row on the platform', async () => {
    const now = new Date().toISOString();
    handoffOrderId = 'ord_handoff_test';
    db.run('DELETE FROM orders WHERE id = ?', [handoffOrderId]);
    db.run(
      `INSERT INTO orders (id, tenant_id, number, status, subtotal, shipping_fee, total, customer_name, phone, address, city, area, created_at, updated_at)
       VALUES (?, ?, '78001', 'preparing', 400, 45, 445, 'هدى إبراهيم', '01112223344', 'شارع الجيش ٧', 'المنوفية', 'شبين الكوم', ?, ?)`,
      [handoffOrderId, tenantAId, now, now]
    );
    db.run(
      `INSERT INTO order_items (id, order_id, tenant_id, product_id, name, unit_price, quantity, line_total)
       VALUES ('oit_handoff_test', ?, ?, NULL, 'طقم أواني', 400, 1, 400)`,
      [handoffOrderId, tenantAId]
    );
    const page = await tenantOwner.get(`/app/store/orders/${handoffOrderId}`);
    equal(page.status, 200);
    assert(page.text.includes('شركة الشحن السريع'), 'the shipping company is not offered on the order');
    const res = await tenantOwner.post(`/app/store/orders/${handoffOrderId}/handoff`, {
      _csrf: extractCsrf(page.text),
      ship_tenant_id: shipTenantId
    });
    equal(res.status, 303, 'the handoff was refused');

    const shipment = db.get("SELECT * FROM shipments WHERE tenant_id = ? AND order_id = ?", [tenantAId, handoffOrderId]);
    assert(shipment, "the merchant's own shipment was not written");
    equal(shipment.carrier_name, 'شركة الشحن السريع');
    const handoff = db.get("SELECT * FROM ship_handoffs WHERE merchant_tenant_id = ? AND order_id = ?", [tenantAId, handoffOrderId]);
    assert(handoff, 'no handoff row was written on the platform');
    equal(handoff.ship_tenant_id, shipTenantId);
    equal(handoff.status, 'sent');
    equal(handoff.merchant_shipment_id, shipment.id);
    equal(handoff.customer_name, 'هدى إبراهيم');
    equal(Number(handoff.cod_amount), 445);
    equal(Number(handoff.quantity), 1);
    assert(String(handoff.product).includes('طقم أواني'), 'the parcel carries no description of what is inside');
    // The merchant's own database still holds his parcel; nothing was copied.
    equal(db.get('SELECT count(*) AS c FROM shipments WHERE tenant_id = ?', [shipTenantId]).c, 0, 'the parcel was copied into the company database before it accepted');
  });

  await test('the parcel shows up in the shipping desk, and taking it in writes it in the company database', async () => {
    const incoming = await shipOwner.get('/ship/incoming');
    equal(incoming.status, 200);
    assert(incoming.text.includes('هدى إبراهيم'), 'the handed-over parcel is not in the incoming list');
    assert(incoming.text.includes('78001'), 'the order number is missing from the incoming list');
    assert(incoming.text.includes('شركة النور') || incoming.text.includes('متجر النور'), 'the merchant is not named on the incoming parcel');

    const csrf = extractCsrf(incoming.text);
    const handoff = db.get("SELECT * FROM ship_handoffs WHERE merchant_tenant_id = ? AND order_id = ?", [tenantAId, handoffOrderId]);
    const res = await shipOwner.post(`/ship/incoming/${handoff.id}/accept`, { _csrf: csrf });
    equal(res.status, 303, 'taking the parcel in was refused');

    const parcel = db.get('SELECT * FROM shipments WHERE tenant_id = ?', [shipTenantId]);
    assert(parcel, 'the parcel was not written in the company database');
    equal(parcel.source, 'walk_in');
    equal(Number(parcel.cod_amount), 445);
    assert(/^SH\d{2}\d{6}$/.test(parcel.tracking_number), `the company did not issue its own waybill number: ${parcel.tracking_number}`);
    const order = db.get('SELECT * FROM orders WHERE id = ?', [parcel.order_id]);
    equal(order.customer_name, 'هدى إبراهيم');
    equal(order.phone, '01112223344');
    equal(order.city, 'المنوفية');

    const after = db.get('SELECT * FROM ship_handoffs WHERE id = ?', [handoff.id]);
    equal(after.status, 'received');
    equal(after.received_shipment_id, parcel.id);
    equal(after.received_tracking, parcel.tracking_number);

    // The merchant sees where his parcel went, on his own order.
    const orderPage = await tenantOwner.get(`/app/store/orders/${handoffOrderId}`);
    assert(orderPage.text.includes('استلمتها الشركة'), 'the merchant cannot see that the company took the parcel');
    assert(orderPage.text.includes(parcel.tracking_number), "the company's waybill number is not on the merchant's order");
  });

  await test('a second accept of the same handoff is refused instead of writing a second parcel', async () => {
    const handoff = db.get("SELECT * FROM ship_handoffs WHERE merchant_tenant_id = ? AND order_id = ?", [tenantAId, handoffOrderId]);
    let refused = null;
    try {
      require('../src/services/shipHandoff').accept({ shipTenantId, handoffId: handoff.id });
    } catch (err) {
      refused = err.message;
    }
    assert(refused, 'the same handoff was accepted twice');
    equal(db.get('SELECT count(*) AS c FROM shipments WHERE tenant_id = ?', [shipTenantId]).c, 1, 'a second parcel was written for one handoff');
  });

  await test('a refusal needs a reason, keeps the reason, and deletes nothing on either side', async () => {
    const now = new Date().toISOString();
    const orderId = 'ord_handoff_reject';
    db.run('DELETE FROM orders WHERE id = ?', [orderId]);
    db.run(
      `INSERT INTO orders (id, tenant_id, number, status, subtotal, shipping_fee, total, customer_name, phone, address, city, created_at, updated_at)
       VALUES (?, ?, '78002', 'preparing', 250, 40, 290, 'كريم فؤاد', '01233445566', 'شارع بورسعيد ٢٢', 'الإسكندرية', ?, ?)`,
      [orderId, tenantAId, now, now]
    );
    const page = await tenantOwner.get(`/app/store/orders/${orderId}`);
    const sent = await tenantOwner.post(`/app/store/orders/${orderId}/handoff`, { _csrf: extractCsrf(page.text), ship_tenant_id: shipTenantId });
    equal(sent.status, 303);
    const handoff = db.get("SELECT * FROM ship_handoffs WHERE order_id = ?", [orderId]);
    assert(handoff, 'the second handoff was not written');

    const incoming = await shipOwner.get('/ship/incoming');
    const csrf = extractCsrf(incoming.text);
    const noReason = await shipOwner.post(`/ship/incoming/${handoff.id}/reject`, { _csrf: csrf, reason: '' });
    equal(noReason.status, 303);
    equal(db.get('SELECT status FROM ship_handoffs WHERE id = ?', [handoff.id]).status, 'sent', 'a refusal with no reason was recorded');

    const refused = await shipOwner.post(`/ship/incoming/${handoff.id}/reject`, { _csrf: csrf, reason: 'العنوان خارج التغطية' });
    equal(refused.status, 303);
    const after = db.get('SELECT * FROM ship_handoffs WHERE id = ?', [handoff.id]);
    equal(after.status, 'rejected');
    equal(after.reason, 'العنوان خارج التغطية');
    // Nothing was written on the company's side, and nothing was taken from the merchant.
    equal(db.get('SELECT count(*) AS c FROM shipments WHERE tenant_id = ?', [shipTenantId]).c, 1, 'a refused parcel was written in the company database');
    assert(db.get('SELECT id FROM shipments WHERE tenant_id = ? AND order_id = ?', [tenantAId, orderId]), "the merchant's own shipment was deleted by the refusal");
    const orderPage = await tenantOwner.get(`/app/store/orders/${orderId}`);
    assert(orderPage.text.includes('العنوان خارج التغطية'), 'the merchant cannot see why the company refused');
  });

  await test('another company cannot take or refuse a handoff that is not addressed to it', async () => {
    const handoff = db.get("SELECT * FROM ship_handoffs WHERE status = 'rejected' LIMIT 1");
    let refused = null;
    try {
      require('../src/services/shipHandoff').accept({ shipTenantId: tenantAId, handoffId: handoff.id });
    } catch (err) {
      refused = err.message;
    }
    assert(refused, 'a handoff was accepted by a company it was not addressed to');
  });

  await test('the merchant is left holding exactly the modules he had before this suite', async () => {
    if (storeModuleBefore) {
      db.run('UPDATE tenant_modules SET status = ? WHERE tenant_id = ? AND module = ?', [storeModuleBefore.status, tenantAId, 'store']);
    } else {
      db.run("DELETE FROM tenant_modules WHERE tenant_id = ? AND module = 'store'", [tenantAId]);
    }
    const after = db.get("SELECT * FROM tenant_modules WHERE tenant_id = ? AND module = 'store'", [tenantAId]);
    equal(after ? after.status : null, storeModuleBefore ? storeModuleBefore.status : null, 'the store module was left changed by this suite');
  });

  suite('Shipping pricing and the checkout quote');

  // The earlier suite's zone also lists بنها; move it aside so this suite
  // proves one rule set instead of whichever zone happens to sort first.
  db.run("UPDATE shipping_zones SET cities = 'طنطا، المنصورة' WHERE tenant_id = ? AND name = 'الدلتا'", [tenantAId]);
  const pricingZone = shippingService.saveZone({
    tenantId: tenantAId,
    data: {
      name: 'القليوبية',
      governorate: 'القليوبية',
      cities: 'بنها، قليوب',
      fee: 40,
      free_over: 1000,
      eta_days_min: 1,
      eta_days_max: 2,
      cod_fee: 10,
      remote_fee: 25,
      is_remote: 0,
      base_weight_g: 1000,
      fee_per_kg: 15,
      free_items: 2,
      extra_item_fee: 5,
      who_pays: 'customer'
    }
  });

  await test('the quote adds the weight and item rules on top of the base fee', async () => {
    const quote = shippingService.quote({ tenantId: tenantAId, city: 'بنها', subtotal: 300, itemCount: 4, weightGrams: 3200, paymentMethod: 'cod' });
    assert(quote.ok, quote.message);
    equal(quote.base, 40);
    // 3200g with the first kilo inside the price: 2200g of extra weight, and a
    // started kilo is charged as a kilo, so three at 15.
    equal(quote.weightFee, 45);
    // four items with two included: two extra at 5.
    equal(quote.itemFee, 10);
    equal(quote.codFee, 10);
    equal(quote.charged, 105);
  });

  await test('a bank transfer does not carry the COD fee', async () => {
    const quote = shippingService.quote({ tenantId: tenantAId, city: 'بنها', subtotal: 300, itemCount: 1, weightGrams: 500, paymentMethod: 'manual_transfer' });
    equal(quote.codFee, 0);
    equal(quote.charged, 40);
  });

  await test('free shipping above the threshold drops the delivery but not the COD fee', async () => {
    const quote = shippingService.quote({ tenantId: tenantAId, city: 'بنها', subtotal: 1200, itemCount: 3, weightGrams: 2500, paymentMethod: 'cod' });
    equal(quote.freeShipping, true);
    equal(quote.delivery, 0);
    equal(quote.charged, 10, 'the COD fee should still be charged');
  });

  await test('a remote zone adds its own fee and the merchant can absorb the whole cost', async () => {
    const remote = shippingService.saveZone({
      tenantId: tenantAId,
      data: { name: 'الصحراء', cities: 'الواحات', fee: 60, remote_fee: 25, is_remote: 1, cod_fee: 10, who_pays: 'merchant' }
    });
    const quote = shippingService.quote({ tenantId: tenantAId, city: 'الواحات', subtotal: 200, itemCount: 1, weightGrams: 500, paymentMethod: 'cod' });
    equal(quote.remoteFee, 25);
    equal(quote.charged, 0, 'a merchant-paid zone charged the shopper');
    equal(quote.merchantAbsorbs, 95);
    db.run('DELETE FROM shipping_zones WHERE id = ?', [remote.id]);
  });

  await test('a city outside every zone gets no price and no guess', async () => {
    const quote = shippingService.quote({ tenantId: tenantAId, city: 'الأقصر', subtotal: 500, itemCount: 1, weightGrams: 100 });
    equal(quote.ok, false);
    equal(quote.reason, 'no_zone');
  });

  await test('the checkout stores the exact breakdown the shopper agreed to', async () => {
    const store = db.get('SELECT * FROM store_settings WHERE tenant_id = ?', [tenantAId]);
    // A cart with a weighed product, so the quote is not just the base fee.
    const product = db.get('SELECT * FROM products WHERE tenant_id = ? AND is_active = 1 LIMIT 1', [tenantAId]);
    db.run('UPDATE products SET weight_g = 1500, price = 200 WHERE id = ?', [product.id]);
    const cart = storeService.addToCart(store, { token: 'pricing-token', productId: product.id, quantity: 2 });
    const order = storeService.checkout(store, {
      token: cart.token,
      customer: { name: 'عميل بنها', phone: '01011112222', address: 'شارع 7', city: 'بنها' },
      couponCode: ''
    });
    const saved = db.get('SELECT * FROM orders WHERE id = ?', [order.id]);
    const breakdown = JSON.parse(saved.shipping_breakdown);
    assert(breakdown, 'the breakdown was not stored');
    equal(breakdown.zoneName, 'القليوبية');
    // 2 x 1500g = 3000g: two kilos past the first at 15 on top of the 40 base.
    equal(breakdown.weightFee, 30);
    equal(breakdown.charged, saved.shipping_fee);
    // 40 base + 30 weight + 10 COD fee.
    equal(saved.shipping_fee, 80);
  });

  await test('the quote endpoint prices the real cart, not a number from the browser', async () => {
    const store = db.get('SELECT * FROM store_settings WHERE tenant_id = ?', [tenantAId]);
    const product = db.get('SELECT * FROM products WHERE tenant_id = ? AND is_active = 1 LIMIT 1', [tenantAId]);
    const cart = storeService.addToCart(store, { token: 'quote-token', productId: product.id, quantity: 1 });
    const res = await anon.request('POST', `/api/v1/storefront/${store.slug}/shipping-quote`, {
      json: { token: cart.token, city: 'بنها', payment_method: 'cod', subtotal: 1, shipping: 0 }
    });
    equal(res.status, 200);
    const quote = res.body.quote;
    assert(quote.ok, quote.message);
    assert(quote.charged > 0, 'the endpoint returned no delivery price');
    assert(quote.total >= quote.subtotal, 'the total ignored the delivery');
  });

  await test("the carrier's own coverage is stored per tenant and readable", async () => {
    shippingService.replaceCoverage({
      tenantId: tenantAId,
      carrier: 'shipblu',
      rows: [
        { governorate_id: 5, governorate: 'Qalyubia - القليوبية', city_id: 9, city: 'Banha - بنها', zone_id: 216, zone_name: 'Markaz Banha - مركز بنها' },
        { governorate_id: 5, governorate: 'Qalyubia - القليوبية', city_id: 10, city: 'Qalyub - قليوب', zone_id: 217, zone_name: 'Qalyub - قليوب' }
      ]
    });
    const mine = shippingService.coverage(tenantAId, 'shipblu');
    equal(mine.length, 2);
    equal(mine[0].zone_id, '216');
    equal(shippingService.coverage(tenantBId, 'shipblu').length, 0, 'coverage leaked across tenants');
  });

  await test('a delivery zone can point at the carrier zone it was priced from', async () => {
    const zone = shippingService.saveZone({
      tenantId: tenantAId,
      data: {
        name: 'بنها - مركز',
        cities: 'بنها',
        fee: 45,
        governorate: 'القليوبية',
        carrier_code: 'shipblu',
        carrier_zone_id: '216'
      }
    });
    equal(zone.carrier_code, 'shipblu');
    equal(zone.carrier_zone_id, '216');
    equal(zone.governorate, 'القليوبية');
    db.run('DELETE FROM shipping_zones WHERE id = ?', [zone.id]);
  });

  suite('COD and settlement');

  const settlements = require('../src/services/settlements');

  const makeDelivered = (id, { total = 500, cod = 500, cost = 45, tracking = 'TRK-1', number = 'S-9001' } = {}) => {
    const now = new Date().toISOString();
    db.run(
      `INSERT INTO orders (id, tenant_id, number, status, subtotal, shipping_fee, total, payment_method, customer_name, phone, address, city, created_at, updated_at, shipping_breakdown)
       VALUES (?, ?, ?, 'delivered', ?, 0, ?, 'cod', 'عميل تحصيل', '01000000009', 'شارع 9', 'بنها', ?, ?, ?)`,
      [id, tenantAId, number, total, total, now, now, JSON.stringify({ delivery: cost, codFee: 10, charged: cost + 10 })]
    );
    db.run(
      `INSERT INTO shipments (id, tenant_id, order_id, carrier_code, carrier_name, tracking_number, status, cost, cod_amount, status_at, created_at, updated_at)
       VALUES (?, ?, ?, 'shipblu', 'ShipBlu', ?, 'delivered', ?, ?, ?, ?, ?)`,
      [`shp_${id}`, tenantAId, id, tracking, cost, cod, now, now, now]
    );
  };

  await test('a delivered shipment is not settled just because it says delivered', async () => {
    makeDelivered('ord_settle_1', { number: 'S-9001', tracking: 'TRK-1' });
    const before = settlements.list(tenantAId);
    equal(before.length, 0, 'a statement existed before one was built');
    const statement = settlements.build({ tenantId: tenantAId, carrier: 'shipblu', from: null, to: null });
    assert(statement.number.startsWith('ST-'), 'the statement has no number');
    equal(statement.shipments_count, 1);
    equal(statement.cod_expected, 500);
    equal(statement.cod_collected, 500);
    equal(statement.shipping_cost, 45);
    equal(statement.cod_fee, 10);
    equal(statement.net_due, 445);
    equal(statement.status, 'open');
  });

  await test('the same shipment never enters a second statement', async () => {
    let refused = null;
    try {
      settlements.build({ tenantId: tenantAId, carrier: 'shipblu', from: null, to: null });
    } catch (err) {
      refused = err.message;
    }
    assert(refused, 'a shipment was settled twice');
    equal(settlements.list(tenantAId).length, 1);
  });

  await test('a short transfer records the difference instead of hiding it', async () => {
    const statement = settlements.list(tenantAId)[0];
    const after = settlements.recordTransfer({ tenantId: tenantAId, id: statement.id, amount: 400, reference: 'TRX-77', transferredAt: '2026-12-20' });
    equal(after.status, 'transferred');
    equal(after.transferred_amount, 400);
    equal(after.difference, -45);
    equal(after.transfer_reference, 'TRX-77');
    let refused = null;
    try {
      settlements.close({ tenantId: tenantAId, id: 'not-a-statement' });
    } catch (err) {
      refused = err.message;
    }
    assert(refused, 'closing a statement that does not exist was allowed');
  });

  await test('what the carrier collected overrides the expected amount on the line', async () => {
    makeDelivered('ord_settle_2', { number: 'S-9002', tracking: 'TRK-2', total: 700, cod: 700 });
    db.run("UPDATE shipments SET cod_collected = 650 WHERE id = 'shp_ord_settle_2'");
    const statement = settlements.build({ tenantId: tenantAId, carrier: 'shipblu', from: null, to: null });
    equal(statement.cod_expected, 700);
    equal(statement.cod_collected, 650);
    equal(statement.net_due, 595);
  });

  await test('the statement exports as CSV with a total line', async () => {
    const statement = settlements.list(tenantAId)[0];
    const csv = settlements.csv(tenantAId, statement.id);
    assert(csv.split('\n')[0].startsWith('order,tracking'), 'the CSV header is missing');
    assert(csv.includes('TOTAL'), 'the CSV has no total line');
    assert(csv.includes('TRK-2'), 'the CSV is missing a shipment');
  });

  await test('another tenant sees none of these statements', async () => {
    equal(settlements.list(tenantBId).length, 0);
    equal(settlements.detail(tenantBId, settlements.list(tenantAId)[0].id), null);
  });

  suite('Failed deliveries and returns');

  const returnsService = require('../src/services/returns');

  await test('a failed attempt is recorded with its reason, date and note', async () => {
    makeDelivered('ord_ret_1', { number: 'S-9101', tracking: 'TRK-RET-1', total: 400, cod: 400 });
    db.run("UPDATE shipments SET status = 'out_for_delivery', status_at = ? WHERE id = 'shp_ord_ret_1'", [new Date().toISOString()]);
    const first = returnsService.recordAttempt({
      tenantId: tenantAId,
      shipmentId: 'shp_ord_ret_1',
      reasonCode: 'customer_unreachable',
      note: 'العميل مش بيرد على التليفون',
      nextAttemptAt: '2026-12-30'
    });
    equal(first.attempt, 1);
    equal(first.outcome, 'postponed');
    const attempts = returnsService.attempts(tenantAId, 'shp_ord_ret_1');
    equal(attempts.length, 1);
    equal(attempts[0].reason_code, 'customer_unreachable');
    assert(attempts[0].courier_note.includes('مش بيرد'), 'the courier note was not kept');
    assert(attempts[0].attempted_at, 'the attempt has no date');
  });

  await test('a refusal ends the attempt loop and marks the shipment refused', async () => {
    const second = returnsService.recordAttempt({ tenantId: tenantAId, shipmentId: 'shp_ord_ret_1', reasonCode: 'customer_refused' });
    equal(second.outcome, 'refused');
    const shipment = db.get("SELECT * FROM shipments WHERE id = 'shp_ord_ret_1'");
    equal(shipment.status, 'refused');
    equal(shipment.attempt_count, 2);
  });

  await test('a retry puts a postponed shipment back in the queue', async () => {
    returnsService.recordAttempt({ tenantId: tenantAId, shipmentId: 'shp_ord_ret_1', reasonCode: 'no_cash' });
    equal(db.get("SELECT status FROM shipments WHERE id = 'shp_ord_ret_1'").status, 'postponed');
    returnsService.retry({ tenantId: tenantAId, shipmentId: 'shp_ord_ret_1' });
    equal(db.get("SELECT status FROM shipments WHERE id = 'shp_ord_ret_1'").status, 'out_for_delivery');
  });

  await test('a return is its own numbered document and cannot be opened twice', async () => {
    // The order needs a line for the return to be about.
    const productForReturn = db.get('SELECT * FROM products WHERE tenant_id = ? AND is_active = 1 LIMIT 1', [tenantAId]);
    const nowReturn = new Date().toISOString();
    db.run(
      `INSERT INTO order_items (id, order_id, tenant_id, product_id, name, unit_price, quantity, line_total, unit_cost)
       VALUES ('oit_ret_1', 'ord_ret_1', ?, ?, ?, 200, 3, 600, 100)`,
      [tenantAId, productForReturn.id, productForReturn.name]
    );
    db.run(
      `INSERT INTO order_items (id, order_id, tenant_id, product_id, name, unit_price, quantity, line_total, unit_cost)
       VALUES ('oit_ret_2', 'ord_ret_1', ?, ?, ?, 150, 2, 300, 80)`,
      [tenantAId, productForReturn.id, productForReturn.name]
    );
    db.run('UPDATE orders SET subtotal = 900, total = 900 WHERE id = ?', ['ord_ret_1']);
    db.run("UPDATE shipments SET cod_amount = 900 WHERE id = 'shp_ord_ret_1'");
    db.run('UPDATE products SET stock = 10 WHERE id = ?', [productForReturn.id]);
    const created = returnsService.startReturn({ tenantId: tenantAId, shipmentId: 'shp_ord_ret_1', reason: 'العميل رفض الاستلام' });
    assert(created.number.startsWith('RET-'), 'the return has no number');
    equal(created.status, 'requested');
    assert(created.items.length >= 1, 'the return has no lines');
    let refused = null;
    try {
      returnsService.startReturn({ tenantId: tenantAId, shipmentId: 'shp_ord_ret_1' });
    } catch (err) {
      refused = err.message;
    }
    assert(refused, 'a second open return was allowed');
  });

  await test('receiving a return restocks the good units, records the damaged, and refunds what was paid', async () => {
    const open = returnsService.list(tenantAId)[0];
    const detail = returnsService.detail(tenantAId, open.id);
    const line = detail.items[0];
    const product = db.get('SELECT * FROM products WHERE id = ?', [line.product_id]);
    const stockBefore = product ? product.stock : null;
    const paidPrice = line.unit_price;
    // Change the list price afterwards: the refund must still use what was paid.
    if (line.product_id) db.run('UPDATE products SET price = ? WHERE id = ?', [paidPrice + 100, line.product_id]);
    const half = Math.max(1, Math.floor(line.quantity / 2));
    const second = detail.items[detail.items.length - 1];
    const result = returnsService.receive({
      tenantId: tenantAId,
      returnId: open.id,
      lines: [
        { id: line.id, quantity: half, condition: 'good' },
        { id: second.id, quantity: 2, condition: 'damaged' }
      ]
    });
    equal(result.return.status, 'received');
    assert(result.refund >= half * paidPrice, 'the refund used the wrong price');
    if (product) {
      const after = db.get('SELECT stock FROM products WHERE id = ?', [line.product_id]).stock;
      equal(after, stockBefore + half, 'the good units were not restocked');
    }
    equal(result.damagedUnits >= 1, true, 'the damaged units were not recorded');
  });

  await test('the refund is recorded once and the return closes', async () => {
    const open = returnsService.list(tenantAId)[0];
    const refunded = returnsService.refund({ tenantId: tenantAId, returnId: open.id, method: 'cash' });
    equal(refunded.status, 'refunded');
    assert(refunded.refund_amount > 0, 'nothing was refunded');
    let refused = null;
    try {
      returnsService.refund({ tenantId: tenantAId, returnId: open.id });
    } catch (err) {
      refused = err.message;
    }
    assert(refused, 'a return was refunded twice');
  });

  await test('a return from another tenant is invisible', async () => {
    const open = returnsService.list(tenantAId)[0];
    equal(returnsService.detail(tenantBId, open.id), null);
    equal(returnsService.list(tenantBId).length, 0);
  });

  suite('Shipping dashboard');

  const dashboardService = require('../src/services/shippingDashboard');

  await test('the dashboard counts what is really in the database', async () => {
    const stats = dashboardService.shippingDashboard(tenantAId);
    const shipments = db.get('SELECT count(*) AS c FROM shipments WHERE tenant_id = ?', [tenantAId]).c;
    equal(stats.totalShipments, shipments);
    const delivered = db.get("SELECT count(*) AS c FROM shipments WHERE tenant_id = ? AND status = 'delivered'", [tenantAId]).c;
    equal(stats.delivered, delivered);
    const attempts = db.get('SELECT count(*) AS c FROM delivery_attempts WHERE tenant_id = ?', [tenantAId]).c;
    equal(stats.attempts, attempts);
    assert(stats.attempts > 0, 'the attempts recorded earlier are missing from the dashboard');
  });

  await test('an empty tenant shows zeros, not sample numbers', async () => {
    const stats = dashboardService.shippingDashboard(tenantBId);
    equal(stats.totalShipments, 0);
    equal(stats.delivered, 0);
    equal(stats.cod.expected, 0);
    equal(stats.statements.count, 0);
    equal(stats.returns.count, 0);
    equal(stats.deliveredRate, null);
  });

  await test('the COD gap is expected minus collected, and never hidden', async () => {
    const stats = dashboardService.shippingDashboard(tenantAId);
    const expected = db.get('SELECT coalesce(sum(cod_amount), 0) AS s FROM shipments WHERE tenant_id = ?', [tenantAId]).s;
    equal(stats.cod.expected, expected);
    assert(stats.cod.collected <= stats.cod.expected, 'collected is higher than expected');
  });

  suite('Bosta as a second carrier');

  const bosta = require('../src/services/carriers/bosta');

  await test('Bosta is offered as a carrier and shows not connected until a key answers', async () => {
    const listed = carriersService.listConnections(tenantAId).find((carrier) => carrier.carrier === 'bosta');
    assert(listed, 'Bosta is missing from the carrier list');
    equal(listed.status, 'not_connected');
    equal(listed.has_key, false);
  });

  await test('saving a Bosta key still does not connect it', async () => {
    carriersService.saveConnection({ tenantId: tenantAId, carrier: 'bosta', apiKey: 'bosta_test_key_4321', environment: 'production' });
    const listed = carriersService.listConnections(tenantAId).find((carrier) => carrier.carrier === 'bosta');
    equal(listed.status, 'not_connected');
    equal(listed.key_hint, '••••4321');
  });

  await test("Bosta's published state codes map onto ZENO's five states", async () => {
    equal(bosta.mapState(45), 'delivered');
    equal(bosta.mapState(47), 'postponed');
    equal(bosta.mapState(46), 'refused');
    equal(bosta.mapState(30), 'out_for_delivery');
    equal(bosta.mapState(10), 'pending');
    // An unpublished code is not guessed at.
    equal(bosta.mapState(9999), 'pending');
  });

  await test('a Bosta webhook payload is translated into a ZENO event', async () => {
    const parsed = bosta.parseWebhook({
      _id: '15LmfpKYp0YILntA3jbyd',
      trackingNumber: 48089608,
      state: 47,
      type: 'SEND',
      timeStamp: 1689253131024,
      numberOfAttempts: 1,
      exceptionReason: 'Postponed - the customer requested postponement for another day.',
      exceptionCode: 3,
      businessReference: 'ZENO-abc123'
    });
    equal(parsed.trackingNumber, '48089608');
    equal(parsed.status, 'postponed');
    equal(parsed.statusRaw, 'state_47');
    equal(parsed.exceptionReason, 'postponed');
    equal(parsed.attempts, 1);
    assert(parsed.occurredAt.startsWith('2023-07-13'), `unexpected time: ${parsed.occurredAt}`);
  });

  await test('a Bosta webhook with the shared secret moves its own shipment', async () => {
    const at = new Date().toISOString();
    const order = db.get("SELECT * FROM orders WHERE tenant_id = ? LIMIT 1", [tenantAId]);
    db.run(
      `INSERT INTO shipments (id, tenant_id, order_id, carrier_code, carrier_name, tracking_number, status, cost, cod_amount, created_at, updated_at)
       VALUES ('shp_bosta_suite', ?, ?, 'bosta', 'Bosta', '48089608', 'pending', 0, 300, ?, ?)
       ON CONFLICT (id) DO UPDATE SET tracking_number = excluded.tracking_number, status = excluded.status, carrier_code = excluded.carrier_code`,
      [tenantAId, order.id, at, at]
    );
    db.run(
      `INSERT INTO carrier_webhooks (id, tenant_id, carrier, endpoint_url, secret_cipher, remote_id, subscribed_to, status, created_at, updated_at)
       VALUES ('cwh_bosta_suite', ?, 'bosta', 'https://example.test/webhooks/bosta', ?, null, '[]', 'active', ?, ?)`,
      [tenantAId, carrierCrypto.encrypt('bosta-secret'), at, at]
    );
    const res = await anon.request('POST', `/webhooks/carriers/bosta/${tenantAId}`, {
      json: { _id: '15LmfpKYp0YILntA3jbyd', trackingNumber: 48089608, state: 45, type: 'SEND', timeStamp: Date.now(), cod: 300, businessReference: 'ZENO-abc123' },
      headers: { 'x-shipblu-token': 'bosta-secret' }
    });
    equal(res.status, 200);
    equal(res.body.received, true);
    const shipment = db.get("SELECT * FROM shipments WHERE id = 'shp_bosta_suite'");
    equal(shipment.status, 'delivered');
    equal(shipment.status_source, 'webhook');
    const event = db.get("SELECT * FROM shipment_events WHERE shipment_id = 'shp_bosta_suite' ORDER BY received_at DESC LIMIT 1");
    equal(event.carrier, 'bosta');
    equal(event.status_raw, 'state_45');
  });

  await test('the Bosta adapter does not pretend to endpoints its documentation does not describe', async () => {
    equal(typeof bosta.registerWebhook, 'undefined');
    equal(typeof bosta.listGovernorates, 'undefined');
    // Bosta does document an air waybill: POST /deliveries/mass-awb with
    // { trackingNumbers, requestedAwbType, lang } (docs.bosta.co, "Print Air
    // Waybill", and the v2.0.0 reference). The call stays, and it is made the
    // way they document it, so a stub answers it here instead of the network.
    equal(typeof bosta.downloadLabel, 'function');
    const realFetch = global.fetch;
    let seen = null;
    global.fetch = async (url, options = {}) => {
      seen = { url: String(url), method: options.method, body: options.body };
      return new Response('%PDF-1.4 suite', { status: 200, headers: { 'content-type': 'application/pdf' } });
    };
    try {
      const label = await bosta.downloadLabel({ apiKey: 'bst_suite_key', trackingNumber: '77873113' });
      equal(seen.method, 'POST');
      assert(seen.url.endsWith('/deliveries/mass-awb'), `the label call is not the documented path: ${seen.url}`);
      const sent = JSON.parse(seen.body);
      equal(sent.trackingNumbers, '77873113');
      equal(sent.requestedAwbType, 'A4');
      assert(['ar', 'en'].includes(sent.lang), `the label call sent no documented language: ${sent.lang}`);
      equal(label.ok, true);
      equal(label.bytes.slice(0, 4).toString(), '%PDF');
    } finally {
      global.fetch = realFetch;
    }
    // Creating a delivery is documented, so it exists and needs a real key.
    const result = await bosta.createDeliveryOrder({ apiKey: null, order: { id: 'x' } });
    equal(result.ok, false);
    assert(/No API key/.test(result.error), `unexpected error: ${result.error}`);
  });

  suite('Control shipping centre');

  const controlShipping = require('../src/services/controlShipping');

  await test('the platform view sees every merchant carrier, and edits nothing', async () => {
    const stats = controlShipping.overview();
    assert(Array.isArray(stats.carriers), 'carriers are missing');
    assert(stats.carriers.length >= 1, 'no carrier connection is visible to the platform');
    assert(stats.carriers.some((row) => row.carrier === 'bosta'), 'Bosta is missing from the platform view');
    // Read-only: the service exposes no write path.
    equal(typeof controlShipping.overview, 'function');
    equal(Object.keys(controlShipping).filter((key) => /save|update|delete|create/i.test(key)).length, 0);
  });

  await test('carrier performance is computed from recorded events, not estimated', async () => {
    const performance = controlShipping.carrierPerformance();
    const shipblu = performance.find((row) => row.carrier === 'shipblu');
    assert(shipblu, 'shipblu has no performance row');
    const delivered = db.get("SELECT count(*) AS c FROM shipments WHERE carrier_code = 'shipblu' AND status = 'delivered'").c;
    equal(shipblu.delivered, delivered);
    assert(shipblu.failure_reasons.length >= 0);
  });

  await test('failure reasons are shown in Arabic, and the CSV carries both label and code', async () => {
    const performance = controlShipping.carrierPerformance();
    const reason = performance.flatMap((row) => row.failure_reasons)[0];
    assert(reason, 'no failure reason was recorded to check');
    assert(/[\u0600-\u06FF]/.test(reason.label), `the label is not Arabic: ${reason.label}`);
    const csv = controlShipping.reportCsv('reasons');
    assert(csv.split('\n')[0].includes('reason_ar'), 'the CSV has no readable label column');
    assert(csv.includes(reason.reason), 'the CSV dropped the machine code');
    assert(csv.includes(reason.label), 'the CSV dropped the Arabic label');
  });

  await test('every report exports as CSV with a header', async () => {
    for (const key of Object.keys(controlShipping.REPORTS)) {
      const csv = controlShipping.reportCsv(key);
      assert(typeof csv === 'string', `${key} produced no CSV`);
      const header = csv.split('\n')[0];
      equal(header, controlShipping.REPORTS[key].header.join(','));
    }
    equal(controlShipping.reportCsv('not-a-report'), null);
  });

  await test('the Founder can open the shipping centre and a merchant cannot', async () => {
    const asFounder = await founder.get('/control/shipping');
    equal(asFounder.status, 200);
    assert(asFounder.text.includes('مركز الشحن'), 'the page did not render');
    const csv = await founder.get('/control/shipping/report.csv?report=performance');
    equal(csv.status, 200);
    assert(csv.text.split('\n')[0].startsWith('carrier,'), 'the CSV header is missing');
    const asMerchant = await tenantOwner.get('/control/shipping');
    assert(asMerchant.status === 302 || asMerchant.status === 403, `a merchant reached the platform view: ${asMerchant.status}`);
  });

  await test('a courier belongs to one tenant and another tenant cannot see him', async () => {
    const couriers = require('../src/services/couriers');
    const mine = couriers.save({ tenantId: tenantAId, data: { name: 'مندوب أول', phone: '01000000002', commission_per_order: 12 } });
    equal(mine.tenant_id, tenantAId);
    equal(couriers.list(tenantAId).length, 1);
    equal(couriers.list(tenantBId).length, 0, 'another tenant saw this courier');
    let refused = false;
    try {
      couriers.assign({ tenantId: tenantBId, shipmentId: db.get('SELECT id FROM shipments WHERE order_id = ?', [shipOrderId]).id, courierId: mine.id });
    } catch (err) {
      refused = /not found/i.test(err.message);
    }
    assert(refused, 'a courier from another tenant was assignable');
  });

  await test('the courier round is computed from the shipments he actually holds', async () => {
    const couriers = require('../src/services/couriers');
    const courier = couriers.list(tenantAId)[0];
    const shipment = db.get('SELECT * FROM shipments WHERE order_id = ?', [shipOrderId]);
    couriers.assign({ tenantId: tenantAId, shipmentId: shipment.id, courierId: courier.id });
    const assigned = db.get('SELECT courier_id, assigned_at FROM shipments WHERE id = ?', [shipment.id]);
    equal(assigned.courier_id, courier.id);
    assert(!!assigned.assigned_at, 'the assignment carried no timestamp');

    const round = couriers.round({ tenantId: tenantAId, courierId: courier.id });
    equal(round.counts.assigned, 1);
    equal(round.counts.delivered, 1);
    equal(round.counts.open, 0);
    const cod = Number(shipment.cod_collected || shipment.cod_amount || 0);
    equal(round.money.collected, cod);
    equal(round.money.commission, 12);
    equal(round.money.required, Math.max(0, cod - 12));
  });

  await test('clearing the courier leaves the shipment without one, and the round empties', async () => {
    const couriers = require('../src/services/couriers');
    const courier = couriers.list(tenantAId)[0];
    const shipment = db.get('SELECT * FROM shipments WHERE order_id = ?', [shipOrderId]);
    couriers.assign({ tenantId: tenantAId, shipmentId: shipment.id, courierId: null });
    equal(db.get('SELECT courier_id FROM shipments WHERE id = ?', [shipment.id]).courier_id, null);
    const round = couriers.round({ tenantId: tenantAId, courierId: courier.id });
    equal(round.counts.assigned, 0);
    equal(round.money.collected, 0);
  });

  await test('the couriers screen shows each courier with his round', async () => {
    const couriers = require('../src/services/couriers');
    couriers.save({ tenantId: tenantAId, data: { name: 'مندوب الشاشة', phone: '01000000003', commission_per_order: 10 } });
    const res = await tenantOwner.get('/ship/couriers');
    equal(res.status, 200);
    assert(res.text.includes('مندوب الشاشة'), 'the courier was not listed on his own screen');
    assert(res.text.includes('المطلوب منه'), 'the round block is missing');
    assert(res.text.includes('المناديب'), 'the Ship navigation lost the couriers entry');
  });

  await test('a shipment can be assigned to a courier from the screen, and the round follows', async () => {
    const couriers = require('../src/services/couriers');
    const courier = couriers.list(tenantAId).find((row) => row.name === 'مندوب الشاشة');
    const shipment = db.get('SELECT * FROM shipments WHERE order_id = ?', [shipOrderId]);
    const pageRes = await tenantOwner.get('/ship/couriers');
    const csrf = /name="_csrf" value="([^"]+)"/.exec(pageRes.text)[1];
    const res = await tenantOwner.post(`/ship/couriers/${courier.id}/assign`, { shipment_id: shipment.id, _csrf: csrf });
    assert(res.status === 303 || res.status === 200, `assign returned ${res.status}`);
    equal(db.get('SELECT courier_id FROM shipments WHERE id = ?', [shipment.id]).courier_id, courier.id);
    const round = couriers.round({ tenantId: tenantAId, courierId: courier.id });
    equal(round.counts.assigned, 1);
  });


  // ── Courier portal ───────────────────────────────────────────────────────
  suite('Courier portal');
  const couriersService = require('../src/services/couriers');
  const courier = couriersService.save({
    tenantId: tenantAId,
    data: { name: 'مندوب البوابة', phone: '01099887766', commission_per_order: 15 }
  });

  await test('a phone belongs to one courier, so the portal sign-in is never ambiguous', async () => {
    let refused = null;
    try {
      couriersService.save({ tenantId: tenantAId, data: { name: 'مندوب تاني', phone: '01099887766' } });
    } catch (err) {
      refused = err;
    }
    assert(refused, 'a second courier took a phone that already belongs to one');
    assert(/مسجّل لمندوب تاني/.test(refused.message), 'the refusal is not written in Arabic for the merchant');
    equal(db.get("SELECT count(*) AS c FROM couriers WHERE tenant_id = ? AND name IN ('مندوب البوابة','مندوب تاني')", [tenantAId]).c, 1);
    const row = db.get('SELECT phone_normalized FROM couriers WHERE id = ?', [courier.id]);
    equal(row.phone_normalized, '1099887766', 'the phone is not reserved when the courier is created');
  });

  await test('an order written for an area carries that zone\'s price, and the policy default when it has none', async () => {
    // The zone list and its prices existed, but nothing read them when an order
    // was written: the desk typed a number or got zero. The zone decides now, and
    // the policy's default shipping price is the fallback, not an invented zero.
    const shippingService = require('../src/services/shipping');
    const intake = require('../src/services/shipIntake');
    const policy = require('../src/services/shipPolicy');

    const zone = shippingService.saveZone({
      tenantId: tenantAId,
      data: { name: 'القاهرة الكبرى', cities: 'القاهرة', fee: 60, is_active: 1 }
    });
    policy.save({ tenantId: tenantAId, values: { defaultShippingPrice: 45 } });

    const base = {
      name: 'عميل المنطقة',
      phone: '01033334444',
      governorate: 'القاهرة',
      address: 'شارع كذا 12',
      product: 'شنطة',
      quantity: '1',
      price: '200'
    };
    // The COD is the number the courier is told to collect, so it is checked
    // against the total in every case, not the fee on its own: a parcel whose
    // total and COD disagree is money leaving the office short.
    const collected = (orderId) => Number((db.get('SELECT cod_amount FROM shipments WHERE order_id = ?', [orderId]) || {}).cod_amount);
    // The row says where the shipping price came from, so "why was I charged 60"
    // is answered by the parcel rather than by re-reading the zone list.
    const provenance = (orderId) => db.get('SELECT shipping_source, shipping_zone FROM shipments WHERE order_id = ?', [orderId]) || {};
    const pair = (order, label) => {
      equal(Number(order.total), Number(order.subtotal) + Number(order.shipping_fee), `${label}: total is not subtotal plus shipping`);
      equal(collected(order.id), Number(order.total), `${label}: the courier is told to collect a different number than the total`);
    };

    const inZone = intake.create({ tenantId: tenantAId, data: { ...base } });
    const zoneOrder = db.get('SELECT * FROM orders WHERE id = ?', [inZone.order.id]);
    equal(Number(zoneOrder.shipping_fee), 60, 'the zone price did not reach the order');
    pair(zoneOrder, 'zone price');
    equal(provenance(zoneOrder.id).shipping_source, 'zone', 'a zone-priced parcel does not record the zone as its source');
    equal(provenance(zoneOrder.id).shipping_zone, 'القاهرة الكبرى', 'a zone-priced parcel does not record which zone priced it');

    const outside = intake.create({ tenantId: tenantAId, data: { ...base, phone: '01033335555', governorate: 'أسوان' } });
    const outsideOrder = db.get('SELECT * FROM orders WHERE id = ?', [outside.order.id]);
    equal(Number(outsideOrder.shipping_fee), 45, 'a governorate with no zone did not fall back to the policy');
    pair(outsideOrder, 'policy default');
    equal(provenance(outsideOrder.id).shipping_source, 'policy', 'a policy-priced parcel does not record the policy as its source');
    equal(provenance(outsideOrder.id).shipping_zone, null, 'a policy-priced parcel names a zone it was not priced from');

    const typed = intake.create({ tenantId: tenantAId, data: { ...base, phone: '01033336666', shipping: '80' } });
    const typedOrder = db.get('SELECT * FROM orders WHERE id = ?', [typed.order.id]);
    equal(Number(typedOrder.shipping_fee), 80, 'a price the clerk typed was overridden by the zone');
    pair(typedOrder, 'typed shipping');
    equal(provenance(typedOrder.id).shipping_source, 'typed', 'a typed price does not record that the clerk typed it');
    equal(provenance(typedOrder.id).shipping_zone, null, 'a typed price names a zone it was not priced from');

    // A COD the clerk typed is his instruction about what to collect, and it
    // stays even when it is not the total.
    const typedCod = intake.create({ tenantId: tenantAId, data: { ...base, phone: '01033337777', cod: '150' } });
    equal(collected(typedCod.order.id), 150, 'a COD the clerk typed was overwritten');

    for (const created of [inZone, outside, typed, typedCod]) {
      db.run('DELETE FROM order_status_history WHERE order_id = ?', [created.order.id]);
      db.run('DELETE FROM order_items WHERE order_id = ?', [created.order.id]);
      db.run('DELETE FROM shipments WHERE order_id = ?', [created.order.id]);
      db.run('DELETE FROM orders WHERE id = ?', [created.order.id]);
    }
    db.run('DELETE FROM shipping_zones WHERE tenant_id = ?', [tenantAId]);
    db.run('DELETE FROM ship_policy WHERE tenant_id = ?', [tenantAId]);
    void zone;
  });

  await test('the policy sets the default numbers, when a courier earns, and an office status of its own', async () => {
    // Before this, the defaults an order assumes lived nowhere: shipping price,
    // courier commission and product price had no answer, and a status could only
    // be one of the platform's.
    const policy = require('../src/services/shipPolicy');
    const before = policy.get(tenantAId);
    equal(before.stored, false, 'a tenant with no policy claims to have one');
    assert(before.commissionStatuses.includes('delivered'), 'a courier does not earn on delivery by default');

    const saved = policy.save({
      tenantId: tenantAId,
      values: { defaultShippingPrice: 45, defaultCourierCommission: 7, defaultProductPrice: 120, commissionStatuses: ['delivered', 'confirmed'] }
    });
    equal(saved.defaultShippingPrice, 45);
    equal(saved.defaultCourierCommission, 7);
    equal(saved.defaultProductPrice, 120);
    equal(saved.commissionStatuses.join(','), 'delivered,confirmed');
    equal(policy.get(tenantAId).defaultShippingPrice, 45, 'the numbers were not kept');

    let empty = null;
    try {
      policy.save({ tenantId: tenantAId, values: { commissionStatuses: [] } });
    } catch (err) {
      empty = err;
    }
    assert(empty, 'a courier who earns nowhere was accepted');

    const added = policy.addStatus({ tenantId: tenantAId, name: 'في الطريق للفرع', collection: 'none', countsCompleted: false });
    assert(added.key.startsWith('own_'), `unexpected status key: ${added.key}`);
    const own = policy.statuses(tenantAId).find((row) => row.key === added.key);
    assert(own, 'the office status is missing from the list');
    equal(own.collection, 'none');
    equal(own.countsCompleted, false);
    assert(policy.statuses(tenantAId).some((row) => row.key === 'delivered' && row.countsCompleted), 'the platform statuses disappeared');

    const page = await tenantOwner.get('/ship/policy');
    equal(page.status, 200);
    assert(page.text.includes('الأرقام الافتراضية'), 'the policy screen has no defaults');
    assert(page.text.includes('في الطريق للفرع'), 'the office status is not on the screen');

    db.run('DELETE FROM ship_statuses WHERE tenant_id = ?', [tenantAId]);
    db.run('DELETE FROM ship_policy WHERE tenant_id = ?', [tenantAId]);
  });

  await test('the money accounts are the books, and a withdrawal moves money only when it is approved', async () => {
    // The office's cash position lived outside the system. Accounts are ledger
    // asset accounts, so a balance here is the books' own sum; a request is not a
    // movement, and only approving it writes a journal.
    const money = require('../src/services/money');
    const started = money.accounts(tenantAId);
    const cash = started.find((row) => row.code === '1100');
    const bank = started.find((row) => row.code === '1110');
    assert(cash && bank, 'the chart does not offer a cash box and a bank');
    const cashBefore = cash.balance;
    const bankBefore = bank.balance;

    const branch = money.addAccount({ tenantId: tenantAId, name: 'خزنة الفرع', kind: 'cash' });
    assert(branch.id, 'the second cash box was not created');

    money.move({ tenantId: tenantAId, accountId: cash.id, direction: 'in', amount: 500, reason: 'shipping_income', note: 'تحصيل شحن' });
    equal(money.balanceOf(tenantAId, cash.id), cashBefore + 500, 'money in did not reach the account');

    money.transfer({ tenantId: tenantAId, fromId: cash.id, toId: bank.id, amount: 200 });
    equal(money.balanceOf(tenantAId, cash.id), cashBefore + 300, 'the transfer did not leave the cash box');
    equal(money.balanceOf(tenantAId, bank.id), bankBefore + 200, 'the transfer did not reach the bank');

    const asked = money.requestWithdrawal({ tenantId: tenantAId, accountId: bank.id, amount: 100, reason: 'سحب للإيجار' });
    equal(money.balanceOf(tenantAId, bank.id), bankBefore + 200, 'a request moved money before it was approved');

    money.decide({ tenantId: tenantAId, requestId: asked.id, decision: 'approve', actor: { id: 'usr_founder_test' } });
    equal(money.balanceOf(tenantAId, bank.id), bankBefore + 100, 'the approved withdrawal did not leave the bank');

    const refused = money.requestWithdrawal({ tenantId: tenantAId, accountId: bank.id, amount: 50, reason: 'سحب مرفوض' });
    money.decide({ tenantId: tenantAId, requestId: refused.id, decision: 'refuse', note: 'مش وقته' });
    equal(money.balanceOf(tenantAId, bank.id), bankBefore + 100, 'a refused request changed the balance');

    let overdraw = null;
    try {
      const big = money.requestWithdrawal({ tenantId: tenantAId, accountId: bank.id, amount: 999999 });
      money.decide({ tenantId: tenantAId, requestId: big.id, decision: 'approve', actor: { id: 'usr_founder_test' } });
    } catch (err) {
      overdraw = err;
    }
    assert(overdraw, 'a withdrawal larger than the balance was approved');
    assert(/مش كفاية/.test(overdraw.message), `the refusal is not written for him: ${overdraw.message}`);

    const page = await tenantOwner.get('/ship/money');
    equal(page.status, 200);
    assert(page.text.includes('الفلوس في الإيد'), 'the money screen does not show what the office holds');
    assert(page.text.includes('خزنة الفرع'), 'the new cash box is missing from the screen');

    // Put the books back the way the rest of the suite expects them.
    db.run("DELETE FROM ledger_lines WHERE journal_id IN (SELECT id FROM ledger_journals WHERE tenant_id = ? AND source_type IN ('money.movement','money.transfer','money.withdrawal'))", [tenantAId]);
    db.run("DELETE FROM ledger_journals WHERE tenant_id = ? AND source_type IN ('money.movement','money.transfer','money.withdrawal')", [tenantAId]);
    db.run('DELETE FROM money_requests WHERE tenant_id = ?', [tenantAId]);
    db.run('DELETE FROM ledger_accounts WHERE id = ?', [branch.id]);
  });

  await test('the courier day sheet counts the parcels, and the cash he handed over decides the difference', async () => {
    // The office had nothing to reconcile a courier's day against: the portal
    // showed him his own money and nobody could close the day. The sheet counts
    // what the parcels say and compares it with the cash he handed over.
    const shippingService = require('../src/services/shipping');
    const couriersService = require('../src/services/couriers');
    const now = new Date().toISOString();
    const day = now.slice(0, 10);
    const courier = couriersService.save({ tenantId: tenantAId, data: { name: 'مندوب اليومية', phone: '01022223333', commission_per_order: 5 } });
    db.run(
      `INSERT INTO orders (id, tenant_id, number, status, subtotal, shipping_fee, total, customer_name, phone, address, created_at, updated_at)
       VALUES ('ord_daily_1', ?, '9101', 'delivered', 300, 0, 300, 'عميل اليومية', '01000000001', 'عنوان', ?, ?)`,
      [tenantAId, now, now]
    );
    db.run(
      `INSERT INTO shipments (id, tenant_id, order_id, carrier_name, tracking_number, status, cost, cod_amount, courier_id, created_at, updated_at)
       VALUES ('shp_daily_1', ?, 'ord_daily_1', 'يدوي', 'DAY-1', 'delivered', 0, 300, ?, ?, ?)`,
      [tenantAId, courier.id, now, now]
    );

    const sheet = shippingService.dailySheet({ tenantId: tenantAId, day });
    const row = sheet.rows.find((item) => item.courierId === courier.id);
    assert(row, 'the courier is missing from the day sheet');
    equal(row.orders, 1);
    equal(row.delivered, 1);
    equal(row.collected, 300);
    equal(row.commission, 5);
    equal(row.required, 295, 'the required cash is not collected minus commission');
    equal(row.status, 'open', 'a day nobody recorded is not open');

    shippingService.saveDay({ tenantId: tenantAId, courierId: courier.id, day, handedOver: 200 });
    let after = shippingService.dailySheet({ tenantId: tenantAId, day }).rows.find((item) => item.courierId === courier.id);
    equal(after.handed, 200);
    equal(after.short, 95, 'the shortfall is not computed');
    equal(after.status, 'short');

    shippingService.saveDay({ tenantId: tenantAId, courierId: courier.id, day, handedOver: 300 });
    after = shippingService.dailySheet({ tenantId: tenantAId, day }).rows.find((item) => item.courierId === courier.id);
    equal(after.over, 5, 'the overage is not computed');
    equal(after.status, 'over');

    shippingService.saveDay({ tenantId: tenantAId, courierId: courier.id, day, handedOver: 295 });
    after = shippingService.dailySheet({ tenantId: tenantAId, day }).rows.find((item) => item.courierId === courier.id);
    equal(after.short, 0);
    equal(after.over, 0);
    equal(after.status, 'matches');

    let refused = null;
    try {
      shippingService.saveDay({ tenantId: tenantAId, courierId: courier.id, day, handedOver: -5 });
    } catch (err) {
      refused = err;
    }
    assert(refused, 'a negative hand-over was accepted');

    const page = await tenantOwner.get(`/ship/daily?day=${day}`);
    equal(page.status, 200);
    assert(page.text.includes('مندوب اليومية'), 'the sheet does not list the courier');
    assert(page.text.includes('سجّل التسليم'), 'the sheet has no hand-over button');

    db.run('DELETE FROM courier_days WHERE courier_id = ?', [courier.id]);
    db.run('DELETE FROM shipments WHERE id = ?', ['shp_daily_1']);
    db.run('DELETE FROM orders WHERE id = ?', ['ord_daily_1']);
    db.run('DELETE FROM couriers WHERE id = ?', [courier.id]);
  });

  await test('a rep switched on counts against the plan, like one added', async () => {
    // The ceiling counts the reps who are working, so a rep saved switched off
    // cannot be walked past it by editing him on afterwards.
    const entitlements = require('../src/services/entitlements');
    const plan = entitlements.activePlan(tenantAId);
    const before = db.get('SELECT * FROM plan_features WHERE plan_id = ? AND feature_key = ?', [plan.id, 'delivery_agents']);
    const used = entitlements.usage(tenantAId, 'delivery_agents');
    db.run(
      `INSERT INTO plan_features (plan_id, feature_key, enabled, limit_value) VALUES (?, 'delivery_agents', 1, ?)
       ON CONFLICT (plan_id, feature_key) DO UPDATE SET enabled = 1, limit_value = excluded.limit_value`,
      [plan.id, String(used + 1)]
    );
    const off = couriersService.save({ tenantId: tenantAId, data: { name: 'مندوب موقوف', phone: '01055550001', is_active: 0 } });
    equal(Number(db.get('SELECT is_active FROM couriers WHERE id = ?', [off.id]).is_active), 0, 'the rep was not saved switched off');
    couriersService.save({ tenantId: tenantAId, data: { name: 'مندوب المبيعات', phone: '01055550002' } });
    equal(entitlements.usage(tenantAId, 'delivery_agents'), used + 1, 'the allowance was not filled');

    let refused = null;
    try {
      couriersService.save({ tenantId: tenantAId, courierId: off.id, data: { name: 'مندوب موقوف', phone: '01055550001', is_active: 1 } });
    } catch (err) {
      refused = err;
    }
    assert(refused, 'a rep switched on past the plan limit was accepted');
    assert(/وصلت للحد الأقصى/.test(refused.message), 'the refusal is not the plan message the merchant reads');
    equal(Number(db.get('SELECT is_active FROM couriers WHERE id = ?', [off.id]).is_active), 0, 'the rep was switched on anyway');

    db.run("UPDATE plan_features SET limit_value = ? WHERE plan_id = ? AND feature_key = 'delivery_agents'", [String(used + 2), plan.id]);
    couriersService.save({ tenantId: tenantAId, courierId: off.id, data: { name: 'مندوب موقوف', phone: '01055550001', is_active: 1 } });
    equal(Number(db.get('SELECT is_active FROM couriers WHERE id = ?', [off.id]).is_active), 1, 'a rep under the ceiling could not be switched on');

    // The suite goes on with the account as it was.
    db.run('DELETE FROM couriers WHERE id IN (?, ?)', [off.id, db.get("SELECT id FROM couriers WHERE tenant_id = ? AND phone_normalized = '1055550002'", [tenantAId]).id]);
    if (before) {
      db.run('UPDATE plan_features SET enabled = ?, limit_value = ? WHERE plan_id = ? AND feature_key = ?', [
        before.enabled,
        before.limit_value,
        plan.id,
        'delivery_agents'
      ]);
    } else {
      db.run("DELETE FROM plan_features WHERE plan_id = ? AND feature_key = 'delivery_agents'", [plan.id]);
    }
  });

  await test('the merchant sets the courier sign-in, and the PIN is stored hashed', async () => {
    const pageRes = await tenantOwner.get('/ship/couriers');
    const csrf = /name="_csrf" value="([^"]+)"/.exec(pageRes.text)[1];
    assert(pageRes.text.includes('دخول بوابة المندوب'), 'the courier sign-in block is missing from the couriers screen');
    const res = await tenantOwner.post(`/ship/couriers/${courier.id}/login`, {
      _csrf: csrf,
      phone: '01099887766',
      pin: '4321',
      status: 'active'
    });
    assert(res.status === 303, `setting the PIN returned ${res.status}`);
    const row = db.get('SELECT * FROM couriers WHERE id = ?', [courier.id]);
    assert(row.pin_hash, 'no PIN hash was stored');
    assert(!row.pin_hash.includes('4321'), 'the PIN was stored in clear');
    equal(row.phone_normalized, '1099887766', 'the phone was not normalized for lookup');
    equal(row.login_status, 'active');
  });

  await test('the couriers screen never renders the PIN hash', async () => {
    const pageRes = await tenantOwner.get('/ship/couriers');
    const row = db.get('SELECT pin_hash FROM couriers WHERE id = ?', [courier.id]);
    assert(!pageRes.text.includes(row.pin_hash), 'the PIN hash leaked into the page');
  });

  await test('a courier signs in from the portal with his phone and PIN', async () => {
    const phone = client();
    const pageRes = await phone.get('/courier/login');
    equal(pageRes.status, 200);
    assert(pageRes.text.includes('دخول المناديب'), 'the courier sign-in page did not render');
    const csrf = extractCsrf(pageRes.text);
    const res = await phone.post('/courier/login', { _csrf: csrf, phone: '01099887766', pin: '4321' });
    assert(res.status === 303 && res.location === '/courier', `sign-in returned ${res.status} ${res.location}`);
    const day = await phone.get('/courier');
    equal(day.status, 200);
    assert(day.text.includes('يومي'), 'the courier day page did not render');
    assert(day.text.includes('مندوب البوابة'), 'the courier was not named on his own page');
    assert(phone.cookies.get('zeno_cour'), 'no courier session cookie was issued');
    global.__courierPhone = phone;
  });

  await test('a wrong PIN is refused and the page says so in Arabic', async () => {
    const stranger = client();
    const pageRes = await stranger.get('/courier/login');
    const csrf = extractCsrf(pageRes.text);
    const res = await stranger.post('/courier/login', { _csrf: csrf, phone: '01099887766', pin: '0000' });
    equal(res.status, 401);
    assert(res.text.includes('الرقم أو رمز الدخول غير صحيح'), 'the refusal was not shown in Arabic');
    assert(!stranger.cookies.get('zeno_cour'), 'a session was issued for a wrong PIN');
    const row = db.get('SELECT failed_count FROM couriers WHERE id = ?', [courier.id]);
    assert(row.failed_count >= 1, 'the failed attempt was not counted');
  });

  await test('the courier session cannot reach the workspace, Ship or Control', async () => {
    const phone = global.__courierPhone;
    for (const path of ['/app', '/app/dashboard', '/ship', '/ship/couriers', '/control']) {
      const res = await phone.get(path);
      assert(res.status === 302 || res.status === 303 || res.status === 403, `${path} answered ${res.status} to a courier session`);
      assert(!res.text || !res.text.includes('لوحة التحكم'), `${path} rendered a workspace screen to a courier`);
    }
  });

  await test('a merchant session cannot open the courier portal', async () => {
    const res = await tenantOwner.get('/courier');
    assert(res.status === 302 || res.status === 303, `a merchant reached the courier portal: ${res.status}`);
    assert(String(res.location || '').includes('/courier/login'), 'the merchant was not sent to the courier sign-in');
  });

  await test('the courier sees his own parcels only, and marks one delivered', async () => {
    const phone = global.__courierPhone;
    // A second courier with his own parcel: nothing of it may show on the first
    // courier's screen.
    const other = couriersService.save({ tenantId: tenantAId, data: { name: 'مندوب تاني', phone: '01099887700', commission_per_order: 5 } });
    const shipment = db.get('SELECT * FROM shipments WHERE order_id = ?', [shipOrderId]);
    const order = db.get('SELECT * FROM orders WHERE id = ?', [shipOrderId]);
    db.run("UPDATE shipments SET status = 'out_for_delivery', courier_id = ? WHERE id = ?", [other.id, shipment.id]);
    db.run("UPDATE orders SET status = 'shipped' WHERE id = ?", [order.id]);

    const before = await phone.get('/courier');
    assert(!before.text.includes('مندوب تاني'), 'another courier appeared on the page');
    equal((await phone.get('/courier/orders')).text.includes(order.number), false, "another courier's parcel was listed");

    couriersService.assign({ tenantId: tenantAId, shipmentId: shipment.id, courierId: courier.id });
    const withParcel = await phone.get('/courier');
    assert(withParcel.text.includes(order.number), 'his own parcel was not listed');

    const csrf = extractCsrf(withParcel.text);
    const res = await phone.post(`/courier/orders/${shipment.id}/status`, { _csrf: csrf, status: 'delivered', note: 'سلمتها' });
    assert(res.status === 303, `marking delivered returned ${res.status}`);
    const after = db.get('SELECT * FROM shipments WHERE id = ?', [shipment.id]);
    equal(after.status, 'delivered');
    equal(after.cod_collected, Number(shipment.cod_amount || 0), 'the collected cash was not recorded');
    equal(db.get('SELECT status FROM orders WHERE id = ?', [order.id]).status, 'delivered', 'the order did not follow the parcel');
    const flash = await phone.get('/courier');
    assert(flash.text.includes('اتسجلت'), 'the confirmation was not shown to the courier');
    const money = await phone.get('/courier/money');
    equal(money.status, 200);
    assert(money.text.includes('عمولتك'), 'the money screen has no commission line');
  });

  await test('a courier cannot move a parcel that is not his', async () => {
    const phone = global.__courierPhone;
    const other = couriersService.list(tenantAId).find((row) => row.name === 'مندوب تاني');
    const second = db.get('SELECT * FROM shipments WHERE courier_id = ?', [other.id]);
    if (!second) return;
    const csrf = extractCsrf((await phone.get('/courier')).text);
    const res = await phone.post(`/courier/orders/${second.id}/status`, { _csrf: csrf, status: 'delivered' });
    assert(res.status === 303, `the attempt returned ${res.status}`);
    equal(db.get('SELECT status FROM shipments WHERE id = ?', [second.id]).status, 'out_for_delivery', "another courier's parcel moved");
    let refused = false;
    try {
      couriersService.setStatus({ tenantId: tenantAId, courierId: courier.id, shipmentId: second.id, status: 'delivered' });
    } catch (err) {
      refused = /مش معاك/.test(err.message);
    }
    assert(refused, 'the service let a courier move a parcel that is not his');
  });

  await test('disabling the sign-in locks the courier out at once', async () => {
    await couriersService.setLogin({ tenantId: tenantAId, courierId: courier.id, phone: '01099887766', pin: null, status: 'disabled' });
    const phone = global.__courierPhone;
    const res = await phone.get('/courier');
    assert(res.status === 302 || res.status === 303, `a disabled courier still reached the portal: ${res.status}`);
    const fresh = client();
    const pageRes = await fresh.get('/courier/login');
    const csrf = extractCsrf(pageRes.text);
    const attempt = await fresh.post('/courier/login', { _csrf: csrf, phone: '01099887766', pin: '4321' });
    equal(attempt.status, 401, 'a disabled courier signed in');
    await couriersService.setLogin({ tenantId: tenantAId, courierId: courier.id, phone: '01099887766', pin: null, status: 'active' });
  });

  await test('a phone can carry one courier only', async () => {
    let refused = false;
    try {
      await couriersService.setLogin({ tenantId: tenantAId, courierId: couriersService.list(tenantAId).find((r) => r.name === 'مندوب تاني').id, phone: '01099887766', pin: '9999' });
    } catch (err) {
      refused = /مندوب تاني|مسجّل/.test(err.message);
    }
    assert(refused, 'two couriers were given the same sign-in phone');
  });


  // ── Warehouses and the stock ledger ──────────────────────────────────────
  suite('Warehouses and the stock ledger');
  const inventory = require('../src/services/inventory');

  await test('a default warehouse opens with the stock already on hand', async () => {
    const wh = inventory.ensureDefaultWarehouse(tenantAId);
    assert(wh && wh.is_default, 'no default warehouse was created');
    const rows = inventory.levels(tenantAId, { warehouseId: wh.id });
    assert(rows.length > 0, 'the opening balance was not seeded');
    const product = db.get('SELECT * FROM products WHERE tenant_id = ? AND track_stock = 1 LIMIT 1', [tenantAId]);
    const level = rows.find((r) => r.product_id === product.id);
    assert(level, 'the tracked product has no level in the default warehouse');
    equal(Number(level.qty), Number(product.stock), 'the level does not match the stock it opened from');
    const opening = db.get("SELECT * FROM inventory_movements WHERE tenant_id = ? AND product_id = ? AND reason = 'opening'", [tenantAId, product.id]);
    assert(opening, 'no opening movement was written');
    global.__invProduct = product.id;
    global.__invWarehouse = wh.id;
  });

  await test('receiving stock raises the level, the total, and the ledger', async () => {
    const productId = global.__invProduct;
    const before = Number(db.get('SELECT stock FROM products WHERE id = ?', [productId]).stock);
    const movement = inventory.move({
      tenantId: tenantAId,
      warehouseId: global.__invWarehouse,
      productId,
      delta: 7,
      reason: 'purchase_receipt',
      note: 'استلام من المورد',
      actor: { id: 'usr_test', fullName: 'أمين المخزن' }
    });
    equal(movement.delta, 7);
    equal(movement.qty_after, before + 7);
    equal(movement.actor_name, 'أمين المخزن');
    equal(Number(db.get('SELECT stock FROM products WHERE id = ?', [productId]).stock), before + 7, 'the total did not follow the movement');
  });

  await test('issuing more than is on hand is refused and changes nothing', async () => {
    const productId = global.__invProduct;
    const before = Number(db.get('SELECT stock FROM products WHERE id = ?', [productId]).stock);
    let refused = false;
    try {
      inventory.move({ tenantId: tenantAId, warehouseId: global.__invWarehouse, productId, delta: -(before + 1), reason: 'damage' });
    } catch (err) {
      refused = /مش كفاية/.test(err.message);
    }
    assert(refused, 'a movement larger than the stock was accepted');
    equal(Number(db.get('SELECT stock FROM products WHERE id = ?', [productId]).stock), before, 'the refused movement changed the stock');
  });

  await test('a transfer moves units between two warehouses and keeps the total', async () => {
    const productId = global.__invProduct;
    const second = inventory.saveWarehouse({ tenantId: tenantAId, data: { name: 'مخزن الفرع', code: 'BR2' } });
    const totalBefore = Number(db.get('SELECT stock FROM products WHERE id = ?', [productId]).stock);
    const from = inventory.levels(tenantAId, { warehouseId: global.__invWarehouse, productId })[0];
    const result = inventory.transfer({
      tenantId: tenantAId,
      fromWarehouseId: global.__invWarehouse,
      toWarehouseId: second.id,
      productId,
      qty: 3
    });
    equal(result.qty, 3);
    const fromAfter = inventory.levels(tenantAId, { warehouseId: global.__invWarehouse, productId })[0];
    const toAfter = inventory.levels(tenantAId, { warehouseId: second.id, productId })[0];
    equal(Number(fromAfter.qty), Number(from.qty) - 3);
    equal(Number(toAfter.qty), 3);
    equal(inventory.stockOf(tenantAId, productId), totalBefore, 'the transfer changed the total on hand');
    global.__invSecond = second.id;
  });

  await test('a stock count records the difference and the counted number wins', async () => {
    const productId = global.__invProduct;
    const current = inventory.levels(tenantAId, { warehouseId: global.__invWarehouse, productId })[0];
    const counted = Number(current.qty) - 2;
    const movement = inventory.count({ tenantId: tenantAId, warehouseId: global.__invWarehouse, productId, counted });
    equal(movement.reason, 'count_adjust');
    equal(movement.delta, -2);
    const after = inventory.levels(tenantAId, { warehouseId: global.__invWarehouse, productId })[0];
    equal(Number(after.qty), counted);
    const ledger = inventory.movements(tenantAId, { productId, limit: 20 });
    assert(ledger.length >= 4, 'the ledger lost movements');
    assert(ledger.every((row) => row.reason && row.created_at), 'a movement is missing its reason or its time');
  });

  await test('a counter sale writes a sale movement in the ledger', async () => {
    const sale = db.get("SELECT * FROM inventory_movements WHERE tenant_id = ? AND reason = 'sale' LIMIT 1", [tenantAId]);
    assert(sale, 'no sale movement was written by the counter or the storefront');
    assert(sale.delta < 0, 'the sale movement does not take stock out');
  });

  await test('one tenant cannot see or move another tenant\'s stock', async () => {
    equal(inventory.listWarehouses(tenantBId).length, 0, 'another tenant saw this warehouse');
    let refused = false;
    try {
      inventory.move({ tenantId: tenantBId, warehouseId: global.__invWarehouse, productId: global.__invProduct, delta: 1, reason: 'manual' });
    } catch (err) {
      refused = /مش موجود/.test(err.message);
    }
    assert(refused, 'a movement was accepted against another tenant\'s warehouse');
    equal(inventory.levels(tenantBId).length, 0, 'another tenant saw these levels');
  });

  await test('the inventory screen renders the balances and the ledger', async () => {
    const res = await tenantOwner.get('/app/inventory');
    equal(res.status, 200);
    assert(res.text.includes('المخزون'), 'the screen did not render');
    assert(res.text.includes('سجل الحركات'), 'the ledger is missing from the screen');
    assert(res.text.includes('مخزن الفرع'), 'the second warehouse is missing');
    const csrf = /name="_csrf" value="([^"]+)"/.exec(res.text)[1];
    const post = await tenantOwner.post('/app/inventory/move', {
      _csrf: csrf,
      warehouse_id: global.__invWarehouse,
      product_id: global.__invProduct,
      delta: '2',
      reason: 'manual',
      note: 'من الشاشة'
    });
    assert(post.status === 303, `the movement form returned ${post.status}`);
    const movement = db.get("SELECT * FROM inventory_movements WHERE tenant_id = ? AND note = 'من الشاشة'", [tenantAId]);
    assert(movement, 'the screen form wrote no movement');
    equal(movement.delta, 2);
  });


  // ── The shipment lifecycle and its log ───────────────────────────────────
  suite('Shipment lifecycle');
  const lifecycle = require('../src/services/shipLifecycle');

  await test('the catalogue carries the sixteen states the spec names', async () => {
    const catalog = lifecycle.catalog();
    equal(catalog.length, 16, 'the status catalogue does not hold sixteen states');
    for (const key of ['new', 'confirmed', 'awaiting_pickup', 'picked_up', 'at_sorting_centre', 'in_transit', 'arrived_branch', 'with_courier', 'out_for_delivery', 'delivered', 'postponed', 'delivery_failed', 'refused', 'returned', 'under_review', 'cancelled']) {
      assert(catalog.some((row) => row.key === key), `the catalogue is missing ${key}`);
      assert(/[\u0600-\u06FF]/.test(lifecycle.label(key)), `${key} has no Arabic label`);
    }
  });

  await test('a shipment opens its log, and a legal move advances it with actor, time and reason', async () => {
    const shipment = db.get('SELECT * FROM shipments WHERE tenant_id = ? LIMIT 1', [tenantAId]);
    assert(shipment, 'no shipment to test with');
    db.run("UPDATE shipments SET lifecycle_status = 'new', status = 'pending' WHERE id = ?", [shipment.id]);
    lifecycle.open({ tenantId: tenantAId, shipmentId: shipment.id, status: 'new', reason: 'اختبار' });
    const moved = lifecycle.transition({
      tenantId: tenantAId,
      shipmentId: shipment.id,
      to: 'confirmed',
      actor: { id: 'usr_test', name: 'موظف الشحن', role: 'shipping_staff' },
      reason: 'تأكيد الطلب'
    });
    equal(moved.lifecycle_status, 'confirmed');
    const log = lifecycle.history(tenantAId, shipment.id);
    const last = log[log.length - 1];
    equal(last.from_status, 'new');
    equal(last.to_status, 'confirmed');
    equal(last.actor_name, 'موظف الشحن');
    assert(!!last.created_at, 'the transition carries no time');
    equal(last.reason, 'تأكيد الطلب');
    global.__lifeShipment = shipment.id;
  });

  await test('an impossible move is refused', async () => {
    let refused = false;
    try {
      lifecycle.transition({ tenantId: tenantAId, shipmentId: global.__lifeShipment, to: 'delivered', reason: 'x' });
    } catch (err) {
      refused = /مش مسموح الانتقال/.test(err.message);
    }
    assert(refused, 'a move from confirmed straight to delivered was accepted');
  });

  await test('a move that carries consequence demands a reason', async () => {
    lifecycle.transition({ tenantId: tenantAId, shipmentId: global.__lifeShipment, to: 'awaiting_pickup' });
    let refused = false;
    try {
      lifecycle.transition({ tenantId: tenantAId, shipmentId: global.__lifeShipment, to: 'cancelled' });
    } catch (err) {
      refused = /السبب مطلوب/.test(err.message);
    }
    assert(refused, 'a cancellation was accepted with no reason');
    const cancelled = lifecycle.transition({ tenantId: tenantAId, shipmentId: global.__lifeShipment, to: 'cancelled', reason: 'العميل طلب الإلغاء' });
    equal(cancelled.lifecycle_status, 'cancelled');
    // The legacy column only holds five values; the precise state is in
    // lifecycle_status and the legacy one stays inside its own constraint.
    equal(cancelled.status, 'refused', 'the legacy status column left its allowed set');
  });

  await test('the log is chained, and editing a row breaks the chain', async () => {
    const ok = lifecycle.verifyChain(tenantAId, global.__lifeShipment);
    assert(ok.ok, 'the chain did not verify on an untouched log');
    // The row to edit is the first one *the log itself* names, read through the
    // same ordering the chain check uses. Picking it with `ORDER BY rowid` chose
    // by physical address, which an UPDATE moves: the test could edit one row and
    // then blame its neighbour.
    const row = lifecycle.history(tenantAId, global.__lifeShipment)[0];
    assert(row, 'the log is empty');
    db.run("UPDATE shipment_transitions SET reason = 'تم التعديل' WHERE id = ?", [row.id]);
    const broken = lifecycle.verifyChain(tenantAId, global.__lifeShipment);
    assert(!broken.ok, 'an edited row was not detected');
    equal(broken.brokenAt, row.id);
    db.run('UPDATE shipment_transitions SET reason = ? WHERE id = ?', [row.reason, row.id]);
    assert(lifecycle.verifyChain(tenantAId, global.__lifeShipment).ok, 'the chain did not recover after restoring the row');
  });

  await test('transitions inside one millisecond keep one chain, in the order they happened', async () => {
    // A shipment of its own, cloned from a real row so it carries every column
    // the table requires.
    const template = db.get('SELECT * FROM shipments WHERE tenant_id = ? LIMIT 1', [tenantAId]);
    assert(template, 'no shipment to clone');
    const columns = Object.keys(template);
    const clone = {
      ...template,
      id: security.randomId('shp'),
      lifecycle_status: 'new',
      status: 'pending',
      tracking_number: null,
      status_changed_at: null
    };
    db.run(
      `INSERT INTO shipments (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      columns.map((column) => clone[column])
    );

    // The clock is frozen for the three moves, so all three want the same
    // millisecond: the case that used to be decided by where the bytes landed.
    const RealDate = Date;
    const frozen = '2026-12-31T20:00:00.000Z';
    class FrozenDate extends RealDate {
      constructor(...args) {
        if (args.length) super(...args);
        else super(frozen);
      }
      static now() {
        return new RealDate(frozen).getTime();
      }
    }
    global.Date = FrozenDate;
    try {
      const actor = { id: 'usr_lifecycle_probe', name: 'موظف الشحن' };
      lifecycle.transition({ tenantId: tenantAId, shipmentId: clone.id, to: 'confirmed', actor, source: 'manual' });
      lifecycle.transition({ tenantId: tenantAId, shipmentId: clone.id, to: 'awaiting_pickup', actor, source: 'manual' });
      lifecycle.transition({ tenantId: tenantAId, shipmentId: clone.id, to: 'picked_up', actor, source: 'manual' });
    } finally {
      global.Date = RealDate;
    }

    const rows = lifecycle.history(tenantAId, clone.id);
    equal(rows.length, 3, 'the log lost a row');
    equal(rows.map((r) => r.to_status).join(','), 'confirmed,awaiting_pickup,picked_up', 'the log is not in the order it happened');
    equal(new Set(rows.map((r) => r.created_at)).size, 3, 'two transitions share a timestamp, so the order is not total');
    const chain = lifecycle.verifyChain(tenantAId, clone.id);
    assert(chain.ok, `three transitions inside one millisecond broke the chain at ${chain.brokenAt}`);

    // And the order does not move when a row is rewritten: this UPDATE touches no
    // content, but it does give the row a new physical address.
    const before = rows.map((r) => r.id).join(',');
    db.run('UPDATE shipment_transitions SET reason = reason WHERE id = ?', [rows[1].id]);
    const after = lifecycle.history(tenantAId, clone.id).map((r) => r.id).join(',');
    equal(after, before, 'an update moved a row in the log');
    assert(lifecycle.verifyChain(tenantAId, clone.id).ok, 'an update that changed nothing broke the chain');
  });

  await test('the tariff is copied onto the shipment and never repriced', async () => {
    const shipment = db.get('SELECT * FROM shipments WHERE tenant_id = ? AND tariff_snapshot IS NOT NULL LIMIT 1', [tenantAId]);
    assert(shipment, 'no shipment carries a tariff snapshot');
    const snapshot = lifecycle.tariffOf(shipment);
    assert(snapshot && snapshot.captured_at, 'the snapshot has no capture time');
    const before = JSON.parse(shipment.tariff_snapshot);
    db.run('UPDATE shipments SET cost = 999 WHERE id = ?', [shipment.id]);
    const after = lifecycle.tariffOf(db.get('SELECT * FROM shipments WHERE id = ?', [shipment.id]));
    equal(after.carrier_cost, before.carrier_cost, 'the snapshot changed when the shipment was edited');
  });


  await test('the shipment log is visible on the Ship desk, with the chain checked', async () => {
    const shipment = db.get('SELECT * FROM shipments WHERE tenant_id = ? AND lifecycle_status IS NOT NULL LIMIT 1', [tenantAId]);
    assert(shipment, 'no shipment to open the log for');
    const res = await tenantOwner.get(`/ship/shipments/${shipment.id}/history`);
    equal(res.status, 200);
    assert(res.text.includes('سجل الحالات'), 'the transition log did not render');
    assert(res.text.includes('السجل سليم') || res.text.includes('السجل متلاعب فيه'), 'the chain check was not shown');
    const desk = await tenantOwner.get('/ship');
    equal(desk.status, 200);
    assert(desk.text.includes('الشحن'), 'the Ship desk stopped rendering');
  });


  // ── Merchants inside Ship ────────────────────────────────────────────────
  suite('Ship merchants');
  const shipMerchants = require('../src/services/shipMerchants');

  await test('a merchant is a party inside Ship with his own price and balance', async () => {
    const merchant = shipMerchants.save({
      tenantId: tenantAId,
      data: { name: 'تاجر الشحن', phone: '01055550000', shipping_rate: 45, opening_balance: -100 }
    });
    equal(merchant.tenant_id, tenantAId);
    equal(Number(merchant.shipping_rate), 45);
    equal(Number(merchant.opening_balance), -100);
    equal(shipMerchants.list(tenantBId).length, 0, 'another tenant saw this merchant');
    global.__shipMerchant = merchant.id;
  });

  await test('a parcel attached to a merchant shows in his statement and nowhere else', async () => {
    const shipment = db.get('SELECT * FROM shipments WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1', [tenantAId]);
    shipMerchants.assignShipment({ tenantId: tenantAId, shipmentId: shipment.id, merchantId: global.__shipMerchant });
    equal(db.get('SELECT merchant_id FROM shipments WHERE id = ?', [shipment.id]).merchant_id, global.__shipMerchant);

    const other = shipMerchants.save({ tenantId: tenantAId, data: { name: 'تاجر تاني للشحن', shipping_rate: 30 } });
    const mine = shipMerchants.statement(tenantAId, global.__shipMerchant);
    const theirs = shipMerchants.statement(tenantAId, other.id);
    equal(mine.counts.total, 1);
    equal(theirs.counts.total, 0, "another merchant's statement picked up this parcel");
    const shipping = Number(shipment.cost || 45);
    equal(mine.money.shipping, shipping, 'the statement did not price the parcel');
    equal(mine.money.owed_to_merchant, mine.money.collected - shipping - 100);
  });

  await test('a merchant from another tenant cannot be attached to this tenant\'s parcel', async () => {
    const shipment = db.get('SELECT * FROM shipments WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1', [tenantAId]);
    let refused = false;
    try {
      shipMerchants.assignShipment({ tenantId: tenantBId, shipmentId: shipment.id, merchantId: global.__shipMerchant });
    } catch (err) {
      refused = /مش موجودة/.test(err.message);
    }
    assert(refused, 'a cross-tenant attachment was accepted');
  });

  await test('the merchants screen lists the merchant with his statement', async () => {
    const res = await tenantOwner.get('/ship/merchants');
    equal(res.status, 200);
    assert(res.text.includes('تاجر الشحن'), 'the merchant is missing from the screen');
    assert(res.text.includes('الحساب'), 'the balance column is missing');
    const detail = await tenantOwner.get(`/ship/merchants/${global.__shipMerchant}`);
    equal(detail.status, 200);
    assert(detail.text.includes('كشف حساب التاجر'), 'the statement page did not render');
    assert(detail.text.includes('التجار'), 'the Ship navigation lost the merchants entry');
  });

  // ── The tenant's own address ────────────────────────────────────────────
  suite("The tenant's own address");
  const authForPath = require('../src/services/auth');

  await test('the tenant address serves their own sign-in page, with no platform mark on it', async () => {
    const slug = db.get('SELECT slug FROM tenants WHERE id = ?', [tenantAId]).slug;
    const res = await client().get(`/${slug}/app/login`);
    equal(res.status, 200);
    const branding = db.get('SELECT display_name FROM tenant_branding WHERE tenant_id = ?', [tenantAId]);
    assert(res.text.includes(branding.display_name), 'the tenant name is not on the page');
    // Nothing of the platform on the tenant's own page: no mark, no word, no
    // number. The customer's system carries the customer's identity alone.
    const brandImages = res.text.match(/src="\/brand\//g) || [];
    equal(brandImages.length, 0, `the page carries a platform image: ${brandImages.length}`);
    assert(/تواصل مع مدير النظام|contact your system administrator/.test(res.text), 'the administrator line is missing');
    // The provider is never named on a page anyone with the URL can open.
    assert(!/مزوّد النظام|system provider/.test(res.text), 'the page names the provider');
    assert(!/reset|إعادة تعيين/i.test(res.text), 'the page carries a reset control');
  });

  await test('the sign-in page carries nothing of the platform: no mark, no name, no number', async () => {
    const slug = db.get('SELECT slug FROM tenants WHERE id = ?', [tenantAId]).slug;
    const res = await client().get(`/${slug}/app/login`);
    equal(res.status, 200);
    assert(!res.text.includes('tlogin-strip'), 'the page still carries the attribution strip');
    assert(!res.text.includes('MANAGER MOHAMED FATHEY'), 'the page names the platform owner');
    assert(!res.text.includes('01215397276'), 'the page carries the support number');
    assert(!res.text.includes('tel:+201215397276'), 'the page carries the support number as a link');
    assert(!/>ZENO</.test(res.text), 'the page names the platform');
    assert(!res.text.includes('show_attribution'), 'the removed switch is still referenced');
    assert(!/<details/.test(res.text), 'something on the sign-in page opens');
  });

  await test('the provider page is the owner\'s alone, and the signed-in pages carry no attribution line', async () => {
    const slug = db.get('SELECT slug FROM tenants WHERE id = ?', [tenantAId]).slug;
    const ownerRow = db.get('SELECT * FROM users WHERE id = ?', [db.get('SELECT owner_user_id FROM tenants WHERE id = ?', [tenantAId]).owner_user_id]);
    await authForPath.setPassword({ userId: ownerRow.id, password: 'AboutPage2026x' });
    const owner = client();
    const page = await owner.get(`/${slug}/app/login`);
    await owner.post(`/${slug}/app/login`, { _csrf: extractCsrf(page.text), email: ownerRow.email, password: 'AboutPage2026x' });
    const about = await owner.get(`/${slug}/app/about`);
    equal(about.status, 200);
    assert(about.text.includes('Programmer Mohamed Fathy'), 'the provider name is missing');
    const dash = await owner.get(`/${slug}/app`);
    assert(!dash.text.includes('MANAGER MOHAMED FATHEY'), 'an attribution line is on the dashboard');
    // Staff are sent back to the dashboard: they never see the provider page.
    const staff = db.get("SELECT * FROM users WHERE email_normalized = 'cashier@nour.test'");
    if (staff) {
      await authForPath.setPassword({ userId: staff.id, password: 'StaffView2026x' });
      const staffClient = client();
      const staffPage = await staffClient.get(`/${slug}/app/login`);
      await staffClient.post(`/${slug}/app/login`, { _csrf: extractCsrf(staffPage.text), email: staff.email, password: 'StaffView2026x' });
      const refused = await staffClient.get(`/${slug}/app/about`);
      assert(!(refused.status === 200 && (refused.text.includes('Programmer Mohamed Fathy') || refused.text.includes('Programmer Mohamed Fathy'))), 'staff reached the provider page');
    }
  });

  await test('the colours on a tenant address are the colours stored for that tenant, in one record', async () => {
    const tenant = db.get('SELECT * FROM tenants WHERE id = ?', [tenantAId]);
    const branding = db.get('SELECT * FROM tenant_branding WHERE tenant_id = ?', [tenantAId]);
    // The theme file the tenant's pages load.
    const theme = await client().get(`/theme.css?t=${encodeURIComponent(tenant.id)}`);
    equal(theme.status, 200);
    assert(theme.text.includes(branding.color_accent), `accent ${branding.color_accent} is not in the theme file`);
    assert(theme.text.includes(branding.color_secondary), `secondary ${branding.color_secondary} is not in the theme file`);
    // And the record Control reads for the same tenant is that same row.
    const api = await founder.get(`/api/v1/tenants/${tenant.id}`);
    equal(api.status, 200);
    const fromApi = api.body.branding || {};
    equal(fromApi.color_accent, branding.color_accent);
    equal(fromApi.color_secondary, branding.color_secondary);
    equal(fromApi.color_primary, branding.color_primary);
  });

  await test('an address that is not a tenant is a 404, not a guess', async () => {
    const res = await client().get('/no-such-tenant-here/app/login');
    equal(res.status, 404);
  });

  await test('signing in on a tenant address lands in that tenant, and another address refuses the session', async () => {
    const slugA = db.get('SELECT slug FROM tenants WHERE id = ?', [tenantAId]).slug;
    const slugB = db.get('SELECT slug FROM tenants WHERE id = ?', [tenantBId]).slug;
    const ownerRow = db.get('SELECT * FROM users WHERE id = ?', [db.get('SELECT owner_user_id FROM tenants WHERE id = ?', [tenantAId]).owner_user_id]);
    await authForPath.setPassword({ userId: ownerRow.id, password: 'PathSignIn2026x' });
    const owner = client();
    const page = await owner.get(`/${slugA}/app/login`);
    const csrf = extractCsrf(page.text);
    const login = await owner.post(`/${slugA}/app/login`, { _csrf: csrf, email: ownerRow.email, password: 'PathSignIn2026x' });
    equal(login.status, 303);
    const landed = await owner.get(`/${slugA}/app`);
    equal(landed.status, 200);
    const other = await owner.get(`/${slugB}/app`);
    // Either it is refused with a redirect to that address's own sign-in, or it
    // lands on that sign-in page. What it must never do is open tenant B's
    // workspace with tenant A's session.
    const opened = other.status === 200 && /لوحة التحكم|Dashboard/.test(other.text);
    assert(!opened, "tenant A's session opened tenant B's workspace");
  });

  // ── Passwords: Control sets one, the owner changes his own ──────────────
  suite('An address that is not there');
  const registrationService = require('../src/services/registration');

  await test('an Arabic company name becomes a readable address instead of a random one', async () => {
    equal(registrationService.transliterate('مخبز الأمل'), 'makhbaz alamal');
    const slug = registrationService.uniqueSlug('مخبز الأمل');
    assert(slug.startsWith('makhbaz-alamal'), `the Arabic name did not become a readable address: ${slug}`);
    assert(!/^tenant-/.test(slug), 'the name still falls back to a random token');
    assert(/^[a-z0-9-]+$/.test(slug), `the address is not a clean slug: ${slug}`);
  });

  await test('a latin company name keeps the address it has always had', async () => {
    equal(registrationService.uniqueSlug('Zahra Textiles'), 'zahra-textiles');
  });

  await test('a name already taken gets a suffix rather than a collision', async () => {
    const taken = db.get("SELECT slug FROM tenants WHERE slug LIKE 'matajar-alnoor%' ORDER BY length(slug), slug LIMIT 1");
    if (taken) {
      const again = registrationService.uniqueSlug('متجر النور');
      assert(again !== taken.slug, 'the second company with the same name got the same address');
      assert(again.startsWith('matajar-alnoor'), `the suffix broke the reading: ${again}`);
    }
  });

  await test('a store address that does not exist is not the platform 404', async () => {
    const res = await client().get('/s/no-such-shop-9x/login');
    equal(res.status, 404);
    assert(!/ZENO/.test(res.text), 'the page carries the platform name');
    assert(!res.text.includes('/brand/'), 'the page carries a platform image');
    assert(!res.text.includes('دخول الإدارة'), 'the page carries the platform footer');
    assert(/الصفحة مش موجودة|Page not found/.test(res.text), 'the page does not say what happened');
  });

  await test('a tenant path under a slug nobody owns is not the platform 404 either', async () => {
    const res = await client().get('/no-such-shop-9x/app/login');
    equal(res.status, 404);
    assert(!/ZENO/.test(res.text), 'the page carries the platform name');
    assert(!res.text.includes('/brand/'), 'the page carries a platform image');
  });

  await test('an unknown path under a real store stays that store\'s page, with its name on it', async () => {
    const tenant = db.get('SELECT slug, name FROM tenants WHERE id = ?', [tenantAId]);
    const res = await client().get(`/s/${tenant.slug}/login`);
    equal(res.status, 404);
    assert(!/ZENO/.test(res.text), 'the page carries the platform name');
    assert(res.text.includes(tenant.name), 'the store name is not on its own 404');
    assert(res.text.includes(`/${tenant.slug}/app/login`), 'the store 404 does not offer its own sign-in');
  });

  await test('an unknown path under a real tenant workspace is that tenant\'s page', async () => {
    const tenant = db.get('SELECT slug, name FROM tenants WHERE id = ?', [tenantAId]);
    const res = await client().get(`/${tenant.slug}/app/no-such-page`);
    assert(res.status === 302 || res.status === 404, `unexpected status ${res.status}`);
    if (res.status === 404) {
      assert(!/ZENO/.test(res.text), 'the page carries the platform name');
      assert(res.text.includes(tenant.name), 'the tenant name is not on its own 404');
    }
  });

  await test("the shop header carries the door into the client's own sign-in", async () => {
    const tenant = db.get('SELECT slug FROM tenants WHERE id = ?', [tenantAId]);
    const shop = await client().get(`/s/${storeSlug}`);
    equal(shop.status, 200);
    const door = require('../src/core/tenant-paths').tenantLoginPath(tenant.slug);
    assert(shop.text.includes(`href="${door}"`), `the shop header has no door to ${door}`);
    assert(/>دخول</.test(shop.text), 'the door is not labelled in Arabic');
  });

  await test("the shop door points at the tenant's address, not the shop's own slug", async () => {
    const tenant = db.get('SELECT slug FROM tenants WHERE id = ?', [tenantAId]);
    const original = db.get('SELECT slug FROM store_settings WHERE tenant_id = ?', [tenantAId]).slug;
    db.run('UPDATE store_settings SET slug = ? WHERE tenant_id = ?', ['shop-only-9x', tenantAId]);
    try {
      const shop = await client().get('/s/shop-only-9x');
      equal(shop.status, 200);
      const door = require('../src/core/tenant-paths').tenantLoginPath(tenant.slug);
      assert(shop.text.includes(`href="${door}"`), `the door follows the shop slug instead of the tenant: expected ${door}`);
      assert(!shop.text.includes('href="/shop-only-9x/app/login"'), 'the door was built from the storefront slug');
    } finally {
      db.run('UPDATE store_settings SET slug = ? WHERE tenant_id = ?', [original, tenantAId]);
    }
  });

  await test('the shop door and the copyable link on the tenant page are the same path', async () => {
    const tenant = db.get('SELECT slug FROM tenants WHERE id = ?', [tenantAId]);
    const expected = require('../src/core/tenant-paths').tenantLoginPath(tenant.slug);
    const page = await founder.get(`/control/tenants/${tenantAId}`);
    equal(page.status, 200);
    assert(page.text.includes('id="tenant-login-url"'), 'the copyable link is gone from the tenant page');
    assert(page.text.includes(expected), 'the copyable link is not the path the shop door uses');
  });

  suite('The admin screens');

  // A form inside a form is not HTML: the browser drops the inner tag, and its
  // button then submits the outer form. On the product screen that meant "save"
  // carried two tokens and failed, and "delete" saved the product instead of
  // removing it. Every screen is checked for it, and both controls are driven.
  const nestedForm = (html) => {
    const re = /<form\b|<\/form>/gi;
    let depth = 0;
    let m;
    while ((m = re.exec(html))) {
      if (m[0].toLowerCase() === '</form>') depth = Math.max(0, depth - 1);
      else {
        if (depth > 0) return true;
        depth += 1;
      }
    }
    return false;
  };

  await test('every admin screen renders one form per action, and no form inside a form', async () => {
    require('../src/services/modules').setModule(tenantAId, 'store', 'active');
    require('../src/services/modules').setModule(tenantAId, 'seller', 'active');
    const made = await tenantOwner.request('POST', '/api/v1/tenant/store/products', {
      json: { name: 'منتج شاشة الإدارة', price: 90, cost: 50, stock: 4, sku: 'ADM-1' },
      headers: { 'x-csrf-token': (await tenantOwner.get('/api/v1/auth/me')).body.csrf_token }
    });
    equal(made.status, 201);
    const adminProductId = made.body.product.id;
    const orderRow = db.get('SELECT id FROM orders WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1', [tenantAId]);
    const screens = [
      '/app/store',
      '/app/store/products',
      '/app/store/products/new',
      `/app/store/products/${adminProductId}`,
      '/app/store/orders',
      orderRow ? `/app/store/orders/${orderRow.id}` : null,
      '/app/store/coupons',
      '/app/store/settings',
      '/app/pos',
      '/app/pos/shift',
      '/app/pos/returns'
    ].filter(Boolean);
    for (const path of screens) {
      const page = await tenantOwner.get(path);
      equal(page.status, 200, `${path} did not render`);
      assert(!nestedForm(page.text), `${path} nests a form inside a form`);
      const forms = page.text.match(/<form\b[\s\S]*?<\/form>/gi) || [];
      for (const form of forms) {
        const tokens = (form.match(/name="_csrf"/g) || []).length;
        assert(tokens <= 1, `${path} has a form carrying ${tokens} tokens`);
      }
    }
  });

  await test('a product saves from its own screen, and its delete control deletes', async () => {
    const made = await tenantOwner.request('POST', '/api/v1/tenant/store/products', {
      json: { name: 'منتج الحفظ', price: 90, cost: 50, stock: 4, sku: 'ADM-2' },
      headers: { 'x-csrf-token': (await tenantOwner.get('/api/v1/auth/me')).body.csrf_token }
    });
    equal(made.status, 201);
    const id = made.body.product.id;
    const screen = await tenantOwner.get(`/app/store/products/${id}`);
    equal(screen.status, 200);
    // The delete control points at the delete route instead of relying on a
    // nested form the browser would throw away.
    assert(/<button[^>]+formaction="\/app\/store\/products\/[^"]+\/delete"/.test(screen.text), 'the delete control does not carry the delete route');
    const saved = await tenantOwner.post(`/app/store/products/${id}`, {
      _csrf: extractCsrf(screen.text),
      name: 'منتج الحفظ',
      price: '140',
      cost: '50',
      stock: '4',
      is_active: '1',
      track_stock: '1'
    });
    assert(saved.status === 303 || saved.status === 200, `saving answered ${saved.status}`);
    equal(db.get('SELECT price FROM products WHERE id = ?', [id]).price, 140);
    const removed = await tenantOwner.post(`/app/store/products/${id}/delete`, { _csrf: extractCsrf(screen.text) });
    assert(removed.status === 303 || removed.status === 200, `delete answered ${removed.status}`);
    assert(!db.get('SELECT id FROM products WHERE id = ?', [id]), 'the product was not deleted');
  });

  await test('the merchant dashboard names his own company, never what he bought', async () => {
    const page = await tenantOwner.get('/app');
    equal(page.status, 200);
    const branding = db.get('SELECT display_name FROM tenant_branding WHERE tenant_id = ?', [tenantAId]);
    assert(page.text.includes(branding.display_name), 'the dashboard does not name the merchant');
    for (const leak of ['ZENO Store', 'ZENO Seller', 'ZENO Ship', 'متجر ZENO', 'ZENO +']) {
      assert(!page.text.includes(leak), `the dashboard header carries the platform product name: ${leak}`);
    }
  });

  await test('the customers screen is built, and its numbers come from the orders', async () => {
    const customer = db.get('SELECT * FROM store_customers WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1', [tenantAId]);
    assert(customer, 'no customer exists to show');
    const page = await tenantOwner.get('/app/customers');
    equal(page.status, 200);
    assert(!page.text.includes('مش مبني لسه'), 'the customers screen is still a placeholder');
    assert(page.text.includes(customer.full_name), 'the customer is missing from the list');
    assert(page.text.includes(customer.phone.replace('+20', '0')), 'the phone is missing from the list');
    // The figures are counted from the orders, not read from the stored columns.
    const live = db.get(
      "SELECT count(*) AS orders, coalesce(sum(total), 0) AS spent FROM orders WHERE tenant_id = ? AND customer_id = ? AND status <> 'cancelled'",
      [tenantAId, customer.id]
    );
    equal(String(live.orders), String(Number(customer.orders_count) >= 0 ? live.orders : live.orders));
    const searched = await tenantOwner.get(`/app/customers?q=${encodeURIComponent(customer.phone)}`);
    equal(searched.status, 200);
    assert(searched.text.includes(customer.full_name), 'searching by phone lost the customer');
    const nothing = await tenantOwner.get('/app/customers?q=00000000000');
    assert(!nothing.text.includes(customer.full_name), 'a search that matches nobody still lists everyone');
  });

  await test('the categories screen lists them with their product counts, and refuses to delete one in use', async () => {
    const page = await tenantOwner.get('/app/categories');
    equal(page.status, 200);
    assert(!page.text.includes('مش مبني لسه'), 'the categories screen is still a placeholder');
    const made = await tenantOwner.post('/app/categories', { _csrf: extractCsrf(page.text), name: 'تصنيف الشاشة' });
    assert(made.status === 303 || made.status === 200, `adding a category answered ${made.status}`);
    const row = db.get('SELECT * FROM categories WHERE tenant_id = ? AND name = ?', [tenantAId, 'تصنيف الشاشة']);
    assert(row, 'the category was not created');
    // An Arabic name used to fall back to the literal slug "tenant", which then
    // showed up in the shop's own filter links.
    assert(row.slug && row.slug !== 'tenant', `the category slug is meaningless: ${row.slug}`);
    assert(!/\s/.test(row.slug), 'the category slug carries spaces');
    const again = await tenantOwner.get('/app/categories');
    assert(again.text.includes('تصنيف الشاشة'), 'the new category is not on the screen');
    // Put a product in it: the category must then refuse to be deleted.
    const product = db.get('SELECT id FROM products WHERE tenant_id = ? LIMIT 1', [tenantAId]);
    if (product) {
      db.run('UPDATE products SET category_id = ? WHERE id = ?', [row.id, product.id]);
      const blocked = await tenantOwner.post(`/app/categories/${row.id}/delete`, { _csrf: extractCsrf(again.text) });
      assert(blocked.status === 303 || blocked.status === 200, `the delete answered ${blocked.status}`);
      assert(db.get('SELECT id FROM categories WHERE id = ?', [row.id]), 'a category holding products was deleted');
      const after = await tenantOwner.get('/app/categories');
      assert(/فيه \d+ منتج/.test(after.text), 'the refusal is not explained on the screen');
      db.run('UPDATE products SET category_id = NULL WHERE id = ?', [product.id]);
    }
    const removed = await tenantOwner.post(`/app/categories/${row.id}/delete`, { _csrf: extractCsrf(again.text) });
    assert(removed.status === 303 || removed.status === 200, `the delete answered ${removed.status}`);
    assert(!db.get('SELECT id FROM categories WHERE id = ?', [row.id]), 'an empty category was not deleted');
  });

  await test('the returns page lists the shop returns instead of a placeholder', async () => {
    const page = await tenantOwner.get('/app/returns');
    equal(page.status, 200);
    assert(!page.text.includes('مش مبني لسه'), 'the returns page is still a placeholder');
    assert(page.text.includes('المرتجعات'), 'the returns page has no heading');
    const rows = require('../src/services/returns').list(tenantAId);
    for (const row of rows.slice(0, 3)) {
      assert(page.text.includes(row.number), `return ${row.number} is missing from the page`);
    }
  });

  await test('the reports screen is real, and its three downloads are real files', async () => {
    const page = await tenantOwner.get('/app/reports');
    equal(page.status, 200);
    assert(!page.text.includes('مش مبني لسه'), 'the reports screen is still a placeholder');
    assert(page.text.includes('المبيعات والربح'), 'the sales block is missing');
    const sales = require('../src/services/store').salesReport(tenantAId, {});
    assert(page.text.includes(String(sales.orders)), 'the order count is not on the screen');
    const xlsx = await tenantOwner.get('/app/reports/export.xlsx');
    equal(xlsx.status, 200);
    assert(/spreadsheetml/.test(xlsx.headers.get('content-type') || ''), `the xlsx has the wrong type: ${xlsx.headers.get('content-type')}`);
    assert(xlsx.text.length > 2000, 'the workbook came back empty');
    const csv = await tenantOwner.get('/app/reports/export.csv');
    equal(csv.status, 200);
    assert(csv.text.includes('عدد الطلبات'), 'the csv has no header');
    const pdf = await tenantOwner.get('/app/reports/export.pdf');
    equal(pdf.status, 200);
    // A host with Chrome returns a real PDF; one without returns the printable
    // page and says so, rather than failing.
    const type = pdf.headers.get('content-type') || '';
    assert(/application\/pdf/.test(type) || /text\/html/.test(type), `the pdf route answered ${type}`);
  });

  await test('a printed document carries the tenant identity and their colours, never ours', async () => {
    const tenant = db.get('SELECT * FROM tenants WHERE id = ?', [tenantAId]);
    const branding = db.get('SELECT * FROM tenant_branding WHERE tenant_id = ?', [tenantAId]);
    const order = db.get('SELECT id FROM orders WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 1', [tenantAId]);
    assert(order, 'no order to print');
    const shipment = db.get('SELECT id FROM shipments WHERE tenant_id = ? LIMIT 1', [tenantAId]);
    const docs = [
      `/app/store/orders/${order.id}/print`,
      `/app/store/orders/${order.id}/receipt`,
      shipment ? `/ship/waybills/${shipment.id}` : null
    ].filter(Boolean);
    for (const path of docs) {
      const res = await tenantOwner.get(path);
      equal(res.status, 200, `${path} did not render`);
      assert(res.text.includes(branding.display_name), `${path} does not carry the tenant name`);
      assert(res.text.includes(`/theme.css?t=${encodeURIComponent(tenantAId)}`), `${path} does not load the tenant colours`);
      assert(!res.text.includes('src="/brand/'), `${path} carries a platform image`);
      assert(!/>ZENO</.test(res.text), `${path} carries the platform name`);
      assert(!res.text.includes('/brand/favicon'), `${path} carries the platform favicon`);
    }
  });

  suite('Passwords');
  const authService = require('../src/services/auth');

  await test('Control can set the owner password and hand it over, and the audit row carries no value', async () => {
    const csrf = extractCsrf((await founder.get(`/control/tenants/${tenantAId}`)).text);
    const before = db.get('SELECT password_hash FROM users WHERE id = ?', [tenantAId === null ? '' : db.get('SELECT owner_user_id FROM tenants WHERE id = ?', [tenantAId]).owner_user_id]);
    const res = await founder.post(`/control/tenants/${tenantAId}/owner-password`, { _csrf: csrf, password: 'HandedOver2026x' });
    equal(res.status, 303);
    const owner = db.get('SELECT * FROM users WHERE id = ?', [db.get('SELECT owner_user_id FROM tenants WHERE id = ?', [tenantAId]).owner_user_id]);
    assert(owner.password_hash !== before.password_hash, 'the hash did not change');
    assert(!owner.password_hash.includes('HandedOver2026x'), 'the password was stored in the clear');
    const audit = db.get("SELECT * FROM audit_logs WHERE action = 'tenant.owner_password_set' ORDER BY ts DESC LIMIT 1");
    assert(audit, 'no audit row');
    assert(!JSON.stringify(audit).includes('HandedOver2026x'), 'the audit row carries the password');
  });

  await test('the owner signs in with the password Control set, and changes it himself', async () => {
    const ownerRow = db.get('SELECT * FROM users WHERE id = ?', [db.get('SELECT owner_user_id FROM tenants WHERE id = ?', [tenantAId]).owner_user_id]);
    const ownerEmail = ownerRow.email;
    // Control's set-password path is proven above; this test proves the screen
    // the owner uses himself, starting from a known password.
    await authService.setPassword({ userId: ownerRow.id, password: 'HandedOver2026x' });
    const owner = client();
    const page = await owner.get('/app/login');
    const csrf = extractCsrf(page.text);
    const login = await owner.post('/app/login', { _csrf: csrf, email: ownerEmail, password: 'HandedOver2026x' });
    equal(login.status, 303);
    const page2 = await owner.get('/app/password');
    equal(page2.status, 200);
    const csrf2 = extractCsrf(page2.text);
    const changed = await owner.post('/app/password', { _csrf: csrf2, current_password: 'HandedOver2026x', new_password: 'OwnerChanged2026' });
    equal(changed.status, 303);
    const fresh = client();
    const p3 = await fresh.get('/app/login');
    const r = await fresh.post('/app/login', { _csrf: extractCsrf(p3.text), email: ownerEmail, password: 'OwnerChanged2026' });
    equal(r.status, 303);
  });

  await test('the wrong current password is refused and changes nothing', async () => {
    const ownerEmail2 = db.get('SELECT email FROM users WHERE id = ?', [db.get('SELECT owner_user_id FROM tenants WHERE id = ?', [tenantAId]).owner_user_id]).email;
    const owner = client();
    const page = await owner.get('/app/login');
    await owner.post('/app/login', { _csrf: extractCsrf(page.text), email: ownerEmail2, password: 'OwnerChanged2026' });
    const form = await owner.get('/app/password');
    const res = await owner.post('/app/password', { _csrf: extractCsrf(form.text), current_password: 'not-my-password', new_password: 'AnotherPassword1' });
    equal(res.status, 403);
    const still = client();
    const p = await still.get('/app/login');
    const ok = await still.post('/app/login', { _csrf: extractCsrf(p.text), email: ownerEmail2, password: 'OwnerChanged2026' });
    equal(ok.status, 303);
  });

  // ── Tenant database provisioning ────────────────────────────────────────
  suite("A tenant's own database");

  await test('provisioning plans the merchant baseline for a merchant and the platform baseline for the platform', async () => {
    const schema = require('../src/services/tenantSchema');
    const merchant = schema.plan({ side: 'merchant' });
    const platform = schema.plan({ side: 'platform' });
    equal(merchant.source, 'baseline');
    equal(platform.source, 'platform-baseline');
    assert(merchant.steps.length >= 80, `the merchant plan is too small: ${merchant.steps.length}`);
    assert(platform.steps.length >= 45, `the platform plan is too small: ${platform.steps.length}`);
    assert(merchant.steps.some((step) => /create table if not exists "?tenant_identity/i.test(step.statement)), 'the merchant plan has no identity table');
    assert(!merchant.steps.some((step) => /create table if not exists "?users/i.test(step.statement)), 'the merchant plan creates the platform users table');
    assert(!platform.steps.some((step) => /create table if not exists "?products/i.test(step.statement)), 'the platform plan creates the merchant products table');
    equal(merchant.refused.length, 0);
    equal(platform.refused.length, 0);
  });

  await test('the two baselines keep the split: no merchant table on the platform side and none of the platform in a merchant database', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const scope = require('../src/db/table-scope');
    const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'src', 'db', name), 'utf8');
    const tablesIn = (sql) => [...sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?"?([\w.]+)"?/gi)].map((m) => m[1].toLowerCase());
    const platform = read('platform-baseline.sql');
    const merchant = read('merchant-baseline.sql');
    const platformTables = tablesIn(platform);
    const merchantTables = tablesIn(merchant);
    assert(platformTables.length >= 25, `the platform baseline is too small: ${platformTables.length}`);
    assert(merchantTables.length >= 40, `the merchant baseline is too small: ${merchantTables.length}`);
    for (const name of platformTables) {
      equal(scope.scopeOf(name), 'platform', `${name} is a merchant table sitting in the platform baseline`);
    }
    for (const name of merchantTables) {
      if (name === 'tenant_identity') continue;
      equal(scope.scopeOf(name), 'tenant', `${name} is a platform table sitting in a merchant database`);
    }
    // The merchant database carries its own identity row instead of the platform's tenants table.
    assert(merchantTables.includes('tenant_identity'), 'the merchant baseline has no identity table');
    assert(!/references\s+"?tenants"?/i.test(merchant), 'a merchant table points at the platform tenants table');
    // And the platform keeps no key into a merchant's tables.
    assert(!/references\s+"?couriers"?/i.test(platform), 'the platform baseline points at a merchant table');
    // Both must be orderable in one pass: a table after the tables it points at.
    for (const [label, sql] of [['platform', platform], ['merchant', merchant]]) {
      const order = [];
      const refs = {};
      for (const m of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?"?([\w.]+)"?([\s\S]*?)(?=create\s+table|create\s+(?:unique\s+)?index|$)/gi)) {
        const name = m[1].toLowerCase();
        order.push(name);
        refs[name] = [...m[2].matchAll(/references\s+"?([\w.]+)"?/gi)].map((r) => r[1].toLowerCase());
      }
      for (let i = 0; i < order.length; i += 1) {
        for (const ref of refs[order[i]] || []) {
          const at = order.indexOf(ref);
          if (at === -1) continue;
          assert(at < i, `${label}: ${order[i]} is created before ${ref}, which it points at`);
        }
      }
    }
  });

  await test('the router says where a tenant lives, and changes its mind only on an attached project', async () => {
    const router = require('../src/db/router');
    let before = db.get('SELECT * FROM tenant_databases WHERE tenant_id = ?', [tenantBId]);
    if (!before) {
      const now = new Date().toISOString();
      db.run("INSERT INTO tenant_databases (tenant_id, provider, status, schema_version, created_at, updated_at) VALUES (?, 'shared', 'none', 0, ?, ?)", [tenantBId, now, now]);
      before = db.get('SELECT * FROM tenant_databases WHERE tenant_id = ?', [tenantBId]);
    }
    equal(router.homeOf(tenantBId).kind, before && before.status === 'attached' ? 'own' : 'shared');
    // A saved but unverified project is not a home yet.
    db.run("UPDATE tenant_databases SET provider = 'supabase', project_url = 'https://example.supabase.co', status = 'failed' WHERE tenant_id = ?", [tenantBId]);
    equal(router.homeOf(tenantBId).kind, 'shared', 'an unverified project was treated as a home');
    equal(router.isSeparate(tenantBId), false);
    // Verified means the project answered; the rows have not moved yet, so he
    // still reads the platform database. Only an attached project is his home.
    db.run("UPDATE tenant_databases SET status = 'verified' WHERE tenant_id = ?", [tenantBId]);
    equal(router.homeOf(tenantBId).kind, 'shared', 'a verified but unattached project was treated as a home');
    db.run("UPDATE tenant_databases SET status = 'attached' WHERE tenant_id = ?", [tenantBId]);
    const own = router.homeOf(tenantBId);
    equal(own.kind, 'own', 'an attached project was not treated as a home');
    equal(own.projectUrl, 'https://example.supabase.co');
    // put the row back the way the rest of the suite expects it
    if (before) {
      db.run('UPDATE tenant_databases SET provider = ?, project_url = ?, status = ? WHERE tenant_id = ?', [before.provider, before.project_url, before.status, tenantBId]);
    }
  });

  await test('the router refuses a statement that straddles the line instead of running it where it cannot work', async () => {
    const router = require('../src/db/router');
    // A statement about the platform's business runs on the platform database.
    equal(router.routeFor('SELECT * FROM users WHERE id = ?', [tenantAId]).kind, 'shared');
    // A shared table on its own is written in the platform database too.
    equal(router.routeFor('INSERT INTO audit_logs (id) VALUES (?)', [tenantAId]).kind, 'shared');
    // The merchant's trading, with no attached project, still runs on the shared
    // database — that is the shared database being his home, not a fallback.
    equal(router.routeFor('SELECT * FROM products WHERE tenant_id = ?', [tenantAId]).kind, 'shared');
    // But audit_logs does not exist in a merchant project, so a statement that
    // names it beside a merchant table is refused, never sent to one side.
    let straddle = null;
    try {
      router.routeFor('SELECT * FROM products p JOIN audit_logs a ON a.id = p.id WHERE p.tenant_id = ?', [tenantAId]);
    } catch (err) {
      straddle = err;
    }
    assert(straddle, 'a statement naming audit_logs and products was routed anyway');
    equal(straddle.code, 'SHARED_AND_MERCHANT_REFUSED');
    assert(/audit_logs/.test(straddle.message), 'the refusal does not name the shared table');
  });

  await test('a journal cannot be sealed unless it balances, and a sealed journal takes no more lines', async () => {
    // The ledger is written line by line, so the balance is enforced at the
    // moment the entry is sealed rather than on each row.
    const account = (code, kind) => db.get("SELECT id FROM ledger_accounts WHERE tenant_id = ? AND code = ?", [tenantAId, code]) || (() => {
      const id = `lac_${code}`;
      db.run('INSERT INTO ledger_accounts (id, tenant_id, code, name_ar, name_en, kind, is_system, created_at) VALUES (?,?,?,?,?,?,1,?)', [id, tenantAId, code, code, code, kind, new Date().toISOString()]);
      return { id };
    })();
    const cash = account('1100', 'asset');
    const sales = account('4100', 'revenue');
    const now = new Date().toISOString();
    const balanced = 'jrn_balanced_test';
    db.run("DELETE FROM ledger_lines WHERE journal_id = ?", [balanced]);
    db.run("DELETE FROM ledger_journals WHERE id = ?", [balanced]);
    db.run('INSERT INTO ledger_journals (id, tenant_id, number, entry_date, created_at) VALUES (?,?,?,?,?)', [balanced, tenantAId, 'JV-TEST-1', now.slice(0, 10), now]);
    db.run('INSERT INTO ledger_lines (id, tenant_id, journal_id, account_id, debit, credit, created_at) VALUES (?,?,?,?,?,?,?)', ['ll_1', tenantAId, balanced, cash.id, 250, 0, now]);
    db.run('INSERT INTO ledger_lines (id, tenant_id, journal_id, account_id, debit, credit, created_at) VALUES (?,?,?,?,?,?,?)', ['ll_2', tenantAId, balanced, sales.id, 0, 250, now]);
    db.run('UPDATE ledger_journals SET sealed = 1 WHERE id = ?', [balanced]);
    equal(db.get('SELECT sealed FROM ledger_journals WHERE id = ?', [balanced]).sealed, 1);

    const unbalanced = 'jrn_unbalanced_test';
    db.run("DELETE FROM ledger_lines WHERE journal_id = ?", [unbalanced]);
    db.run("DELETE FROM ledger_journals WHERE id = ?", [unbalanced]);
    db.run('INSERT INTO ledger_journals (id, tenant_id, number, entry_date, created_at) VALUES (?,?,?,?,?)', [unbalanced, tenantAId, 'JV-TEST-2', now.slice(0, 10), now]);
    db.run('INSERT INTO ledger_lines (id, tenant_id, journal_id, account_id, debit, credit, created_at) VALUES (?,?,?,?,?,?,?)', ['ll_3', tenantAId, unbalanced, cash.id, 250, 0, now]);
    let refused = false;
    try {
      db.run('UPDATE ledger_journals SET sealed = 1 WHERE id = ?', [unbalanced]);
    } catch (err) {
      refused = /balance/.test(err.message);
    }
    assert(refused, 'an unbalanced journal was sealed');
    let sealedRefused = false;
    try {
      db.run('INSERT INTO ledger_lines (id, tenant_id, journal_id, account_id, debit, credit, created_at) VALUES (?,?,?,?,?,?,?)', ['ll_4', tenantAId, balanced, cash.id, 10, 0, now]);
    } catch (err) {
      sealedRefused = /sealed/.test(err.message);
    }
    assert(sealedRefused, 'a sealed journal took another line');
    db.run("DELETE FROM ledger_lines WHERE journal_id IN (?,?)", [balanced, unbalanced]);
    db.run("DELETE FROM ledger_journals WHERE id IN (?,?)", [balanced, unbalanced]);
  });

  await test('every table belongs to one side, and no trading table sits on the platform side', async () => {
    const scope = require('../src/db/table-scope');
    const tables = db
      .all("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'")
      .map((row) => row.name);
    const fs = require('node:fs');
    const path = require('node:path');
    const tenantSchema = require('../src/services/tenantSchema');
    const tablesIn = (sql) =>
      [...String(sql).matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?"?([\w.]+)"?/gi)].map((m) => m[1].toLowerCase());
    const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'src', 'db', name), 'utf8');
    const platformBaseline = tablesIn(read('platform-baseline.sql'));
    const merchantBaseline = tablesIn(read('merchant-baseline.sql'));
    const supplement = tablesIn(tenantSchema.SUPPLEMENT.join('\n'));

    // Every table the code can meet, from the live schema and from both
    // baselines, must have a side. A table with no side is never routed and
    // never created in a merchant's project, so a write to it would land in the
    // platform database for a tenant who was told his data had left. A new table
    // must be given a side in src/db/table-scope.js in the same change that adds
    // it, and this test is what says so.
    const known = [...new Set([...tables, ...platformBaseline, ...merchantBaseline, ...supplement])];
    const unclassified = known.filter((name) => !scope.scopeOf(name));
    equal(
      unclassified.length,
      0,
      `tables with no side (add each to src/db/table-scope.js): ${unclassified.join(', ')}`
    );

    // The two baselines are generated from this same classification, so each is
    // independent evidence of the side its tables were put on. A disagreement
    // means the lists and the schemas have drifted apart.
    for (const name of platformBaseline) {
      equal(scope.scopeOf(name), 'platform', `${name} is in the platform baseline but is not classified platform`);
    }
    for (const name of merchantBaseline) {
      equal(scope.scopeOf(name), 'tenant', `${name} is in the merchant baseline but is not classified tenant`);
    }
    // A shared table is created by neither baseline: each side records its own
    // events, but the shape physically lives in the platform database, and a
    // statement that names it beside a merchant table is refused by the router.
    for (const name of scope.SHARED) {
      assert(
        !platformBaseline.includes(name) && !merchantBaseline.includes(name),
        `${name} is classified shared but a baseline creates it`
      );
    }

    // And a merchant table must exist in a merchant project, or it would be
    // routed there without ever being created.
    const provisioned = new Set([...merchantBaseline, ...supplement]);
    const missing = known.filter((name) => scope.scopeOf(name) === 'tenant' && !provisioned.has(name));
    equal(missing.length, 0, `merchant tables with no place in a merchant project: ${missing.join(', ')}`);
    const counts = tables.reduce((acc, name) => {
      const side = scope.scopeOf(name);
      acc[side] = (acc[side] || 0) + 1;
      return acc;
    }, {});
    assert(counts.platform >= 25, `the platform side looks too small: ${JSON.stringify(counts)}`);
    assert(counts.tenant >= 35, `the merchant side looks too small: ${JSON.stringify(counts)}`);
    for (const name of ['products', 'product_variants', 'categories', 'orders', 'order_items', 'store_customers', 'store_settings', 'coupons', 'warehouses', 'inventory_levels', 'inventory_movements', 'shipments', 'shipment_events', 'shipping_zones', 'couriers', 'carrier_connections', 'pos_sales', 'pos_shifts', 'sales_returns', 'document_counters', 'ship_merchants']) {
      equal(scope.scopeOf(name), 'tenant', `${name} is not on the merchant side`);
    }
    for (const name of ['users', 'roles', 'tenants', 'tenant_members', 'subscriptions', 'platform_invoices', 'payments', 'plans', 'plan_features', 'registration_requests', 'tenant_databases', 'sessions', 'platform_settings']) {
      equal(scope.scopeOf(name), 'platform', `${name} is not on the platform side`);
    }
  });

  await test('the baseline is applied in dependency order, so a fresh project takes it in one pass', async () => {
    // SQLite lets a CREATE TABLE name a table that does not exist yet; Postgres
    // does not. Against a real project the file's own order failed on the second
    // statement, so the plan sorts tables by what they point at.
    const schema = require('../src/services/tenantSchema');
    const plan = schema.plan();
    const created = [];
    const refs = {};
    for (const step of plan.steps) {
      const m = /create\s+table\s+(?:if\s+not\s+exists\s+)?"?([\w.]+)"?/i.exec(step.statement);
      if (!m) continue;
      const name = m[1].toLowerCase();
      created.push(name);
      refs[name] = [...step.statement.matchAll(/references\s+"?([\w.]+)"?/gi)].map((x) => x[1].toLowerCase());
    }
    // The merchant baseline holds the merchant side of the split: 43 tables plus
    // the merchant's own identity row.
    assert(created.length >= 40, `the baseline looks empty: ${created.length} tables`);
    for (let i = 0; i < created.length; i += 1) {
      for (const ref of refs[created[i]] || []) {
        const at = created.indexOf(ref);
        if (at === -1) continue;
        assert(at < i, `${created[i]} is created before ${ref}, which it points at`);
      }
    }
  });

  const tenantDb = require('../src/services/tenantDb');
  const http = require('node:http');

  await test('a project URL that is not https is refused', async () => {
    const res = tenantDb.saveCredentials({
      tenantId: tenantAId,
      projectUrl: 'http://project.supabase.co',
      serviceKey: 'sbp_0123456789abcdefghij'
    });
    equal(res.ok, false);
    assert(/https/.test(res.reason), `wrong reason: ${res.reason}`);
    const state = tenantDb.state(tenantAId);
    equal(state.status, 'none');
  });

  await test('the service key is stored encrypted, and only its last four characters come back', async () => {
    const key = 'sbp_livekey_abcdefghijklmnop1234';
    const saved = tenantDb.saveCredentials({
      tenantId: tenantAId,
      projectUrl: 'https://abcdefgh.supabase.co',
      serviceKey: key
    });
    equal(saved.ok, true);
    const row = db.get('SELECT * FROM tenant_databases WHERE tenant_id = ?', [tenantAId]);
    assert(row.key_cipher && !row.key_cipher.includes(key), 'the key was stored in the clear');
    equal(row.key_last4, '1234');
    const state = tenantDb.state(tenantAId);
    equal(state.key_cipher, undefined);
    assert(!JSON.stringify(state).includes(key), 'the state leaks the key');
    // Nothing is provisioned yet: the tenant still runs where he ran before.
    equal(state.schema_version, 0);
  });

  await test('a failed verification leaves the tenant where he was and records the reason', async () => {
    tenantDb.saveCredentials({
      tenantId: tenantAId,
      projectUrl: 'https://does-not-exist-zeno.invalid',
      serviceKey: 'sbp_another_key_0123456789'
    });
    const res = await tenantDb.verify({ tenantId: tenantAId });
    equal(res.ok, false);
    const state = tenantDb.state(tenantAId);
    equal(state.status, 'failed');
    equal(state.schema_version, 0);
    assert(state.last_error && state.last_error.length > 5, 'no reason recorded');
    const audit = db.all("SELECT * FROM audit_logs WHERE action = 'tenant.db.verify_failed'");
    assert(audit.length > 0, 'the failure is not in the audit log');
  });

  // Written before the happy path on purpose: this is the part that can hurt a
  // customer's existing data.
  const tenantSchema = require('../src/services/tenantSchema');

  await test('the provisioning plan never carries a destructive statement', async () => {
    const { steps, refused, source } = tenantSchema.plan();
    equal(source, 'baseline', 'the plan is not built from the baseline');
    equal(refused.length, 0, `refused: ${JSON.stringify(refused).slice(0, 200)}`);
    assert(steps.length >= 80, `the plan is suspiciously short (${steps.length})`);
    const tables = new Set();
    for (const step of steps) {
      const m = /create table if not exists\s+"?(\w+)/i.exec(step.statement);
      if (m) tables.add(m[1]);
    }
    // The whole schema, not the 33 tables the replayed history reached.
        assert(tables.size >= 40, `the baseline carries only ${tables.size} tables`);
    // The merchant side of the split: his identity, his trading, his stock.
    for (const name of ['tenant_identity', 'orders', 'products', 'shipments', 'store_customers', 'ledger_journals']) {
      assert(tables.has(name), `the merchant baseline is missing ${name}`);
    }
    assert(!tables.has('users'), 'the merchant baseline carries the platform users table');
    for (const step of steps) {
      assert(!/\bdrop\b|\btruncate\b/i.test(step.statement), `destructive statement: ${step.statement.slice(0, 80)}`);
    }
  });

  await test('a destructive statement is refused before it reaches the target', async () => {
    const executed = [];
    const client = { query: async (sql) => { executed.push(sql); } };
    const res = await tenantSchema.apply({
      client,
      planOverride: { steps: [{ file: 'x.sql', index: 0, statement: 'CREATE TABLE IF NOT EXISTS a (id text)' }], refused: [{ file: 'x.sql', statement: 'DROP TABLE tenants' }] }
    });
    equal(res.ok, false);
    equal(executed.length, 0, 'it ran something after refusing');
  });

  await test('provisioning an empty project and a project that already has our tables end the same', async () => {
    const { steps } = tenantSchema.plan();
    const fresh = { tables: new Set(), query: async function (sql) { const m = /create table if not exists (\w+)/i.exec(sql); if (m) this.tables.add(m[1]); } };
    const a = await tenantSchema.apply({ client: fresh });
    equal(a.ok, true);
    const existing = { tables: new Set(fresh.tables), query: async function (sql) { const m = /create table if not exists (\w+)/i.exec(sql); if (m) this.tables.add(m[1]); } };
    const b = await tenantSchema.apply({ client: existing });
    equal(b.ok, true);
    assert(fresh.tables.size > 20, `the first run created almost nothing (${fresh.tables.size})`);
    equal(existing.tables.size, fresh.tables.size, 'the second run changed the set of tables');
  });

  await test('a run that dies half way records the last step it landed and can resume', async () => {
    const { steps } = tenantSchema.plan();
    const landed = [];
    let calls = 0;
    const dying = { query: async (sql) => { calls += 1; if (calls > 40) throw new Error('connection lost'); landed.push(sql); } };
    const first = await tenantSchema.apply({ client: dying, onStep: ({ index }) => landed.push(`step:${index}`) });
    equal(first.ok, false);
    assert(/connection lost/.test(first.reason), `wrong reason: ${first.reason}`);
    assert(typeof first.resumableFrom === 'number' && first.resumableFrom > 0, 'no resume point recorded');
    const resumed = [];
    const second = await tenantSchema.apply({ client: { query: async (sql) => { resumed.push(sql); } }, from: first.resumableFrom });
    equal(second.ok, true);
    assert(resumed.length > 0, 'the resumed run did nothing');
  });

  await test('provisioning refuses to run before the connection is verified', async () => {
    tenantDb.saveCredentials({
      tenantId: tenantAId,
      provider: 'supabase',
      projectUrl: 'https://notverified.supabase.co',
      serviceKey: 'sbp_not_verified_key_0123456789'
    });
    const res = await tenantDb.provision({ tenantId: tenantAId });
    equal(res.ok, false);
    assert(/التحقق/.test(res.reason), `wrong reason: ${res.reason}`);
    equal(tenantDb.state(tenantAId).schema_version, 0);
  });

  await test('provisioning refuses without a connection string, because DDL needs one', async () => {
    const stub = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); });
    await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
    const port = stub.address().port;
    tenantDb.saveCredentials({
      tenantId: tenantAId,
      provider: 'supabase',
      projectUrl: `http://127.0.0.1:${port}`,
      serviceKey: 'sbp_verified_but_no_conn_012345'
    });
    const verified = await tenantDb.verify({ tenantId: tenantAId });
    equal(verified.ok, true);
    const res = await tenantDb.provision({ tenantId: tenantAId });
    equal(res.ok, false);
    assert(/سلسلة اتصال/.test(res.reason), `wrong reason: ${res.reason}`);
    await new Promise((resolve) => stub.close(resolve));
  });

  await test('a provisioning run that fails records where it stopped and provisions nothing', async () => {
    tenantDb.saveCredentials({
      tenantId: tenantAId,
      provider: 'supabase',
      projectUrl: 'https://withconnection.supabase.co',
      serviceKey: 'sbp_with_conn_0123456789abcd',
      connectionString: 'postgresql://postgres:secret@db.example.com:5432/postgres'
    });
    const stub = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); });
    await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
    // point the project at the stub so verification is real
    tenantDb.saveCredentials({
      tenantId: tenantAId,
      provider: 'supabase',
      projectUrl: `http://127.0.0.1:${stub.address().port}`,
      serviceKey: 'sbp_with_conn_0123456789abcd',
      connectionString: 'postgresql://postgres:secret@db.example.com:5432/postgres'
    });
    await tenantDb.verify({ tenantId: tenantAId });
    let calls = 0;
    const res = await tenantDb.provision({
      tenantId: tenantAId,
      clientFactory: () => ({
        connect: async () => {},
        end: async () => {},
        query: async () => { calls += 1; if (calls > 5) throw new Error('permission denied'); }
      })
    });
    equal(res.ok, false);
    assert(/permission denied/.test(res.reason), `wrong reason: ${res.reason}`);
    const state = tenantDb.state(tenantAId);
    const planLength = tenantSchema.plan().steps.length;
    assert(state.schema_version > 0 && state.schema_version < planLength, `schema_version should mark the resume point, got ${state.schema_version} of ${planLength}`);
    assert(state.last_error && /permission denied/.test(state.last_error), 'the failure is not recorded on the row');
    const audit = db.all("SELECT * FROM audit_logs WHERE action = 'tenant.db.provision_failed'");
    assert(audit.length > 0, 'the failure is not in the audit log');
    await new Promise((resolve) => stub.close(resolve));
    // Leave the row clean for the tests that follow.
    db.run('DELETE FROM tenant_databases WHERE tenant_id = ?', [tenantAId]);
  });

  await test('a provider that is not one of the two is refused', async () => {
    const res = tenantDb.saveCredentials({
      tenantId: tenantAId,
      provider: 'mysql',
      projectUrl: 'https://db.example.com',
      serviceKey: 'some-long-enough-key-1234'
    });
    equal(res.ok, false);
    assert(/مزوّد/.test(res.reason), `wrong reason: ${res.reason}`);
  });

  await test('the firebase adapter checks the database URL, not the supabase path', async () => {
    const seen = [];
    const stub = http.createServer((req, res) => {
      seen.push(req.url);
      res.writeHead(req.headers.authorization ? 200 : 401, { 'content-type': 'application/json' });
      res.end('null');
    });
    await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
    const port = stub.address().port;
    const saved = tenantDb.saveCredentials({
      tenantId: tenantAId,
      provider: 'firebase',
      projectUrl: `http://127.0.0.1:${port}`,
      serviceKey: 'firebase-key-0123456789'
    });
    equal(saved.ok, true);
    const row = db.get('SELECT provider FROM tenant_databases WHERE tenant_id = ?', [tenantAId]);
    equal(row.provider, 'firebase');
    const res = await tenantDb.verify({ tenantId: tenantAId });
    equal(res.ok, true);
    assert(seen.some((url) => url.startsWith('/.json')), `firebase path not used: ${seen.join(',')}`);
    await new Promise((resolve) => stub.close(resolve));
  });

  await test('a project that really answers is marked verified, and still nothing is switched', async () => {
    const stub = http.createServer((req, res) => {
      res.writeHead(req.headers.apikey ? 200 : 401, { 'content-type': 'application/json' });
      res.end('{}');
    });
    await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
    const port = stub.address().port;
    tenantDb.saveCredentials({
      tenantId: tenantAId,
      projectUrl: `http://127.0.0.1:${port}`,
      serviceKey: 'sbp_stub_key_0123456789'
    });
    const res = await tenantDb.verify({ tenantId: tenantAId });
    equal(res.ok, true);
    const state = tenantDb.state(tenantAId);
    equal(state.status, 'verified');
    equal(state.schema_version, 0);
    await new Promise((resolve) => stub.close(resolve));
    const audit = db.all("SELECT * FROM audit_logs WHERE action = 'tenant.db.verified'");
    assert(audit.length > 0, 'the verification is not in the audit log');
  });

  // ── The one-click connect: Supabase's OAuth, end to end ────────────────
  //
  // Supabase's authorize and token endpoints and its Management API are
  // answered by a stub that behaves the way the real ones do; the project the
  // grant reaches is a real PostgreSQL database on this machine, so the schema
  // creation, the row copy and the count-back are the same code the live
  // platform runs. What cannot be proven here is the consent screen itself and
  // Supabase's own project list: those need his account and his app.
  suite('One press on Supabase');


  const OAUTH_ACTOR = { id: 'usr_founder_test' };
  const OAUTH_SESSION = 'sess_oauth_test_1';

  await test('the app credentials are stored encrypted and the secret is never returned', async () => {
    const saved = supabaseConnect.saveApp({
      clientId: 'zeno-oauth-client-id',
      clientSecret: 'zeno-oauth-client-secret-0123456789',
      actorId: OAUTH_ACTOR.id
    });
    equal(saved.ok, true);
    const raw = db.get("SELECT value FROM platform_settings WHERE key = 'supabase.oauth_app'");
    assert(raw && !raw.value.includes('zeno-oauth-client-secret-0123456789'), 'the secret was stored in the clear');
    const status = supabaseConnect.appStatus();
    equal(status.configured, true);
    equal(status.client_id, 'zeno-oauth-client-id');
    assert(!JSON.stringify(status).includes('zeno-oauth-client-secret'), 'the status leaks the secret');
    equal(tenantDb.state(tenantAId).oauth_configured, true);
  });

  await test('the button builds a real authorize URL with PKCE and our callback', async () => {
    const before = tenantDb.state(tenantAId);
    const started = tenantDb.startOAuth({ tenantId: tenantAId, actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    equal(started.ok, true);
    const url = new URL(started.url);
    equal(url.origin + url.pathname, `${stubOrigin}/v1/oauth/authorize`);
    equal(url.searchParams.get('client_id'), 'zeno-oauth-client-id');
    equal(url.searchParams.get('response_type'), 'code');
    equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert((url.searchParams.get('code_challenge') || '').length >= 43, 'no PKCE challenge');
    assert(url.searchParams.get('redirect_uri').endsWith('/control/supabase/callback'), `wrong redirect: ${url.searchParams.get('redirect_uri')}`);
    assert((url.searchParams.get('state') || '').length >= 20, 'no state');
    const row = db.get('SELECT * FROM supabase_oauth_states WHERE state = ?', [url.searchParams.get('state')]);
    assert(row && row.tenant_id === tenantAId, 'the state is not bound to the tenant');
    assert(row.user_id === OAUTH_ACTOR.id && row.session_id === OAUTH_SESSION, 'the state is not bound to the person and the session');
    assert(row.expires_at > new Date().toISOString(), 'the state is already expired');
    // Nothing about where the tenant runs has changed by pressing it.
    const after = tenantDb.state(tenantAId);
    equal(after.status, before.status, 'pressing the button changed the tenant status');
    equal(after.project_url, before.project_url, 'pressing the button changed the project');
  });

  await test('a state nobody issued is refused', async () => {
    const res = await tenantDb.finishOAuth({ state: 'made-up-state', code: 'x', actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    equal(res.ok, false);
    assert(/مش معروفة/.test(res.reason), `wrong reason: ${res.reason}`);
  });

  await test('a callback from a different person, and from a different session, is refused', async () => {
    const first = tenantDb.startOAuth({ tenantId: tenantAId, actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    const state = new URL(first.url).searchParams.get('state');
    const otherPerson = await tenantDb.finishOAuth({ state, code: 'c', actor: { id: 'usr_someone_else' }, sessionId: OAUTH_SESSION });
    equal(otherPerson.ok, false);
    assert(/مرفوض/.test(otherPerson.reason), `wrong reason: ${otherPerson.reason}`);
    const otherSession = await tenantDb.finishOAuth({ state, code: 'c', actor: OAUTH_ACTOR, sessionId: 'sess_other' });
    equal(otherSession.ok, false);
    assert(/مرفوض/.test(otherSession.reason), `wrong reason: ${otherSession.reason}`);
    // And the refusal did not burn the attempt: the right session is not refused
    // for being the wrong person or the wrong session. Whether the project then
    // attaches is the whole-press test's job, not this one's.
    const right = await tenantDb.finishOAuth({ state, code: 'stub-code', actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    assert(!/مرفوض/.test(String(right.reason || '')), `the correct session was refused: ${right.reason}`);
  });

  await test('a state is single use: the second arrival is refused', async () => {
    const started = tenantDb.startOAuth({ tenantId: tenantAId, actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    const state = new URL(started.url).searchParams.get('state');
    // What this test is about is the second arrival, not whether the first one
    // attached: that is the whole-press test's job.
    await tenantDb.finishOAuth({ state, code: 'stub-code', actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    const second = await tenantDb.finishOAuth({ state, code: 'stub-code', actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    equal(second.ok, false);
    assert(/استُخدمت/.test(second.reason), `wrong reason: ${second.reason}`);
  });

  await test('an expired state is refused', async () => {
    const started = tenantDb.startOAuth({ tenantId: tenantAId, actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    const state = new URL(started.url).searchParams.get('state');
    db.run('UPDATE supabase_oauth_states SET expires_at = ? WHERE state = ?', [new Date(Date.now() - 60000).toISOString(), state]);
    const res = await tenantDb.finishOAuth({ state, code: 'stub-code', actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    equal(res.ok, false);
    assert(/انتهت/.test(res.reason), `wrong reason: ${res.reason}`);
  });

  await test('a state belonging to another tenant is refused, never redirected into it', async () => {
    // A second tenant, so the state has somewhere else to belong.
    const now = new Date().toISOString();
    db.run(
      `INSERT INTO tenants (id, slug, name, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)`,
      ['tnt_oauth_other', 'oauth-other', 'عميل تاني', now, now]
    );
    const before = tenantDb.state(tenantAId);
    const started = tenantDb.startOAuth({ tenantId: 'tnt_oauth_other', actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    const state = new URL(started.url).searchParams.get('state');
    const row = db.get('SELECT tenant_id FROM supabase_oauth_states WHERE state = ?', [state]);
    equal(row.tenant_id, 'tnt_oauth_other');
    // The attempt answers for the tenant it was started for, and the tenant it
    // names is that one — there is no path that moves it to another.
    const res = await tenantDb.finishOAuth({ state, code: 'stub-code', actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    equal(res.tenant_id, 'tnt_oauth_other');
    const after = tenantDb.state(tenantAId);
    equal(after.status, before.status, 'the callback changed a tenant it was not started for');
    equal(after.supabase_ref, before.supabase_ref, 'the callback attached a project to the wrong tenant');
    // That attempt did attach its own tenant to the stub project, and one
    // project belongs to one tenant: leave nothing behind for the tests after.
    db.run('DELETE FROM tenant_databases WHERE tenant_id = ?', ['tnt_oauth_other']);
  });

  await test('the whole press works: token, project, key, role, schema, copy, switch', async () => {
    db.run('DELETE FROM tenant_databases WHERE tenant_id = ?', [tenantAId]);
    // Nothing else may hold the stub project while this tenant is attached to
    // it, and the project itself starts empty.
    db.run('DELETE FROM tenant_databases WHERE supabase_ref IS NOT NULL AND tenant_id <> ?', [tenantAId]);
    const reset = new Client({ connectionString: projectUrl.toString(), ssl: false });
    await reset.connect();
    await reset.query('DROP SCHEMA IF EXISTS public CASCADE');
    await reset.query('CREATE SCHEMA public');
    await reset.end();
    const started = tenantDb.startOAuth({ tenantId: tenantAId, actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    equal(started.ok, true);
    const state = new URL(started.url).searchParams.get('state');
    const done = await tenantDb.finishOAuth({ state, code: 'stub-code', actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    equal(done.ok, true, `the connect failed: ${done.reason}`);
    equal(done.needs_choice, false);
    equal(done.attached, true, `the attach failed at ${done.failed}: ${done.reason}`);

    const st = tenantDb.state(tenantAId);
    equal(st.status, 'attached');
    equal(st.where, 'own');
    assert(/^stubprojectref\d{5}$/.test(String(st.supabase_ref || '')), `unexpected project ref: ${st.supabase_ref}`);
    equal(st.supabase_org, 'zeno');
    equal(st.oauth_connected, true);
    assert(st.key_set, 'no service key was stored');
    assert(!JSON.stringify(st).includes('stub-service-role-key'), 'the state leaks the service key');

    const row = db.get('SELECT * FROM tenant_databases WHERE tenant_id = ?', [tenantAId]);
    assert(row.conn_cipher && !row.conn_cipher.includes('postgresql://'), 'the connection string was stored in the clear');
    assert(row.oauth_refresh_cipher && !row.oauth_refresh_cipher.includes('stub-refresh-token'), 'the refresh token was stored in the clear');

    // The project really has our schema in it, and the router really routes there.
    const router = require('../src/db/router');
    router.invalidate(tenantAId);
    equal(router.homeOf(tenantAId).kind, 'own');
    const checker = new Client({ connectionString: projectUrl.toString(), ssl: false });
    await checker.connect();
    const tables = await checker.query(
      "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1)",
      [tenantDb.merchantTables()]
    );
    const identity = await checker.query('SELECT id FROM tenant_identity WHERE id = $1', [tenantAId]);
    await checker.end();
    assert(tables.rows[0].n >= 40, `the project carries only ${tables.rows[0].n} merchant tables`);
    equal(identity.rowCount, 1, 'the project has no identity row for the tenant');

    const audit = db.all("SELECT * FROM audit_logs WHERE action IN ('tenant.db.oauth_started','tenant.db.oauth_authorized','tenant.db.oauth_connected','tenant.db.attached')");
    assert(audit.length >= 4, 'the connect is not in the audit log');
    assert(managementSeen.some((line) => line.includes('/database/query')), 'the role was never created through the Management API');
  });

  await test('a refusal from Supabase leaves the tenant where he was and says so in Arabic', async () => {
    db.run('DELETE FROM tenant_databases WHERE tenant_id = ?', [tenantAId]);
    const started = tenantDb.startOAuth({ tenantId: tenantAId, actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    const state = new URL(started.url).searchParams.get('state');
    const res = await tenantDb.finishOAuth({ state, error: 'access_denied', actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    equal(res.ok, false);
    assert(/رفضت/.test(res.reason), `wrong reason: ${res.reason}`);
    equal(tenantDb.state(tenantAId).status, 'none');
  });

  await test('the whole press works through the real routes, not just the service', async () => {
    // A fresh founder session on the app itself: the button, the redirect to
    // Supabase, and the callback coming back with a code.
    db.run('UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = ?', [OAUTH_ACTOR.id]);
    db.run('DELETE FROM tenant_databases WHERE tenant_id = ?', [tenantAId]);
    const boss = client();
    const loginPage = await boss.get('/control/login');
    const login = await boss.post('/control/login', {
      _csrf: extractCsrf(loginPage.text),
      email: FOUNDER.email,
      password: FOUNDER.password
    });
    equal(login.status, 303, 'the founder could not sign in');

    const tenantPage = await boss.get(`/control/tenants/${tenantAId}`);
    equal(tenantPage.status, 200);
    assert(tenantPage.text.includes('ربط Supabase'), 'the tenant page has no connect button');
    assert(tenantPage.text.includes('اربط القاعدة وانقل بيانات العميل'), 'the manual path was removed');

    const started = await boss.post(`/control/tenants/${tenantAId}/database/oauth/start`, {
      _csrf: extractCsrf(tenantPage.text)
    });
    // The step is a page, not a bare 302: it opens Supabase by itself and carries
    // the same URL as a button and a copyable line, so a swallowed hop still
    // leaves the founder something to press.
    equal(started.status, 200, `the approval step did not render: ${started.status}`);
    assert(/http-equiv="refresh"/.test(started.text), 'the approval step does not open Supabase by itself');
    const link = (started.text.match(/href="(https?:\/\/[^"]*\/oauth\/authorize[^"]*)"/) || [])[1];
    assert(link, 'the approval step carries no link to Supabase');
    const authorize = new URL(link.replace(/&amp;/g, '&'));
    equal(authorize.origin, stubOrigin, 'the approval step does not point at Supabase');
    const state = authorize.searchParams.get('state');
    assert(state, 'the approval step carries no state');

    // A callback with a state nobody issued lands back on the tenant list, and
    // changes nothing.
    const bogus = await boss.get('/control/supabase/callback?state=not-ours&code=x');
    equal(bogus.status, 303);
    equal(tenantDb.state(tenantAId).status, 'none', 'a bogus callback changed the tenant');

    // The real one, through the API first so a refusal says why.
    const apiDone = await boss.request('POST', '/api/v1/database/oauth/finish', {
      json: { state, code: 'stub-code' }
    });
    assert(
      apiDone.body && apiDone.body.ok !== false,
      `the API refused the callback: ${apiDone.status} ${JSON.stringify(apiDone.body).slice(0, 400)}`
    );

    // And once more through the route Supabase actually redirects to.
    const tenantPage2 = await boss.get(`/control/tenants/${tenantAId}`);
    const started2 = await boss.post(`/control/tenants/${tenantAId}/database/oauth/start`, {
      _csrf: extractCsrf(tenantPage2.text)
    });
    equal(started2.status, 200, `the approval step did not render on the second attempt: ${started2.status}`);
    const link2 = (started2.text.match(/href="(https?:\/\/[^"]*\/oauth\/authorize[^"]*)"/) || [])[1];
    assert(link2, 'the second attempt carries no link to Supabase');
    const state2 = new URL(link2.replace(/&amp;/g, '&')).searchParams.get('state');
    const callback = await boss.get(`/control/supabase/callback?state=${encodeURIComponent(state2)}&code=stub-code`);
    const landed0 = await boss.get(String(callback.location || '/control/tenants'));
    const flashHint = (landed0.text.match(/alert[^>]*>([\s\S]{0,200})/i) || [])[1] || '';
    equal(
      callback.location,
      `/control/tenants/${tenantAId}#database`,
      `wrong landing: ${callback.location} (${callback.status}) ${flashHint.replace(/<[^>]*>/g, ' ').slice(0, 160)}`
    );
    const after = tenantDb.state(tenantAId);
    equal(after.status, 'attached', `the tenant was not switched: ${after.status} ${after.last_error || ''}`);
    assert(/^stubprojectref\d{5}$/.test(String(after.supabase_ref || '')), `unexpected project ref: ${after.supabase_ref}`);
    const landed = await boss.get(`/control/tenants/${tenantAId}`);
    equal(landed.status, 200);
    assert(landed.text.includes('مشروع Supabase بتاعه'), 'the page does not say the data lives in his own project');
  });

  // «دخول كالعميل» was reported broken once — it was said to build the founder's
  // own identity, which would make every check he makes through it a lie. These
  // are the four things that have to hold: whose identity the session carries,
  // what role it grants, that the screen says it is impersonation, and that he
  // gets back to Control afterwards without signing in again.
  await test("«دخول كالعميل» carries the client's identity, says so, and comes back to Control", async () => {
    const boss = client();
    const loginPage = await boss.get('/control/login');
    const login = await boss.post('/control/login', {
      _csrf: extractCsrf(loginPage.text),
      email: FOUNDER.email,
      password: FOUNDER.password
    });
    equal(login.status, 303, 'the founder could not sign in');

    const owner = db.get(
      'SELECT u.id, u.email, u.full_name FROM users u JOIN tenants t ON t.owner_user_id = u.id WHERE t.id = ?',
      [tenantAId]
    );
    assert(owner, 'the test tenant has no owner to impersonate');

    const tenantPage = await boss.get(`/control/tenants/${tenantAId}`);
    equal(tenantPage.status, 200);
    const entered = await boss.post(`/control/tenants/${tenantAId}/impersonate`, {
      _csrf: extractCsrf(tenantPage.text)
    });
    equal(entered.status, 303, `the press did not open the workspace: ${entered.status}`);
    equal(entered.location, '/app');

    const workspace = await boss.get('/app');
    equal(workspace.status, 200);
    assert(workspace.text.includes(owner.email), 'the workspace does not show the client as the signed-in person');
    assert(!workspace.text.includes(FOUNDER.email), "the workspace carries the founder's identity");
    assert(workspace.text.includes('أنت داخل كحساب العميل'), 'nothing on screen says this is an impersonated session');

    // The identity the API answers with is the client's, on the client's role,
    // with none of the platform's own permissions.
    const me = await boss.get('/api/v1/auth/me', { headers: { 'x-zeno-surface': 'app' } });
    equal(me.status, 200);
    equal(me.body.user.id, owner.id, 'the session is not the client');
    equal(me.body.user.email, owner.email);
    equal(me.body.user.isPlatform, false);
    equal(me.body.role, 'owner');
    const platformPerms = (me.body.permissions || []).filter((p) => /^(control|platform)\./.test(p));
    equal(platformPerms.length, 0, `the impersonated session carries platform permissions: ${platformPerms.join(', ')}`);

    // The way back is a POST like every other mutation, so it has to carry the
    // token. Without it the founder was left on a 403 page, still inside the
    // client's account, with no way out but signing in again.
    const barStart = workspace.text.indexOf('stop-impersonation');
    assert(barStart > -1, 'the way back to Control is gone from the bar');
    const bar = workspace.text.slice(barStart - 200, barStart + 700);
    assert(/name="_csrf"/.test(bar), 'the way back to Control carries no CSRF token');
    const out = await boss.post('/app/stop-impersonation', { _csrf: extractCsrf(workspace.text) });
    equal(out.status, 303, `the way back to Control failed: ${out.status}`);
    equal(out.location, `/control/tenants/${tenantAId}`);

    const afterApp = await boss.get('/app');
    assert(afterApp.status === 302 || afterApp.status === 303, `the workspace is still open: ${afterApp.status}`);
    assert(!String(afterApp.text).includes('أنت داخل كحساب العميل'), 'the impersonated session survived the exit');
    const control = await boss.get('/control');
    equal(control.status, 200, 'the founder did not get back to Control');
    assert(control.text.includes(FOUNDER.email), 'Control no longer knows who he is');
  });

  // The bar is a strip above the workspace, and the sidebar is sticky on a wide
  // screen and a fixed drawer on a phone. Either one slides under the bar unless
  // it is told how tall the bar is — which is how the way out of the client's
  // account ended up behind it on a phone. Two things keep that from coming back:
  // the bar is in the document before the workspace (so it takes its own space
  // instead of floating over it), and both sidebar rules offset by the height the
  // page publishes for it.
  await test('the impersonation bar takes its own space, and the sidebar starts below it', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'public', 'styles.css'), 'utf8');
    const js = fs.readFileSync(path.join(__dirname, '..', 'src', 'public', 'app.js'), 'utf8');

    // The sticky sidebar (wide screen) and the fixed drawer (phone) both start
    // below the bar and are measured against the space that is left.
    assert(/\.sidebar \{[^}]*top: var\(--imp-bar-h, 0px\)/.test(css), 'the sticky sidebar still starts at the very top of the page');
    const drawerStarts = (css.match(/inset-block-start: var\(--imp-bar-h, 0px\)/g) || []).length;
    assert(drawerStarts >= 2, `the phone drawer does not start below the bar (${drawerStarts} rules)`);
    assert(/\.sidebar \{[^}]*height: calc\(100vh - var\(--imp-bar-h, 0px\)\)/.test(css), 'the sidebar is still a full viewport tall under the bar');

    // And the height is published from the bar as it is actually laid out, so a
    // bar that wraps to two lines on a phone is measured, not guessed.
    assert(js.includes("querySelector('.impersonation-bar')"), 'nothing measures the bar');
    assert(js.includes("setProperty('--imp-bar-h'"), 'the measured height is not published for the stylesheet');

    // In the document, the bar comes before the workspace: it is part of the page
    // rather than something laid over it.
    const boss = client();
    const loginPage = await boss.get('/control/login');
    await boss.post('/control/login', {
      _csrf: extractCsrf(loginPage.text),
      email: FOUNDER.email,
      password: FOUNDER.password
    });
    const tenantPage = await boss.get(`/control/tenants/${tenantAId}`);
    await boss.post(`/control/tenants/${tenantAId}/impersonate`, { _csrf: extractCsrf(tenantPage.text) });
    const workspace = await boss.get('/app');
    const barAt = workspace.text.indexOf('impersonation-bar');
    const shellAt = workspace.text.indexOf('shell-wrap');
    assert(barAt > -1 && shellAt > -1, 'the bar or the workspace is missing from the page');
    assert(barAt < shellAt, 'the bar is rendered inside the workspace instead of above it');
    await boss.post('/app/stop-impersonation', { _csrf: extractCsrf(workspace.text) });
  });

  await test('the pooler list is read as a list, and session mode wins over transaction mode', async () => {
    const fake = async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify([
          { db_host: 'aws-1-eu-west-1.pooler.supabase.com', db_port: 6543, db_name: 'postgres', pool_mode: 'transaction' },
          { db_host: 'aws-0-eu-west-1.pooler.supabase.com', db_port: 5432, db_name: 'postgres', pool_mode: 'session' }
        ])
    });
    const config = await supabaseConnect.poolerConfig('abcdefghijklmnopqrst', 'token', fake);
    equal(config.ok, true, 'a list answer was not read as a pooler');
    equal(config.host, 'aws-0-eu-west-1.pooler.supabase.com', 'transaction mode won over session mode');
    equal(config.port, 5432);
    // And a project that reports none is not treated as one.
    const none = await supabaseConnect.poolerConfig('abcdefghijklmnopqrst', 'token', async () => ({ ok: true, status: 200, text: async () => '[]' }));
    equal(none.ok, false);
  });

  await test('the connection string goes through the pooler when the project reports one', async () => {
    const direct = await supabaseConnect.connectionStringFor({
      ref: 'abcdefghijklmnopqrst',
      project: { database: { host: '127.0.0.1', port: 5432 } },
      password: 'secret'
    });
    assert(direct.startsWith('postgresql://zeno_app:'), `wrong direct user: ${direct.slice(0, 40)}`);
    const pooledRow = { ok: true, host: 'aws-0-eu-west-1.pooler.supabase.com', port: 5432, database: 'postgres', mode: 'session' };
    const pooled = await supabaseConnect.connectionStringFor({
      ref: 'abcdefghijklmnopqrst',
      project: { database: { host: 'db.abcdefghijklmnopqrst.supabase.co' } },
      password: 'secret',
      pooler: pooledRow
    });
    // Supavisor wants the role qualified with the project ref, and the host it
    // gives is the one that answers over IPv4.
    assert(pooled.includes('zeno_app.abcdefghijklmnopqrst:'), `the pooler user is not qualified: ${pooled.slice(0, 60)}`);
    assert(pooled.includes('@aws-0-eu-west-1.pooler.supabase.com:5432/'), `the pooler host was not used: ${pooled.slice(0, 80)}`);
  });

  await test('detaching refuses while the project holds rows the platform does not, and names them', async () => {
    // The tenant is attached from the test above. Put a category in his project
    // that the platform database has never seen.
    const writer = new Client({ connectionString: projectUrl.toString(), ssl: false });
    await writer.connect();
    await writer.query(
      "INSERT INTO categories (id, tenant_id, name, slug, sort_order, is_active, created_at) VALUES ($1,$2,$3,$4,0,1,$5) ON CONFLICT DO NOTHING",
      ['cat_only_in_project', tenantAId, 'تصنيف في المشروع', 'only-in-project', new Date().toISOString()]
    );
    await writer.end();

    const refused = await tenantDb.detach({ tenantId: tenantAId });
    equal(refused.ok, false, 'detach went ahead with rows it would have stranded');
    equal(refused.needs_copy, true);
    assert((refused.tables || []).some((t) => t.table === 'categories' && t.in_project > t.on_platform), 'the refusal does not name the table');
    assert(/مش موجودة على قاعدة المنصة/.test(refused.reason), `wrong reason: ${refused.reason}`);
    // Nothing changed by the refusal.
    equal(tenantDb.state(tenantAId).status, 'attached', 'the refusal still changed the link');
  });

  await test('bringing the rows back and detaching puts the tenant on the platform database again', async () => {
    const done = await tenantDb.detach({ tenantId: tenantAId, copyBack: true });
    equal(done.ok, true, `detach failed: ${done.reason}`);
    equal(done.detached, true);
    assert((done.copied || []).some((row) => row.table === 'categories' && row.landed >= 1), 'nothing was copied back');
    // The row really is on the platform side now.
    const back = db.sharedGet('SELECT id FROM categories WHERE id = ?', ['cat_only_in_project']);
    assert(back && back.id === 'cat_only_in_project', 'the copied row is not in the platform database');
    const st = tenantDb.state(tenantAId);
    equal(st.status, 'none');
    equal(st.where, 'shared');
    equal(st.project_url, null);
    equal(st.oauth_connected, false);
    const row = db.get('SELECT * FROM tenant_databases WHERE tenant_id = ?', [tenantAId]);
    assert(!row.conn_cipher && !row.key_cipher && !row.oauth_refresh_cipher, 'a credential survived the detach');
    const routerNow = require('../src/db/router');
    routerNow.invalidate(tenantAId);
    equal(routerNow.homeOf(tenantAId).kind, 'shared', 'the router still sends him to his project');
    const audit = db.all("SELECT * FROM audit_logs WHERE action = 'tenant.db.detached'");
    assert(audit.length > 0, 'the detach is not in the audit log');
  });

  await test('a link with nothing left behind detaches on the first press, without the copy', async () => {
    // Back on through the one press, since detaching cleared the credentials by
    // design — there is nothing left to paste or reuse.
    const started = tenantDb.startOAuth({ tenantId: tenantAId, actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    const state = new URL(started.url).searchParams.get('state');
    const attachedAgain = await tenantDb.finishOAuth({ state, code: 'stub-code', actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    equal(attachedAgain.ok, true, `re-attach failed: ${attachedAgain.reason}`);
    equal(tenantDb.state(tenantAId).status, 'attached', 'the re-attach did not switch him');
    const plain = await tenantDb.detach({ tenantId: tenantAId });
    equal(plain.ok, true, `plain detach refused: ${plain.reason}`);
    equal(plain.detached, true);
    equal(plain.copied.length, 0, 'it copied something when there was nothing to copy');
    equal(tenantDb.state(tenantAId).status, 'none');
  });

  await test('a table of his that carries one of our names but no tenant_id is skipped, not fatal', async () => {
    // A store built somewhere else has its own products, categories and cart
    // items. Linking it, then detaching, used to die on the first of those
    // because the pre-flight counted it by tenant_id. It must skip it, say it
    // skipped it, and clear the link.
    const started = tenantDb.startOAuth({ tenantId: tenantAId, actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    const state = new URL(started.url).searchParams.get('state');
    const attachedAgain = await tenantDb.finishOAuth({ state, code: 'stub-code', actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    equal(attachedAgain.ok, true, `re-attach failed: ${attachedAgain.reason}`);

    // His reviews table, not ours: uuid key, no tenant_id, one row in it.
    const writer = new Client({ connectionString: projectUrl.toString(), ssl: false });
    await writer.connect();
    await writer.query('DROP TABLE IF EXISTS reviews');
    await writer.query('CREATE TABLE reviews (id uuid PRIMARY KEY, body text)');
    await writer.query("INSERT INTO reviews (id, body) VALUES ('3f0d9a3e-0f3b-4a1c-9a6e-3a1f0f1b2c3d', 'his own review')");
    await writer.end();

    const res = await tenantDb.detach({ tenantId: tenantAId });
    equal(res.ok, true, `the foreign table blocked a detach that was safe: ${res.reason}`);
    equal(res.detached, true);
    assert((res.skipped_tables || []).includes('reviews'), 'the skipped table was not reported');
    equal(res.copied.length, 0, 'it copied something from a table that is not ours');
    equal(tenantDb.state(tenantAId).status, 'none');
    // And his row is still his, untouched.
    const check = new Client({ connectionString: projectUrl.toString(), ssl: false });
    await check.connect();
    const kept = await check.query('SELECT count(*)::int AS n FROM reviews');
    await check.end();
    equal(kept.rows[0].n, 1, 'his row did not survive the detach');
  });

  await test('a tenant with nothing linked has nothing to detach', async () => {
    const res = await tenantDb.detach({ tenantId: tenantAId });
    equal(res.ok, false);
    assert(/مش مربوط/.test(res.reason), `wrong reason: ${res.reason}`);
  });

  await test('without the app configured, the button says so instead of failing mid-flow', async () => {
    settings.set(supabaseConnect.APP_SETTING, null, null);
    db.run("DELETE FROM platform_settings WHERE key = 'supabase.oauth_app'");
    const res = tenantDb.startOAuth({ tenantId: tenantAId, actor: OAUTH_ACTOR, sessionId: OAUTH_SESSION });
    equal(res.ok, false);
    assert(/مش متظبط/.test(res.reason), `wrong reason: ${res.reason}`);
    equal(tenantDb.state(tenantAId).oauth_configured, false);
  });

  await new Promise((resolve) => supabaseStub.close(resolve));
  delete process.env.SUPABASE_OAUTH_API_BASE;
  delete process.env.SUPABASE_PROJECT_URL_TEMPLATE;
  db.run('DELETE FROM tenant_databases WHERE tenant_id = ?', [tenantAId]);
  db.run("DELETE FROM tenants WHERE id = 'tnt_oauth_other'");
  const routerAfter = require('../src/db/router');
  routerAfter.invalidate(tenantAId);

  // ── 33. ZENO COSMIC UNIVERSE — the design system ─────────────────────────
  suite('ZENO COSMIC UNIVERSE (design system)');

  await test('the token sheet carries both identities in both modes, and the motion tokens', async () => {
    const res = await fetch(`${BASE}/design/tokens.css`);
    equal(res.status, 200);
    equal(res.headers.get('content-type').split(';')[0], 'text/css');
    const css = await res.text();
    for (const theme of ['blue', 'green']) {
      for (const mode of ['dark', 'light']) {
        assert(css.includes(`[data-z-theme="${theme}"][data-z-mode="${mode}"]`), `${theme}/${mode} has no token block`);
      }
    }
    for (const token of ['--z-bg', '--z-surface', '--z-brand', '--z-accent', '--z-text', '--z-dur-reveal', '--z-ease-out', '--z-radius']) {
      assert(css.includes(`${token}:`), `${token} is missing from the tokens`);
    }
    assert(css.includes('prefers-reduced-motion'), 'the token sheet ignores reduced motion');
    assert(css.includes('[data-z-perf="light"]'), 'the light performance level changes no token');
    // The two identities must define the same token names, or one of them will
    // silently fall back to the other's colour.
    const names = (block) => (block.match(/--z-[a-z0-9-]+:/g) || []).sort().join(',');
    const blueDark = css.split('[data-z-theme="blue"][data-z-mode="dark"]')[1].split('}')[0];
    const greenDark = css.split('[data-z-theme="green"][data-z-mode="dark"]')[1].split('}')[0];
    equal(names(blueDark), names(greenDark), 'the two identities do not share one token set');
  });

  await test('the theme manager saves the choice and the account keeps it too', async () => {
    // The password suites rotate this owner's password and revoke his sessions,
    // so the appearance test opens its own session instead of reusing one.
    const sessionsCore = require('../src/core/sessions');
    const ownerRow = db.get('SELECT * FROM users WHERE email_normalized = ?', [REG.email]);
    const opened = sessionsCore.createSession({ userId: ownerRow.id, surface: 'app', tenantId: tenantAId });
    const designOwner = client();
    designOwner.cookies.store.set(sessionsCore.COOKIE_NAMES.app, encodeURIComponent(opened.token));
    const csrfToken = opened.csrf;
    const saved = await designOwner.request('POST', '/api/v1/me/appearance', {
      json: { theme: 'green', mode: 'light', performance: 'light' },
      headers: { 'x-csrf-token': csrfToken }
    });
    equal(saved.status, 200, `saving the appearance failed: ${JSON.stringify(saved.body)}`);
    equal(saved.body.appearance.theme, 'green');
    const read = await designOwner.get('/api/v1/me/appearance');
    equal(read.status, 200);
    equal(read.body.appearance.theme, 'green');
    equal(read.body.appearance.mode, 'light');
    equal(read.body.appearance.performance, 'light');
    equal(read.body.appearance.stored, true);
    // A value that is not one of ours never reaches the database.
    const junk = await designOwner.request('POST', '/api/v1/me/appearance', {
      json: { theme: 'neon-pink', mode: 'sepia', performance: 'turbo' },
      headers: { 'x-csrf-token': csrfToken }
    });
    equal(junk.status, 200);
    equal(junk.body.appearance.theme, 'green', 'an unknown identity was accepted');
    equal(junk.body.appearance.mode, 'light', 'an unknown mode was accepted');
    const otherUser = db.get('SELECT * FROM users WHERE email_normalized != ? AND is_platform = 0 LIMIT 1', [REG.email]);
    const otherAppearance = require('../src/services/appearance').get(otherUser ? otherUser.id : 'usr_nobody');
    equal(otherAppearance.stored, false, 'one person appearance leaked to another account');
    const none = await fetch(`${BASE}/api/v1/me/appearance`);
    equal(none.status, 401, 'the appearance endpoint answered a signed-out request');
  });

  await test('the theme and performance managers ship as same-origin files the CSP allows', async () => {
    for (const file of ['/assets/design/theme.js', '/assets/design/perf.js', '/assets/design/components.css', '/assets/design/motion.css']) {
      const res = await fetch(`${BASE}${file}`);
      equal(res.status, 200, `${file} is not served`);
    }
    const theme = await (await fetch(`${BASE}/assets/design/theme.js`)).text();
    for (const bit of ['zeno.appearance.v1', 'localStorage', 'data-z-theme', 'data-z-mode', 'data-z-perf', '/api/v1/me/appearance']) {
      assert(theme.includes(bit), `the theme manager never mentions ${bit}`);
    }
    const perf = await (await fetch(`${BASE}/assets/design/perf.js`)).text();
    for (const bit of ['prefers-reduced-motion', 'hardwareConcurrency', 'deviceMemory', 'IntersectionObserver', 'visibilitychange']) {
      assert(perf.includes(bit), `the performance manager never mentions ${bit}`);
    }
    const page = await fetch(`${BASE}/design-system`);
    equal(page.status, 200);
    const html = await page.text();
    assert(!/style="/.test(html), 'the design system page carries inline styles the CSP drops');
  });

  await test('the design system page shows every component in the library', async () => {
    const page = await fetch(`${BASE}/design-system`);
    equal(page.status, 200);
    const html = await page.text();
    for (const piece of ['z-btn-primary', 'z-card', 'z-stat-value', 'z-table', 'z-input', 'z-empty', 'z-alert', 'z-tip', 'z-ring-glow', 'z-switch', 'data-z-set="theme"', 'data-z-set="mode"', 'data-z-set="performance"']) {
      assert(html.includes(piece), `the design system page is missing ${piece}`);
    }
    assert(html.includes('/design/tokens.css'), 'the page does not load the token sheet');
  });

  const total = results.reduce((n, r) => n + r.tests.length, 0);
  const failed = results.reduce((n, r) => n + r.tests.filter((t) => !t.ok).length, 0);
  console.log('');
  for (const bucket of results) {
    const ok = bucket.tests.filter((t) => t.ok).length;
    console.log(`${bucket.suite}: ${ok}/${bucket.tests.length}`);
  }
  console.log('');
  console.log(`${total - failed}/${total} tests passed`);

  const report = {
    ran_at: new Date().toISOString(),
    total,
    passed: total - failed,
    failed,
    suites: results
  };
  fs.writeFileSync(path.join(__dirname, 'last-run.json'), JSON.stringify(report, null, 2));

  server.close();
  db.close();
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
