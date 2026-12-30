'use strict';
/**
 * Internal API client.
 *
 * Page routes never touch the database or the services directly: they call
 * /api/v1 over loopback with the caller's own session cookie, so every screen
 * passes exactly the same authentication, permission and tenant-isolation checks
 * as an external API consumer. Set-Cookie headers from the API are relayed back
 * to the browser so sign-in and sign-out work through the API.
 */
const assertions = require('./requestAssertion');
const sessions = require('./sessions');

let baseUrl = null;

function setBaseUrl(url) {
  baseUrl = String(url).replace(/\/$/, '');
}

function getBaseUrl() {
  if (!baseUrl) throw new Error('Internal API base URL is not configured');
  return baseUrl;
}

function forwardCookies(apiResponse, res) {
  const raw = apiResponse.headers && apiResponse.headers.getSetCookie ? apiResponse.headers.getSetCookie() : [];
  for (const cookie of raw) res.append('Set-Cookie', cookie);
}

async function call(req, method, path, { query = null, body = null, idempotencyKey = null, csrf = true } = {}) {
  const url = new URL(getBaseUrl() + path);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }
  }
  const headers = { accept: 'application/json' };
  // Which surface is asking. A page controller knows; an outside consumer does
  // not send it and keeps the API's own order.
  if (req && req.pageSurface) headers['x-zeno-surface'] = String(req.pageSurface);
  if (req && req.headers && req.headers.cookie) headers.cookie = req.headers.cookie;
  // The page has already resolved the session; hand its own calls the signed
  // answer so they do not read the same rows again. Minted once per request.
  const assertion = assertionFor(req);
  if (assertion) headers[assertions.HEADER] = assertion;
  if (csrf && req && req.session && req.session.csrfToken) headers['x-csrf-token'] = req.session.csrfToken;
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  let payload;
  if (body !== null) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const response = await fetch(url, { method, headers, body: payload, redirect: 'manual' });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (_) {
    json = null;
  }
  return { status: response.status, body: json, text, headers: response.headers };
}

const minted = new WeakMap();

/** The signed identity for this page request, minted once, or null. */
function assertionFor(req) {
  if (!req || !req.session || !req.user) return null;
  if (minted.has(req)) return minted.get(req);
  const cookies = sessions.parseCookies(req.headers && req.headers.cookie);
  const token = cookies[sessions.COOKIE_NAMES[req.session.surface || req.surface]];
  const value = token
    ? assertions.mint(
        {
          surface: req.session.surface || req.surface,
          session: req.session,
          user: req.user,
          tenant: req.tenant || null,
          membership: req.membership || null,
          courier: req.courier || null
        },
        token
      )
    : null;
  minted.set(req, value);
  return value;
}

const get = (req, path, options) => call(req, 'GET', path, options);
const post = (req, path, body, options = {}) => call(req, 'POST', path, { ...options, body });
const put = (req, path, body, options = {}) => call(req, 'PUT', path, { ...options, body });

module.exports = { setBaseUrl, getBaseUrl, call, get, post, put, forwardCookies };
