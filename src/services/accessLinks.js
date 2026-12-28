'use strict';
/**
 * The address a tenant is handed, by the system they bought.
 *
 * A store customer gets his shop's own address, a shipping company gets the
 * shipping system's address, a seller gets the workspace, and one of the
 * composite plans gets the workspace that holds every system it includes.
 * Nothing here is generic: the link is decided by the system the Founder
 * approved, and the same function builds the link he is shown before he
 * approves and the one stored on the tenant after.
 */
const config = require('../config');

const SYSTEMS = {
  store: { ar: 'المتجر', en: 'Store', path: (slug) => `/s/${slug}` },
  seller: { ar: 'نظام البيع', en: 'Seller', path: (slug) => `/${slug}/app` },
  ship: { ar: 'نظام الشحن', en: 'Ship', path: (slug) => `/${slug}/ship` },
  business: { ar: 'مساحة العمل — كل الأنظمة', en: 'Workspace — every system', path: (slug) => `/${slug}/app` },
  business_pro: { ar: 'مساحة العمل — كل الأنظمة', en: 'Workspace — every system', path: (slug) => `/${slug}/app` },
  enterprise: { ar: 'مساحة العمل — كل الأنظمة', en: 'Workspace — every system', path: (slug) => `/${slug}/app` }
};

/** The family a plan belongs to: the composite plans are one family. */
function family(system) {
  const key = String(system || '').trim();
  if (key === 'business' || key === 'business_pro' || key === 'enterprise') return 'business';
  return SYSTEMS[key] ? key : '';
}

function forSystem({ slug, system }) {
  const key = SYSTEMS[system] ? system : 'business';
  const path = SYSTEMS[key].path(slug);
  return {
    system: key,
    path,
    url: `${String(config.publicBaseUrl || '').replace(/\/$/, '')}${path}`,
    labelAr: SYSTEMS[key].ar,
    labelEn: SYSTEMS[key].en
  };
}

/** Every address this tenant could be handed, for the approval screen. */
function optionsForSlug(slug) {
  return ['store', 'seller', 'ship', 'business'].map((key) => ({ key, ...forSystem({ slug, system: key }) }));
}

module.exports = { SYSTEMS, family, forSystem, optionsForSlug };
