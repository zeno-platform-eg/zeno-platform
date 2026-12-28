'use strict';
/**
 * The database link, as a provider with an adapter each.
 *
 * Two providers are supported and the rest of the flow is identical either way:
 * a project address and a key are stored, then verified with a real request
 * before anything is believed about it. A provider that is not in this table
 * cannot be selected, so a typo can never become a silent no-op.
 */
const supabase = require('./supabase');
const firebase = require('./firebase');

const ADAPTERS = {
  supabase,
  firebase
};

function get(provider) {
  return ADAPTERS[String(provider || '').toLowerCase()] || null;
}

function list() {
  return Object.values(ADAPTERS).map((a) => ({ provider: a.provider, labelAr: a.labelAr, labelEn: a.labelEn, urlHint: a.urlHint }));
}

module.exports = { get, list, providers: Object.keys(ADAPTERS) };
