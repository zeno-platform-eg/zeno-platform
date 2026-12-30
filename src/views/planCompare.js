'use strict';
/**
 * The difference between two packages, read from plan_features.
 *
 * The rows are not chosen by hand: a row appears when the two packages actually
 * differ on that allowance, so a store comparison shows its ceilings (products,
 * monthly orders, storage, images, categories, users) and a shipping comparison
 * shows what Pro opens for shipping. A row that reads the same in both columns
 * is noise and is never drawn.
 */

// Ceilings first, in the order a person weighs them; anything else follows.
const PREFERRED = [
  'users',
  'products',
  'monthly_orders',
  'storage_gb',
  'store_images',
  'categories',
  'delivery_agents',
  'territories',
  'cod_settlements',
  'merchant_settlements',
  'support_priority'
];

// A text allowance is a word the customer reads, not the code stored in the row.
const TEXT_WORDS = {
  standard: { ar: 'عادي', en: 'Standard' },
  priority: { ar: 'أولوية', en: 'Priority' },
  basic: { ar: 'أساسي', en: 'Basic' },
  advanced: { ar: 'متقدم', en: 'Advanced' }
};

const UNIT_WORDS = {
  storage_gb: { ar: 'جيجا', en: 'GB' }
};

/** Which family a plan's system belongs to: the business tiers share one. */
function familyOf(system) {
  return ['business', 'business_pro', 'enterprise'].includes(system) ? 'business' : system;
}

/** The two tiers of a system, cheapest first. */
function tiersFor(plans, system) {
  return plans
    .filter((p) => familyOf(p.system) === familyOf(system))
    .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
    .slice(0, 2);
}

function featureOf(plan, key) {
  return (plan.features || []).find((f) => f.feature_key === key);
}

/** What one package gives for one allowance, in the reader's words. */
function valueOf(feature, locale, key) {
  if (!feature || !feature.enabled) return { text: locale === 'en' ? 'Not in this plan' : 'مش في الباقة', enabled: false };
  if (feature.unit === 'bool') return { text: locale === 'en' ? 'Included' : 'متاح', enabled: true };
  if (feature.limit_value === null || feature.limit_value === undefined || feature.limit_value === '') {
    return { text: locale === 'en' ? 'Open' : 'مفتوح', enabled: true };
  }
  const raw = String(feature.limit_value);
  if (feature.unit === 'text') {
    const word = TEXT_WORDS[raw.toLowerCase()];
    return { text: word ? word[locale] || word.ar : raw, enabled: true };
  }
  const unit = UNIT_WORDS[key];
  return { text: unit ? `${raw} ${unit[locale] || unit.ar}` : raw, enabled: true };
}

/** The rows where these two packages differ, in a stable reading order. */
function rowsFor(first, second, locale) {
  const keys = new Set();
  for (const plan of [first, second]) for (const f of plan.features || []) keys.add(f.feature_key);
  const rows = [];
  for (const key of keys) {
    const a = featureOf(first, key);
    const b = featureOf(second, key);
    const va = valueOf(a, locale, key);
    const vb = valueOf(b, locale, key);
    if (va.text === vb.text) continue; // the same answer twice is not a comparison
    const label = (b && (locale === 'en' ? b.name_en : b.name_ar)) || (a && (locale === 'en' ? a.name_en : a.name_ar)) || key;
    const rank = PREFERRED.indexOf(key);
    rows.push({ key, label, first: va, second: vb, rank: rank === -1 ? PREFERRED.length : rank });
  }
  rows.sort((x, y) => (x.rank !== y.rank ? x.rank - y.rank : x.label.localeCompare(y.label, 'ar')));
  return rows;
}

module.exports = { familyOf, tiersFor, rowsFor, valueOf, featureOf };
