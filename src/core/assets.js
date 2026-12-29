'use strict';
/**
 * Asset URLs that change when the bytes change.
 *
 * A stylesheet served at a fixed URL with a max-age is stale for as long as the
 * cache says, and a stale stylesheet against new HTML looks exactly like a fix
 * that never shipped. Every /assets/ reference is stamped with a short hash of
 * the file's own bytes, so a changed file gets a new URL and an unchanged one
 * keeps its long cache. The HTML carrying the URLs is never cached.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DIR = path.join(__dirname, '..', 'public');
const hashes = new Map();

/** The short hash of one file in public/, or '' when it is not there. */
function hashOf(file) {
  const clean = String(file || '').replace(/^\/assets\//, '').split('?')[0].split('#')[0];
  if (hashes.has(clean)) return hashes.get(clean);
  let hash = '';
  try {
    hash = crypto.createHash('sha1').update(fs.readFileSync(path.join(DIR, clean))).digest('hex').slice(0, 10);
  } catch (err) {
    hash = '';
  }
  hashes.set(clean, hash);
  return hash;
}

/** /assets/styles.css -> /assets/styles.css?v=1a2b3c4d5e */
function url(name) {
  const clean = String(name || '').replace(/^\/assets\//, '');
  const hash = hashOf(clean);
  return hash ? `/assets/${clean}?v=${hash}` : `/assets/${clean}`;
}

/** True when the version in the URL is the file's current one. */
function current(file, version) {
  const hash = hashOf(file);
  return Boolean(hash) && String(version || '') === hash;
}

/** Stamp every /assets/ reference in a page with its own file's hash. */
function stampHtml(html) {
  return String(html).replace(/\/assets\/([A-Za-z0-9._-]+)(?!\?v=)/g, (whole, file) => url(file));
}

module.exports = { url, hashOf, current, stampHtml };
