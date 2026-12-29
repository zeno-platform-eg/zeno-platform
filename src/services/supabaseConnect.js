'use strict';
/**
 * Supabase's side of the one-click connect.
 *
 * Supabase publishes an OAuth 2.0 flow over its Management API for integrations
 * like this one (supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration):
 * the Founder approves ZENO once, ZENO gets an access token and a refresh token
 * scoped to the project he picked, and with them it can read that project's
 * keys, run SQL inside it, and hand the tenant's data to the same attach the
 * manual path already uses.
 *
 * Three rules hold here:
 *   · the client id and secret are the platform's, stored once in Control and
 *     encrypted with the same helper every other key uses. Nothing here ever
 *     returns the secret;
 *   · every call takes a fetch implementation, so the whole flow can be driven
 *     against a stub that answers the way Supabase does;
 *   · a project's own values are derived, never guessed: the project URL comes
 *     from the project ref, the service key comes from the project's keys, and
 *     the connection string comes from a role ZENO creates for itself inside
 *     the project, so no password of his is ever touched.
 */
const crypto = require('node:crypto');
const settings = require('./settings');
const secrets = require('../core/secrets');

/** Where the app's own credentials live. One row, one app. */
const APP_SETTING = 'supabase.oauth_app';
const DEFAULT_API_BASE = 'https://api.supabase.com';

/** The role ZENO connects to a tenant project as. Not the project's owner. */
const RUNTIME_ROLE = 'zeno_app';

function apiBase() {
  return String(process.env.SUPABASE_OAUTH_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, '');
}

function authorizeEndpoint() {
  return `${apiBase()}/v1/oauth/authorize`;
}

function tokenEndpoint() {
  return `${apiBase()}/v1/oauth/token`;
}

/**
 * A project's public URL. Supabase's own shape is https://<ref>.supabase.co;
 * the test suite points this at its stub so the whole flow can run locally.
 */
function projectUrlFor(ref) {
  const template = String(process.env.SUPABASE_PROJECT_URL_TEMPLATE || 'https://{ref}.supabase.co');
  return template.replace('{ref}', String(ref)).replace(/\/+$/, '');
}

/** A PKCE pair. The verifier never leaves this process until the token call. */
function pkce() {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

/** The URL the Founder is sent to: he approves, and Supabase sends him back. */
function authorizeUrl({ clientId, redirectUri, state, codeChallenge }) {
  const url = new URL(authorizeEndpoint());
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

/** The app as stored. The secret is decrypted here and nowhere else. */
function app() {
  const stored = settings.get(APP_SETTING, null);
  if (!stored || !stored.client_id || !stored.secret_cipher) return null;
  const secret = secrets.decrypt(stored.secret_cipher);
  if (!secret) return null;
  return { clientId: String(stored.client_id), clientSecret: secret };
}

/** What Control may know about the app: that it is set, and its id. */
function appStatus() {
  const stored = settings.get(APP_SETTING, null) || {};
  return {
    configured: Boolean(stored.client_id && stored.secret_cipher),
    client_id: stored.client_id || null,
    secret_set: secrets.isSet(stored.secret_cipher),
    set_at: stored.set_at || null
  };
}

/** Store the app's credentials once. The secret goes in encrypted, always. */
function saveApp({ clientId, clientSecret, actorId = null }) {
  const id = String(clientId || '').trim();
  const secret = String(clientSecret || '').trim();
  if (!/^[A-Za-z0-9._-]{8,128}$/.test(id)) return { ok: false, reason: 'معرّف التطبيق (Client ID) مش بالشكل الصح' };
  const previous = settings.get(APP_SETTING, null) || {};
  // An empty secret on a form that already has one keeps the stored one: the
  // screen never shows a secret back, so a blank box cannot mean "erase it".
  let cipher = previous.secret_cipher || null;
  if (secret) {
    if (secret.length < 20) return { ok: false, reason: 'سر التطبيق (Client Secret) قصير جدًا' };
    cipher = secrets.encrypt(secret);
  }
  if (!secrets.isSet(cipher)) return { ok: false, reason: 'سر التطبيق (Client Secret) مطلوب أول مرة' };
  settings.set(
    APP_SETTING,
    {
      client_id: id,
      secret_cipher: cipher,
      set_at: new Date().toISOString(),
      set_by: actorId
    },
    actorId
  );
  return { ok: true, replaced: Boolean(previous.client_id), secret_replaced: Boolean(secret) };
}

async function readJson(res) {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch (err) {
    return null;
  }
}

/** Trade the code Supabase sent back for a token pair. */
async function exchangeCode({ code, codeVerifier, redirectUri, fetchImpl = null }) {
  const current = app();
  if (!current) return { ok: false, reason: 'تطبيق Supabase OAuth مش متظبط في إعدادات المنصة' };
  const doFetch = fetchImpl || globalThis.fetch;
  const basic = Buffer.from(`${current.clientId}:${current.clientSecret}`).toString('base64');
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: String(code || ''),
    redirect_uri: redirectUri,
    code_verifier: codeVerifier
  });
  let res;
  try {
    res = await doFetch(tokenEndpoint(), {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        authorization: `Basic ${basic}`
      },
      body: body.toString()
    });
  } catch (err) {
    return { ok: false, reason: `تعذر الوصول لـ Supabase: ${err.message}` };
  }
  const json = await readJson(res);
  if (!res.ok || !json || !json.access_token) {
    const detail = (json && (json.error_description || json.error || json.message)) || '';
    return { ok: false, reason: `Supabase رفض تبادل الكود (${res.status})${detail ? `: ${detail}` : ''}` };
  }
  return {
    ok: true,
    accessToken: json.access_token,
    refreshToken: json.refresh_token || null,
    expiresIn: Number(json.expires_in) || 3600,
    scope: json.scope || null
  };
}

/** A new access token from the refresh token, when the old one has aged out. */
async function refreshAccess({ refreshToken, fetchImpl = null }) {
  const current = app();
  if (!current) return { ok: false, reason: 'تطبيق Supabase OAuth مش متظبط في إعدادات المنصة' };
  if (!refreshToken) return { ok: false, reason: 'مفيش تصريح محفوظ' };
  const doFetch = fetchImpl || globalThis.fetch;
  const basic = Buffer.from(`${current.clientId}:${current.clientSecret}`).toString('base64');
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: String(refreshToken) });
  let res;
  try {
    res = await doFetch(tokenEndpoint(), {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        authorization: `Basic ${basic}`
      },
      body: body.toString()
    });
  } catch (err) {
    return { ok: false, reason: `تعذر الوصول لـ Supabase: ${err.message}` };
  }
  const json = await readJson(res);
  if (!res.ok || !json || !json.access_token) {
    return { ok: false, reason: `Supabase رفض تجديد التصريح (${res.status})` };
  }
  return {
    ok: true,
    accessToken: json.access_token,
    refreshToken: json.refresh_token || refreshToken,
    expiresIn: Number(json.expires_in) || 3600
  };
}

async function apiGet(path, accessToken, fetchImpl) {
  const doFetch = fetchImpl || globalThis.fetch;
  let res;
  try {
    res = await doFetch(`${apiBase()}${path}`, {
      headers: { accept: 'application/json', authorization: `Bearer ${accessToken}` }
    });
  } catch (err) {
    return { ok: false, reason: `تعذر الوصول لـ Supabase: ${err.message}` };
  }
  const json = await readJson(res);
  if (!res.ok) return { ok: false, status: res.status, reason: `Supabase رد بحالة ${res.status}` };
  return { ok: true, body: json };
}

/**
 * The projects this grant can reach.
 *
 * With the app set to let people choose, Supabase answers with the projects the
 * Founder picked on the consent screen and nothing else, so this list is both
 * the answer and the limit.
 */
async function listProjects(accessToken, fetchImpl = null) {
  const res = await apiGet('/v1/projects', accessToken, fetchImpl);
  if (!res.ok) return { ok: false, reason: res.reason, status: res.status };
  const rows = Array.isArray(res.body) ? res.body : [];
  return {
    ok: true,
    projects: rows.map((row) => ({
      ref: row.ref || row.id,
      name: row.name || row.ref,
      region: row.region || null,
      organization_slug: row.organization_slug || null,
      status: row.status || null,
      database: row.database || null
    }))
  };
}

/** One project's metadata, for the ref the Founder picked from the list. */
async function getProject(ref, accessToken, fetchImpl = null) {
  const listed = await listProjects(accessToken, fetchImpl);
  if (!listed.ok) return listed;
  const found = listed.projects.find((project) => String(project.ref) === String(ref));
  if (!found) return { ok: false, reason: 'المشروع ده مش ضمن اللي اخترته على Supabase' };
  return { ok: true, project: found };
}

/** The project's keys. The service role key is what the manual path asks for. */
async function projectKeys(ref, accessToken, fetchImpl = null) {
  const res = await apiGet(`/v1/projects/${encodeURIComponent(ref)}/api-keys?reveal=true`, accessToken, fetchImpl);
  if (!res.ok) return { ok: false, reason: res.reason, status: res.status };
  const rows = Array.isArray(res.body) ? res.body : [];
  const pick = (name) => {
    const row = rows.find((item) => String(item.name || '').toLowerCase() === name);
    return row ? row.api_key : null;
  };
  const service = pick('service_role');
  const anon = pick('anon');
  if (!service) return { ok: false, reason: 'المشروع مفيهوش مفتاح service_role ظاهر للتطبيق' };
  return { ok: true, serviceKey: service, anonKey: anon };
}

/** Run one statement inside the project, as its owner. */
async function runSql(ref, accessToken, query, fetchImpl = null) {
  const doFetch = fetchImpl || globalThis.fetch;
  let res;
  try {
    res = await doFetch(`${apiBase()}/v1/projects/${encodeURIComponent(ref)}/database/query`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ query })
    });
  } catch (err) {
    return { ok: false, reason: `تعذر تنفيذ الاستعلام: ${err.message}` };
  }
  const json = await readJson(res);
  if (!res.ok) {
    const detail = (json && (json.message || json.error)) || '';
    return { ok: false, status: res.status, reason: `المشروع رفض الاستعلام (${res.status})${detail ? `: ${detail}` : ''}` };
  }
  return { ok: true, body: json };
}

/**
 * The role ZENO connects as, created inside the tenant's project.
 *
 * The platform's data layer speaks Postgres, and a Postgres connection needs a
 * password. Supabase never hands out the project's own database password, and
 * resetting it would break whatever else the client uses it for, so ZENO makes
 * a role of its own and keeps that password encrypted like every other key.
 */
async function ensureRuntimeRole({ ref, accessToken, password, fetchImpl = null }) {
  const pw = String(password || '');
  if (!/^[A-Za-z0-9]{16,64}$/.test(pw)) return { ok: false, reason: 'كلمة مرور الدور الداخلي مش بالشكل الصح' };
  const sql = `
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${RUNTIME_ROLE}') THEN
    CREATE ROLE ${RUNTIME_ROLE} LOGIN PASSWORD '${pw}';
  ELSE
    ALTER ROLE ${RUNTIME_ROLE} WITH LOGIN PASSWORD '${pw}';
  END IF;
END
$$;
GRANT USAGE, CREATE ON SCHEMA public TO ${RUNTIME_ROLE};
GRANT ALL ON ALL TABLES IN SCHEMA public TO ${RUNTIME_ROLE};
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO ${RUNTIME_ROLE};
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO ${RUNTIME_ROLE};
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO ${RUNTIME_ROLE};`;
  const res = await runSql(ref, accessToken, sql, fetchImpl);
  if (!res.ok) return { ok: false, reason: res.reason };
  return { ok: true, role: RUNTIME_ROLE };
}

/** The connection string for that role, built from the project's own host. */
/**
 * The pooler Supabase runs in front of the project.
 *
 * A project's own database host is IPv6-only now, and a container without an
 * IPv6 route cannot reach it at all. Supabase's answer is Supavisor, which is
 * reachable over IPv4 and speaks the same protocol; the project reports its
 * pooler host and port here, and the role ZENO made signs in as
 * `<role>.<ref>` through it.
 */
async function poolerConfig(ref, accessToken, fetchImpl = null) {
  const res = await apiGet(`/v1/projects/${encodeURIComponent(ref)}/config/database/pooler`, accessToken, fetchImpl);
  if (!res.ok || !res.body) return { ok: false };
  // The endpoint answers with a list — one entry per pooler the project runs.
  // Session mode is the one that keeps a transaction whole, so it wins when it
  // is there; transaction mode is the fallback.
  const rows = (Array.isArray(res.body) ? res.body : [res.body]).filter((row) => row && row.db_host);
  if (!rows.length) return { ok: false };
  const session = rows.find((row) => String(row.pool_mode || '').toLowerCase() === 'session' || Number(row.db_port) === 5432);
  const picked = session || rows[0];
  return {
    ok: true,
    host: picked.db_host,
    port: Number(picked.db_port) || 5432,
    database: picked.db_name || 'postgres',
    mode: picked.pool_mode || null
  };
}

/**
 * The host to actually connect to.
 *
 * A Supabase project's own host resolves to an IPv6 address as well as an IPv4
 * one, and a container that has no IPv6 route fails outright on the first
 * address it is handed — the failure reads ENETUNREACH against a 2a05:… address,
 * which says nothing about the real cause. So the IPv4 address is resolved here
 * and used directly. When that cannot be resolved the host is left alone, and
 * the connection error is the honest one.
 */
async function connectHost(host) {
  if (/^[0-9.]+$/.test(String(host)) || /^[0-9a-f:]+$/i.test(String(host)) && String(host).includes(':')) return host;
  try {
    const dns = require('node:dns').promises;
    const found = await dns.lookup(String(host), { family: 4 });
    return found && found.address ? found.address : host;
  } catch (err) {
    return host;
  }
}

async function connectionStringFor({ ref, project, password, user = RUNTIME_ROLE, database = null, pooler = null }) {
  const name = database || (project && project.database && project.database.db_name) || 'postgres';
  if (pooler && pooler.ok && pooler.host) {
    // Through Supavisor the user is the role, qualified with the project ref.
    return `postgresql://${encodeURIComponent(`${user}.${ref}`)}:${encodeURIComponent(password)}@${pooler.host}:${pooler.port}/${pooler.database || name}`;
  }
  const rawHost = (project && project.database && project.database.host) || `db.${ref}.supabase.co`;
  const host = await connectHost(rawHost);
  const port = Number((project && project.database && project.database.port) || 5432);
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${name}`;
}

/** A password for the runtime role: hex only, so no quoting can go wrong. */
function runtimePassword() {
  return crypto.randomBytes(24).toString('hex');
}

module.exports = {
  APP_SETTING,
  RUNTIME_ROLE,
  apiBase,
  authorizeEndpoint,
  tokenEndpoint,
  projectUrlFor,
  pkce,
  authorizeUrl,
  app,
  appStatus,
  saveApp,
  exchangeCode,
  refreshAccess,
  listProjects,
  getProject,
  projectKeys,
  runSql,
  ensureRuntimeRole,
  poolerConfig,
  connectionStringFor,
  runtimePassword
};
