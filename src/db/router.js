'use strict';
/**
 * Where a merchant's data lives.
 *
 * One question, answered in one place: given a tenant, which database holds his
 * trading data. Today every tenant answers "the shared database". A tenant with
 * a linked, verified project answers with that project, and the services that
 * need his data ask here instead of assuming.
 *
 * This is the first step of the split and it deliberately changes no query: it
 * reports the truth about where a tenant runs so the layers above can start
 * asking, and so Control can show it.
 */
const db = require('./index');

/** 'shared' until a project is linked and verified; 'own' after that. */
function homeOf(tenantId) {
  const row = db.get(
    'SELECT provider, project_url, status, schema_version, last_checked_at FROM tenant_databases WHERE tenant_id = ?',
    [tenantId]
  );
  if (!row || row.provider === 'shared' || !row.project_url || row.status !== 'verified') {
    return { kind: 'shared', tenantId, provider: 'shared', projectUrl: null, schemaVersion: 0, reason: row ? row.status : 'not_linked' };
  }
  return {
    kind: 'own',
    tenantId,
    provider: row.provider,
    projectUrl: row.project_url,
    schemaVersion: Number(row.schema_version) || 0,
    lastCheckedAt: row.last_checked_at || null,
    reason: 'verified'
  };
}

/** True when this tenant's trading data must be read from his own project. */
function isSeparate(tenantId) {
  return homeOf(tenantId).kind === 'own';
}

module.exports = { homeOf, isSeparate };
