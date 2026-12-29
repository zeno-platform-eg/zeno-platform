'use strict';
/**
 * A tenant's addresses, written once.
 *
 * The storefront's sign-in entry, the tenant 404, the guard that sends an
 * anonymous visitor to sign in, the sign-in form's own action and the copyable
 * link on the Control tenant page all read the path from here, so the link the
 * platform owner hands to a client and the door the client's own shop shows can
 * never drift apart.
 *
 * The address is the tenant's slug, never its id: the slug is the part the client
 * reads out loud and types. The workspace lives at /<slug>/app and the shipping
 * system at /<slug>/ship, each with its own /login. The storefront is a different
 * surface: /s/<slug>, which is the shop the client's customers buy from and has no
 * sign-in of its own.
 *
 * The name is tenant-paths because src/core/paths.js already means the upload
 * directory on this tree.
 */
function cleanSlug(slug) {
  return encodeURIComponent(String(slug || '').trim().toLowerCase());
}

function tenantPath(slug, surface = 'app') {
  return `/${cleanSlug(slug)}/${surface === 'ship' ? 'ship' : 'app'}`;
}

function tenantLoginPath(slug, surface = 'app') {
  return `${tenantPath(slug, surface)}/login`;
}

function storefrontPath(slug) {
  return `/s/${cleanSlug(slug)}`;
}

module.exports = { tenantPath, tenantLoginPath, storefrontPath };
