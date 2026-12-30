'use strict';
/**
 * ZENO Store (Phase 4).
 *
 * One independent storefront per tenant, reached by its own slug. Every read and
 * write is scoped to a tenant id: the storefront resolves the tenant from the
 * slug, the admin resolves it from the session. Stock is decremented inside the
 * order transaction, so two simultaneous orders cannot oversell the same unit.
 */
const db = require('../db');
const security = require('../core/security');
const validate = require('../core/validate');
const notifications = require('./notifications');
const tenants = require('./tenants');

/**
 * A stored image reference: either a path on this host ("/assets/uploads/...")
 * or an absolute http(s) URL. Anything else is dropped rather than rendered,
 * so a paste of "javascript:" can never reach an <img src>.
 */
function mediaUrl(value) {
  const clean = validate.text(value, { max: 400 });
  if (!clean) return null;
  if (/^\/assets\/uploads\/[A-Za-z0-9_\-./]+$/.test(clean)) return clean;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(clean)) return clean;
  return null;
}

/**
 * A switch that arrives from a form as a string.
 *
 * "0" is truthy in JavaScript, so `data.cod_enabled ? 1 : 0` turned the
 * merchant's "off" into "on" and the screen still said it saved: the store
 * stayed published, cash on delivery stayed on. Every spelling a form can send
 * for off is handled here, and anything unrecognised keeps the stored value.
 */
function flag(value, current) {
  if (value === undefined || value === null || value === '') return current;
  if (value === true || value === 1) return 1;
  if (value === false || value === 0) return 0;
  const text = String(value).trim().toLowerCase();
  if (['1', 'true', 'on', 'yes', 'enabled'].includes(text)) return 1;
  if (['0', 'false', 'off', 'no', 'disabled'].includes(text)) return 0;
  return current;
}

// ── Store settings ─────────────────────────────────────────────────────────
function getSettings(tenantId) {
  return db.get('SELECT * FROM store_settings WHERE tenant_id = ?', [tenantId]);
}

function ensureStore(tenantId) {
  const existing = getSettings(tenantId);
  if (existing) return existing;
  const tenant = tenants.get(tenantId);
  if (!tenant) throw new Error('Tenant not found');
  const branding = tenants.branding(tenantId) || {};
  // Arabic store names slugify to nothing useful, and an old workspace slug of
  // "tenant" is not a usable public address, so fall back to a short token.
  let slug = validate.slugify(tenant.name);
  if (!slug || slug === 'tenant' || slug.length < 3) slug = '';
  if (!slug && tenant.slug && tenant.slug !== 'tenant') slug = tenant.slug;
  if (!slug) slug = `shop-${security.randomToken(3).replace(/[^a-z0-9]/gi, '').slice(0, 5).toLowerCase()}`;
  let candidate = slug;
  let i = 1;
  while (db.get('SELECT 1 AS x FROM store_settings WHERE slug = ?', [candidate])) {
    i += 1;
    candidate = `${slug}-${i}`;
  }
  db.run(
    `INSERT INTO store_settings (tenant_id, store_name, slug, tagline, contact_email, contact_phone, address,
       theme_primary, theme_accent, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tenantId,
      tenant.name,
      candidate,
      null,
      branding.contact_email || null,
      branding.contact_phone || null,
      branding.address || null,
      branding.color_primary || '#0F2A47',
      branding.color_secondary || '#2563EB',
      new Date().toISOString()
    ]
  );
  return getSettings(tenantId);
}

function updateSettings({ tenantId, data, actor, req }) {
  const current = ensureStore(tenantId);
  const slug = data.slug ? validate.slugify(data.slug) : current.slug;
  if (slug !== current.slug) {
    if (!slug || slug.length < 2) throw new Error('Invalid store address');
    if (db.get('SELECT 1 AS x FROM store_settings WHERE slug = ? AND tenant_id <> ?', [slug, tenantId])) {
      throw new Error('That store address is already taken');
    }
  }
  const now = new Date().toISOString();
  db.run(
    `UPDATE store_settings SET store_name = ?, slug = ?, tagline = ?, about = ?, contact_email = ?, contact_phone = ?,
       address = ?, shipping_fee = ?, free_shipping_over = ?, cod_enabled = ?, is_published = ?, theme_primary = ?,
       theme_accent = ?, return_policy = ?, privacy_policy = ?, terms = ?, seo_title = ?, seo_description = ?,
       logo_url = ?, cover_url = ?, updated_at = ?
     WHERE tenant_id = ?`,
    [
      validate.text(data.store_name, { min: 2, max: 120 }) || current.store_name,
      slug,
      validate.text(data.tagline, { max: 160 }),
      validate.text(data.about, { max: 4000 }),
      validate.text(data.contact_email, { max: 160 }),
      validate.text(data.contact_phone, { max: 40 }),
      validate.text(data.address, { max: 240 }),
      Math.max(0, Number(data.shipping_fee ?? current.shipping_fee) || 0),
      data.free_shipping_over === '' || data.free_shipping_over === undefined ? current.free_shipping_over : Math.max(0, Number(data.free_shipping_over) || 0),
      flag(data.cod_enabled, current.cod_enabled),
      flag(data.is_published, current.is_published),
      validate.hexColor(data.theme_primary) || current.theme_primary,
      validate.hexColor(data.theme_accent) || current.theme_accent,
      validate.text(data.return_policy, { max: 4000 }),
      validate.text(data.privacy_policy, { max: 4000 }),
      validate.text(data.terms, { max: 4000 }),
      validate.text(data.seo_title, { max: 160 }),
      validate.text(data.seo_description, { max: 300 }),
      data.logo_url === undefined ? current.logo_url || null : mediaUrl(data.logo_url),
      data.cover_url === undefined ? current.cover_url || null : mediaUrl(data.cover_url),
      now,
      tenantId
    ]
  );
  require('../core/audit').log(req, { action: 'store.settings_updated', entityType: 'store_settings', entityId: tenantId, tenantId });
  return getSettings(tenantId);
}

/**
 * Write the store's logo or cover, and nothing else.
 *
 * The upload screen says a picture appears in the shop at once, so the column is
 * written as soon as the bytes land. A full updateSettings() here would wipe
 * every field the upload form never carried, which is why this touches one
 * column chosen from a fixed pair.
 */
function setStoreMedia({ tenantId, kind, url, req }) {
  const column = kind === 'cover' ? 'cover_url' : 'logo_url';
  ensureStore(tenantId);
  db.run(`UPDATE store_settings SET ${column} = ?, updated_at = ? WHERE tenant_id = ?`, [
    mediaUrl(url),
    new Date().toISOString(),
    tenantId
  ]);
  require('../core/audit').log(req, { action: 'store.settings_updated', entityType: 'store_settings', entityId: tenantId, tenantId });
  return getSettings(tenantId);
}

/**
 * A storefront by its address.
 *
 * The store's own settings live in the merchant's database once he has one, and
 * his workspace row lives on the platform. A join across the two is impossible
 * on purpose, so the workspace is read first and the settings are read through
 * the router, which sends them to his own project when he has one.
 *
 * tenant_slug rides along: the shop header links to the tenant's own sign-in,
 * which is the workspace address and not the shop's.
 */
function withTenant(settings, tenant) {
  if (!settings) return null;
  return { ...settings, tenant_id: tenant.id, tenant_name: tenant.name, tenant_slug: tenant.slug, tenant_status: tenant.status };
}

function storeBySlug(slug) {
  const clean = String(slug || '');
  const tenant = db.get('SELECT id, name, slug, status FROM tenants WHERE slug = ?', [clean]);
  if (tenant) {
    const settings = db.get('SELECT * FROM store_settings WHERE tenant_id = ?', [tenant.id]);
    if (settings && settings.slug === clean) return withTenant(settings, tenant);
  }
  // The store was given its own address, which can differ from the workspace
  // slug. Ask each merchant who keeps his own database, then the shared table.
  for (const tenantId of require('../db/router').attachedIds()) {
    const owner = db.get('SELECT id, name, slug, status FROM tenants WHERE id = ?', [tenantId]);
    const found = db.get('SELECT * FROM store_settings WHERE tenant_id = ? AND slug = ?', [tenantId, clean]);
    if (owner && found) return withTenant(found, owner);
  }
  return db.get(
    `SELECT s.*, t.id AS tenant_id, t.name AS tenant_name, t.slug AS tenant_slug, t.status AS tenant_status
       FROM store_settings s JOIN tenants t ON t.id = s.tenant_id
      WHERE s.slug = ?`,
    [clean]
  );
}

// ── Store identity: font, homepage sections, featured, announcement, domain ─
/**
 * The look and the homepage are the merchant's own. Everything here is stored
 * per tenant and read back by the storefront; nothing is shared, and an unset
 * value always means "the way it renders today".
 */

/** Fonts a merchant can pick for the shop. The default keeps the platform font. */
const SHOP_FONTS = [
  { key: 'default', nameAr: 'الخط الأساسي', nameEn: 'Default', stack: null },
  { key: 'cairo', nameAr: 'القاهرة', nameEn: 'Cairo', stack: "'Cairo', system-ui, sans-serif" },
  { key: 'tajawal', nameAr: 'تجوال', nameEn: 'Tajawal', stack: "'Tajawal', system-ui, sans-serif" },
  { key: 'almarai', nameAr: 'المراعي', nameEn: 'Almarai', stack: "'Almarai', system-ui, sans-serif" },
  { key: 'plex', nameAr: 'IBM Plex العربي', nameEn: 'IBM Plex Sans Arabic', stack: "'IBM Plex Sans Arabic', system-ui, sans-serif" }
];
const DEFAULT_FONT = 'default';

/** Every block the storefront homepage can render, in the default order. */
const HOME_SECTIONS = [
  { key: 'hero', nameAr: 'الواجهة', nameEn: 'Hero', defaultVisible: true },
  { key: 'categories', nameAr: 'التصنيفات', nameEn: 'Categories', defaultVisible: true },
  { key: 'featured', nameAr: 'منتجات مميزة', nameEn: 'Featured products', defaultVisible: false },
  { key: 'best_sellers', nameAr: 'الأكثر مبيعًا', nameEn: 'Best sellers', defaultVisible: false },
  { key: 'new_arrivals', nameAr: 'وصل حديثًا', nameEn: 'New arrivals', defaultVisible: false },
  { key: 'all_products', nameAr: 'كل المنتجات', nameEn: 'All products', defaultVisible: true },
  { key: 'about', nameAr: 'عن المتجر', nameEn: 'About', defaultVisible: false },
  { key: 'contact', nameAr: 'تواصل معنا', nameEn: 'Contact', defaultVisible: false }
];
const SECTION_KEYS = HOME_SECTIONS.map((s) => s.key);

function fontFor(key) {
  return SHOP_FONTS.find((f) => f.key === key) || SHOP_FONTS[0];
}

function parseJson(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(String(value));
  } catch (_) {
    return fallback;
  }
}

/**
 * The ordered, visible section list for a store. Unknown keys are dropped and
 * any section the stored list never mentioned is appended with its default, so
 * a list saved before a new section existed still renders that section.
 */
function homeSections(settings) {
  const stored = parseJson(settings && settings.home_sections, null);
  const list = Array.isArray(stored) ? stored : [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const key = typeof item === 'string' ? item : item && item.key;
    if (!key || !SECTION_KEYS.includes(key) || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, visible: typeof item === 'object' && item.visible === false ? false : true });
  }
  for (const def of HOME_SECTIONS) {
    if (!seen.has(def.key)) out.push({ key: def.key, visible: def.defaultVisible });
  }
  return out;
}

function featuredIds(settings) {
  const stored = parseJson(settings && settings.featured_product_ids, []);
  return Array.isArray(stored) ? stored.map(String).filter(Boolean) : [];
}

function announcement(settings) {
  const text = (settings && settings.announce_text) || '';
  return {
    enabled: !!(settings && settings.announce_enabled) && !!text,
    text,
    link: (settings && settings.announce_link) || ''
  };
}

function normalizeDomain(value) {
  let raw = validate.text(value, { max: 200 }) || '';
  raw = raw.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').trim();
  if (!raw) return '';
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(raw)) {
    throw new Error('That does not look like a domain name');
  }
  if (raw.length > 190) throw new Error('That domain name is too long');
  return raw;
}

/** The DNS records a merchant has to create. One shape, shown everywhere. */
function domainRecords(settings, slug) {
  const domain = settings.custom_domain || '';
  return {
    domain,
    challenge: {
      type: 'TXT',
      name: `_zeno.${domain || '<your-domain>'}`,
      value: `zeno-verify=${settings.tenant_id}`
    },
    // The address a shop would answer on once serving exists.
    target: { type: 'CNAME', name: domain || '<your-domain>', value: `${slug}.shops.zeno.eg` }
  };
}

function identityOf(settings, config) {
  return {
    font: fontFor(settings.theme_font).key,
    sections: homeSections(settings),
    featured: featuredIds(settings),
    announcement: announcement(settings),
    domain: {
      name: settings.custom_domain || '',
      status: settings.domain_status || 'unverified',
      checked_at: settings.domain_checked_at || null,
      error: settings.domain_last_error || null,
      records: domainRecords(settings, settings.slug),
      serving: !!(config && config.storeDomainServing)
    }
  };
}

/** Write only the identity keys the caller sent. */
function updateIdentity({ tenantId, data = {}, req }) {
  const current = ensureStore(tenantId);
  const sets = [];
  const params = [];
  const touch = (column, value) => {
    sets.push(`${column} = ?`);
    params.push(value);
  };

  if (data.theme_font !== undefined) {
    const font = fontFor(validate.text(data.theme_font, { max: 40 }) || DEFAULT_FONT);
    touch('theme_font', font.key);
  }

  if (data.home_sections !== undefined) {
    const incoming = parseJson(data.home_sections, null);
    if (!Array.isArray(incoming)) throw new Error('Invalid section list');
    const clean = homeSections({ home_sections: JSON.stringify(incoming) }).map((s) => ({
      key: s.key,
      visible: !!s.visible
    }));
    touch('home_sections', JSON.stringify(clean));
  }

  if (data.featured_product_ids !== undefined) {
    const incoming = parseJson(data.featured_product_ids, []);
    if (!Array.isArray(incoming)) throw new Error('Invalid product list');
    const ids = [];
    for (const raw of incoming) {
      const id = validate.text(raw, { max: 60 });
      if (!id || ids.includes(id)) continue;
      // Only this tenant's own products can be featured.
      if (!db.get('SELECT 1 AS x FROM products WHERE id = ? AND tenant_id = ?', [id, tenantId])) continue;
      ids.push(id);
      if (ids.length >= 24) break;
    }
    touch('featured_product_ids', JSON.stringify(ids));
  }

  if (data.announce_text !== undefined || data.announce_link !== undefined || data.announce_enabled !== undefined) {
    if (data.announce_text !== undefined) {
      const text = validate.text(data.announce_text, { max: 120 }) || '';
      touch('announce_text', text || null);
    }
    if (data.announce_link !== undefined) {
      const raw = validate.text(data.announce_link, { max: 300 }) || '';
      let link = null;
      if (raw) {
        if (/^https?:\/\/[^\s"'<>]+$/i.test(raw) || /^\/[^\s"'<>]*$/.test(raw)) link = raw;
        else throw new Error('The announcement link must be a full web address or a path inside the store');
      }
      touch('announce_link', link);
    }
    if (data.announce_enabled !== undefined) {
      touch('announce_enabled', data.announce_enabled ? 1 : 0);
    }
  }

  if (data.custom_domain !== undefined) {
    const domain = normalizeDomain(data.custom_domain);
    if (domain && domain !== (current.custom_domain || '')) {
      // A custom domain is a paid feature: the screen shows the field, the server decides.
      require('./entitlements').assertWithin(tenantId, 'custom_domain', 'دومين مخصص');
    }
    if (domain !== (current.custom_domain || '')) {
      // A changed domain has not been proven yet: never inherit "verified".
      touch('custom_domain', domain || null);
      touch('domain_status', 'unverified');
      touch('domain_checked_at', null);
      touch('domain_last_error', null);
    }
  }

  if (!sets.length) return getSettings(tenantId);
  touch('updated_at', new Date().toISOString());
  db.run(`UPDATE store_settings SET ${sets.join(', ')} WHERE tenant_id = ?`, [...params, tenantId]);
  require('../core/audit').log(req, {
    action: 'store.identity_updated',
    entityType: 'store_settings',
    entityId: tenantId,
    tenantId,
    meta: { fields: sets.map((s) => s.split(' = ')[0]) }
  });
  return getSettings(tenantId);
}

/**
 * Check the merchant's DNS challenge for real. The states are honest: a record
 * that matches is verified, a record that is missing or different is pending,
 * and a lookup that itself fails is failed.
 */
async function verifyDomain({ tenantId, resolver, req }) {
  const current = ensureStore(tenantId);
  const domain = current.custom_domain;
  if (!domain) throw new Error('Add the domain first');
  const dns = resolver || require('node:dns').promises;
  const expected = `zeno-verify=${tenantId}`;
  const name = `_zeno.${domain}`;
  let status = 'pending';
  let error = null;
  try {
    const records = await dns.resolveTxt(name);
    const flat = (records || []).map((chunks) => (Array.isArray(chunks) ? chunks.join('') : String(chunks)).trim());
    if (flat.includes(expected)) {
      status = 'verified';
    } else if (flat.length) {
      status = 'pending';
      error = 'txt_mismatch';
    } else {
      status = 'pending';
      error = 'no_txt_record';
    }
  } catch (err) {
    const code = (err && err.code) || '';
    if (code === 'ENOTFOUND' || code === 'ENODATA') {
      status = 'pending';
      error = 'no_txt_record';
    } else {
      status = 'failed';
      error = `dns_error:${code || 'unknown'}`;
    }
  }
  const checkedAt = new Date().toISOString();
  db.run(
    'UPDATE store_settings SET domain_status = ?, domain_checked_at = ?, domain_last_error = ?, updated_at = ? WHERE tenant_id = ?',
    [status, checkedAt, error, checkedAt, tenantId]
  );
  require('../core/audit').log(req, {
    action: 'store.domain_checked',
    entityType: 'store_settings',
    entityId: tenantId,
    tenantId,
    meta: { domain, status }
  });
  return { status, error, checked_at: checkedAt, record_name: name, expected };
}

/** Only the products the merchant picked, in his order (used by the picker). */
function pickedProducts(tenantId, settings, limit = 24) {
  const ids = featuredIds(settings).slice(0, limit);
  if (!ids.length) return [];
  const rows = db.all(
    `SELECT * FROM products WHERE tenant_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
    [tenantId, ...ids]
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

/** A real product for the font preview: one with a picture first. */
function previewProduct(tenantId) {
  return (
    db.get(
      "SELECT id, name, price, image_url, category_name FROM (SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.tenant_id = ? AND p.is_active = 1 AND coalesce(p.image_url, '') <> '' ORDER BY p.created_at DESC LIMIT 1) AS pick",
      [tenantId]
    ) ||
    db.get(
      "SELECT p.id, p.name, p.price, p.image_url, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.tenant_id = ? AND p.is_active = 1 ORDER BY p.created_at DESC LIMIT 1",
      [tenantId]
    ) ||
    null
  );
}

/** The products the homepage featured block renders. */
function featuredProducts(tenantId, settings, limit = 8) {
  const picked = pickedProducts(tenantId, settings, limit).filter((p) => p.is_active);
  if (picked.length) return picked;
  // Nothing picked: keep the automatic behaviour (newest active products).
  return db.all(
    'SELECT * FROM products WHERE tenant_id = ? AND is_active = 1 ORDER BY created_at DESC LIMIT ?',
    [tenantId, limit]
  );
}

/** What actually sold, most first. Cancelled orders never count. */
function bestSellers(tenantId, limit = 8) {
  return db.all(
    `SELECT p.*, coalesce(sum(i.quantity), 0) AS sold
       FROM order_items i
       JOIN orders o ON o.id = i.order_id
       JOIN products p ON p.id = i.product_id
      WHERE i.tenant_id = ? AND o.tenant_id = ? AND o.status <> 'cancelled' AND p.is_active = 1
      GROUP BY p.id
      ORDER BY sold DESC, p.created_at DESC
      LIMIT ?`,
    [tenantId, tenantId, limit]
  );
}

function newArrivals(tenantId, limit = 8) {
  return db.all('SELECT * FROM products WHERE tenant_id = ? AND is_active = 1 ORDER BY created_at DESC LIMIT ?', [
    tenantId,
    limit
  ]);
}

// ── Categories ─────────────────────────────────────────────────────────────
function listCategories(tenantId, { activeOnly = false } = {}) {
  // The count is what the category screen needs: a category that holds products
  // is not a category you can quietly delete.
  return db.all(
    `SELECT c.*,
       (SELECT count(*) FROM products p WHERE p.category_id = c.id AND p.tenant_id = c.tenant_id) AS product_count
     FROM categories c
     WHERE c.tenant_id = ? ${activeOnly ? 'AND c.is_active = 1' : ''}
     ORDER BY c.sort_order, c.name`,
    [tenantId]
  );
}

function createCategory({ tenantId, name, actor, req }) {
  const clean = validate.text(name, { min: 2, max: 80 });
  if (!clean) throw new Error('Category name is required');
  // How many categories a plan carries is its own row, so the refusal names the
  // plan and the number instead of hiding the screen.
  require('./entitlements').assertWithin(tenantId, 'categories', 'قسم');
  if (db.get('SELECT 1 AS x FROM categories WHERE tenant_id = ? AND name = ?', [tenantId, clean])) {
    throw new Error('This category already exists');
  }
  // validate.slugify falls back to the literal "tenant" for non-Latin names, so
  // build the public slug here and keep it unique per store.
  let base = validate.slugify(clean);
  // An Arabic name has no Latin slug. It used to fall back to the literal word
  // "tenant", which then appeared in the storefront link of a clothing shop.
  // A short tag from the category's own id is stable and means nothing wrong.
  if (!base || base === 'tenant' || base.length < 2) base = `cat-${security.randomId('c').slice(-6).toLowerCase()}`;
  let slug = base;
  let n = 1;
  while (db.get('SELECT 1 AS x FROM categories WHERE tenant_id = ? AND slug = ?', [tenantId, slug])) {
    n += 1;
    slug = `${base}-${n}`;
  }
  const id = security.randomId('cat');
  db.run('INSERT INTO categories (id, tenant_id, name, slug, created_at) VALUES (?, ?, ?, ?, ?)', [
    id,
    tenantId,
    clean,
    slug,
    new Date().toISOString()
  ]);
  require('../core/audit').log(req, { action: 'store.category_created', entityType: 'category', entityId: id, tenantId });
  return db.get('SELECT * FROM categories WHERE id = ?', [id]);
}

function deleteCategory({ tenantId, categoryId, req }) {
  const cat = db.get('SELECT * FROM categories WHERE id = ? AND tenant_id = ?', [categoryId, tenantId]);
  if (!cat) throw new Error('Category not found');
  // Deleting it would silently unhook its products, so it is refused until the
  // merchant has moved them himself.
  const used = db.get('SELECT count(*) AS c FROM products WHERE category_id = ? AND tenant_id = ?', [categoryId, tenantId]).c;
  if (Number(used) > 0) {
    throw new Error(`التصنيف فيه ${used} منتج — انقل المنتجات لتصنيف تاني الأول`);
  }
  db.run('DELETE FROM categories WHERE id = ? AND tenant_id = ?', [categoryId, tenantId]);
  require('../core/audit').log(req, { action: 'store.category_deleted', entityType: 'category', entityId: categoryId, tenantId });
  return true;
}

// ── Products ───────────────────────────────────────────────────────────────
function listProducts(tenantId, { q = '', categoryId = '', status = 'all', page = 1, perPage = 20 } = {}) {
  const params = [tenantId];
  let where = 'WHERE p.tenant_id = ?';
  if (q) {
    where += ' AND (p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (categoryId) {
    where += ' AND p.category_id = ?';
    params.push(categoryId);
  }
  if (status === 'active') where += ' AND p.is_active = 1';
  if (status === 'inactive') where += ' AND p.is_active = 0';
  if (status === 'low') where += ' AND p.track_stock = 1 AND p.stock <= 5';
  const total = db.get(`SELECT count(*) AS c FROM products p ${where}`, params).c;
  const rows = db.all(
    `SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id
      ${where} ORDER BY p.created_at DESC LIMIT ? OFFSET ?`,
    [...params, perPage, (page - 1) * perPage]
  );
  return { rows, total, page, perPage, pages: Math.max(1, Math.ceil(total / perPage)) };
}

function productImages(tenantId, productId) {
  return db.all(
    'SELECT id, url, position FROM product_images WHERE tenant_id = ? AND product_id = ? ORDER BY position, created_at',
    [tenantId, productId]
  );
}

function attachProductImage({ tenantId, productId, url, actor, req }) {
  const product = db.get('SELECT id FROM products WHERE id = ? AND tenant_id = ?', [productId, tenantId]);
  if (!product) throw new Error('Product not found');
  const clean = mediaUrl(url);
  if (!clean) throw new Error('That image link is not usable');
  // The store-wide number comes first. When the shop has spent its pictures,
  // "this product is full" would be the wrong reason: the plan is what ran out.
  const totalRule = require('./entitlements').rule(tenantId, 'store_images');
  if (totalRule) {
    if (!totalRule.enabled) {
      throw new Error(`صور المنتج مش متاحة في باقة ${totalRule.planName || ''}. ارقى الباقة عشان تستخدمها.`);
    }
    const totalHave = Number(db.get('SELECT COUNT(*) AS n FROM product_images WHERE tenant_id = ?', [tenantId]).n || 0);
    if (totalHave >= totalRule.limit) {
      throw new Error(`وصلت للحد الأقصى في باقة ${totalRule.planName || ''}: ${totalRule.limit} صورة للمتجر كله. عشان تزود، ارقى الباقة.`);
    }
  }
  // Images per product is the plan's number, counted on this product.
  const imageRule = require('./entitlements').rule(tenantId, 'product_images');
  if (imageRule) {
    if (!imageRule.enabled) {
      throw new Error(`صور المنتج مش متاحة في باقة ${imageRule.planName || ''}. ارقى الباقة عشان تستخدمها.`);
    }
    const have = Number(db.get('SELECT COUNT(*) AS n FROM product_images WHERE product_id = ?', [productId]).n || 0);
    if (have >= imageRule.limit) {
      throw new Error(`وصلت للحد الأقصى في باقة ${imageRule.planName || ''}: ${imageRule.limit} صورة للمنتج. ارقى الباقة عشان تزود.`);
    }
  }
  const position = db.get('SELECT coalesce(max(position), -1) + 1 AS p FROM product_images WHERE product_id = ?', [productId]).p;
  db.run('INSERT INTO product_images (id, tenant_id, product_id, url, position, created_at) VALUES (?, ?, ?, ?, ?, ?)', [
    security.randomId('pim'),
    tenantId,
    productId,
    clean,
    position,
    new Date().toISOString()
  ]);
  // The first image becomes the product's primary image, so a merchant who
  // uploads one picture gets a picture on the card without a second step.
  const primary = db.get('SELECT image_url FROM products WHERE id = ?', [productId]);
  if (!primary.image_url) db.run('UPDATE products SET image_url = ? WHERE id = ?', [clean, productId]);
  require('../core/audit').log(req, { action: 'store.product_image_added', entityType: 'product', entityId: productId, tenantId });
  return productImages(tenantId, productId);
}

function removeProductImage({ tenantId, productId, imageId, actor, req }) {
  const image = db.get('SELECT * FROM product_images WHERE id = ? AND product_id = ? AND tenant_id = ?', [imageId, productId, tenantId]);
  if (!image) throw new Error('Image not found');
  db.run('DELETE FROM product_images WHERE id = ?', [imageId]);
  const remaining = productImages(tenantId, productId);
  const primary = db.get('SELECT image_url FROM products WHERE id = ?', [productId]);
  if (primary.image_url === image.url) {
    db.run('UPDATE products SET image_url = ? WHERE id = ?', [remaining.length ? remaining[0].url : null, productId]);
  }
  require('../core/audit').log(req, { action: 'store.product_image_removed', entityType: 'product', entityId: productId, tenantId });
  return remaining;
}

function getProduct(tenantId, productId) {
  const product = db.get('SELECT * FROM products WHERE id = ? AND tenant_id = ?', [productId, tenantId]);
  if (!product) return null;
  product.images = productImages(tenantId, productId);
  product.variants = db.all('SELECT * FROM product_variants WHERE product_id = ? AND tenant_id = ?', [productId, tenantId]);
  product.reviews = db.all('SELECT * FROM reviews WHERE product_id = ? AND tenant_id = ? AND is_approved = 1 ORDER BY created_at DESC LIMIT 20', [
    productId,
    tenantId
  ]);
  return product;
}

function saveProduct({ tenantId, productId = null, data, actor, req }) {
  const name = validate.text(data.name, { min: 2, max: 160 });
  if (!name) throw new Error('Product name is required');
  const price = Math.max(0, Math.round(Number(data.price) || 0));
  // Cost is required: without it the profit card has nothing honest to report,
  // and a blank cost would silently read as free stock.
  const rawCost = data.cost;
  if (rawCost === '' || rawCost === undefined || rawCost === null || !isFinite(Number(rawCost))) {
    throw new Error('سعر التكلفة مطلوب لحساب الربح — Cost price is required');
  }
  const cost = Math.max(0, Math.round(Number(rawCost)));
  const now = new Date().toISOString();
  // A barcode is what a scanner types at the counter. Two products answering to
  // one code would put the wrong item in the bag, so it is refused at the door.
  const barcode = validate.text(data.barcode, { max: 60 });
  if (barcode) {
    const clash = db.get('SELECT id, name FROM products WHERE tenant_id = ? AND barcode = ? AND id <> ?', [
      tenantId,
      barcode,
      productId || ''
    ]);
    if (clash) throw new Error(`الباركود ده مستخدم في «${clash.name}» — Barcode already used by another product`);
  }
  const payload = [
    name,
    validate.text(data.description, { max: 4000 }),
    validate.text(data.sku, { max: 60 }),
    barcode,
    price,
    data.compare_price === '' || data.compare_price === undefined || data.compare_price === null
      ? null
      : Math.max(0, Math.round(Number(data.compare_price) || 0)) || null,
    cost,
    data.weight_g === '' || data.weight_g === undefined ? null : Math.max(0, Math.round(Number(data.weight_g) || 0)),
    Math.max(0, Math.round(Number(data.stock) || 0)),
    data.track_stock === undefined ? 1 : data.track_stock ? 1 : 0,
    validate.text(data.image_url, { max: 400 }),
    validate.text(data.seo_title, { max: 160 }),
    validate.text(data.seo_description, { max: 300 }),
    data.is_active === undefined ? 1 : data.is_active ? 1 : 0,
    data.category_id || null
  ];

  if (productId) {
    const existing = db.get('SELECT * FROM products WHERE id = ? AND tenant_id = ?', [productId, tenantId]);
    if (!existing) throw new Error('Product not found');
    db.run(
      `UPDATE products SET name = ?, description = ?, sku = ?, barcode = ?, price = ?, compare_price = ?, cost = ?, weight_g = ?, stock = ?,
         track_stock = ?, image_url = ?, seo_title = ?, seo_description = ?, is_active = ?, category_id = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
      [...payload, now, productId, tenantId]
    );
    require('../core/audit').log(req, { action: 'store.product_updated', entityType: 'product', entityId: productId, tenantId });
    return getProduct(tenantId, productId);
  }
  // The plan's product limit is enforced here, on the server, not in the form.
  require('./entitlements').assertWithin(tenantId, 'products', 'منتج');
  const id = security.randomId('prd');
  db.run(
    `INSERT INTO products (name, description, sku, barcode, price, compare_price, cost, weight_g, stock, track_stock, image_url,
       seo_title, seo_description, is_active, category_id, id, tenant_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [...payload, id, tenantId, now, now]
  );
  require('../core/audit').log(req, { action: 'store.product_created', entityType: 'product', entityId: id, tenantId });
  return getProduct(tenantId, id);
}

function deleteProduct({ tenantId, productId, req }) {
  const product = db.get('SELECT * FROM products WHERE id = ? AND tenant_id = ?', [productId, tenantId]);
  if (!product) throw new Error('Product not found');
  db.run('DELETE FROM products WHERE id = ? AND tenant_id = ?', [productId, tenantId]);
  require('../core/audit').log(req, { action: 'store.product_deleted', entityType: 'product', entityId: productId, tenantId });
  return true;
}

// ── Public storefront ──────────────────────────────────────────────────────
function storefront(slug) {
  const store = storeBySlug(slug);
  if (!store || !store.is_published || store.tenant_status !== 'active') return null;
  // The delivery facts the storefront may show. When the merchant prices by
  // zone there is no single shipping number to print, so the page says the cost
  // is calculated at checkout instead of printing a price it will not charge.
  const zones = require('./shipping').listZones(store.tenant_id).filter((zone) => zone.is_active);
  store.delivery = {
    zones: zones.length,
    cities: zones.reduce((sum, zone) => sum + String(zone.cities || '').split(/[،,]/).map((c) => c.trim()).filter(Boolean).length, 0),
    fee: zones.length ? null : store.shipping_fee,
    freeOver: zones.length ? null : store.free_shipping_over,
    etaMin: zones.reduce((min, zone) => (zone.eta_days_min && (!min || zone.eta_days_min < min) ? zone.eta_days_min : min), null),
    etaMax: zones.reduce((max, zone) => (zone.eta_days_max && zone.eta_days_max > max ? zone.eta_days_max : max), 0)
  };
  return store;
}

function storefrontProducts(store, { q = '', categorySlug = '', page = 1, perPage = 12, sort = 'new' } = {}) {
  const params = [store.tenant_id];
  let where = 'WHERE p.tenant_id = ? AND p.is_active = 1';
  if (q) {
    where += ' AND (p.name LIKE ? OR p.description LIKE ?)';
    params.push(`%${q}%`, `%${q}%`);
  }
  if (categorySlug) {
    where += ' AND c.slug = ?';
    params.push(categorySlug);
  }
  const order = sort === 'price_asc' ? 'p.price ASC' : sort === 'price_desc' ? 'p.price DESC' : 'p.created_at DESC';
  const total = db.get(`SELECT count(*) AS c FROM products p LEFT JOIN categories c ON c.id = p.category_id ${where}`, params).c;
  const rows = db.all(
    `SELECT p.*, c.name AS category_name, c.slug AS category_slug FROM products p LEFT JOIN categories c ON c.id = p.category_id
      ${where} ORDER BY ${order} LIMIT ? OFFSET ?`,
    [...params, perPage, (page - 1) * perPage]
  );
  return { rows, total, page, perPage, pages: Math.max(1, Math.ceil(total / perPage)) };
}

function storefrontProduct(store, productId) {
  const product = db.get(
    'SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.id = ? AND p.tenant_id = ? AND p.is_active = 1',
    [productId, store.tenant_id]
  );
  if (!product) return null;
  product.images = productImages(store.tenant_id, productId);
  // "More like this" starts with the same category and tops the row up from the
  // rest of the shop, so a thin category never leaves holes in the grid.
  product.related = db.all(
    `SELECT p.id, p.name, p.price, p.image_url, p.compare_price FROM products p
      WHERE p.tenant_id = ? AND p.is_active = 1 AND p.id <> ?
        AND (?::text IS NULL OR p.category_id = ?)
      ORDER BY p.created_at DESC LIMIT 4`,
    [store.tenant_id, productId, product.category_id || null, product.category_id || null]
  );
  if (product.related.length < 4) {
    const have = product.related.map((row) => row.id).concat(productId);
    const fill = db.all(
      `SELECT p.id, p.name, p.price, p.image_url, p.compare_price FROM products p
        WHERE p.tenant_id = ? AND p.is_active = 1 AND p.id NOT IN (${have.map(() => '?').join(',')})
        ORDER BY p.created_at DESC LIMIT ?`,
      [store.tenant_id, ...have, 4 - product.related.length]
    );
    product.related = product.related.concat(fill);
  }
  product.variants = db.all('SELECT * FROM product_variants WHERE product_id = ? AND tenant_id = ?', [productId, store.tenant_id]);
  product.reviews = db.all(
    'SELECT * FROM reviews WHERE product_id = ? AND tenant_id = ? AND is_approved = 1 ORDER BY created_at DESC LIMIT 20',
    [productId, store.tenant_id]
  );
  return product;
}

// ── Cart ───────────────────────────────────────────────────────────────────
function cartFor(store, token, { create = false } = {}) {
  let cart = token ? db.get('SELECT * FROM carts WHERE token = ? AND tenant_id = ?', [token, store.tenant_id]) : null;
  if (!cart && create) {
    const newToken = token && token.length >= 10 ? token : security.randomToken(18);
    const id = security.randomId('crt');
    db.run('INSERT INTO carts (id, tenant_id, token, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', [
      id,
      store.tenant_id,
      newToken,
      new Date().toISOString(),
      new Date().toISOString()
    ]);
    cart = db.get('SELECT * FROM carts WHERE id = ?', [id]);
  }
  return cart;
}

function cartContents(store, token) {
  const cart = cartFor(store, token);
  if (!cart) return { token: token || null, items: [], subtotal: 0, count: 0 };
  const items = db.all(
    `SELECT ci.*, p.name, p.image_url, p.stock, p.track_stock, p.weight_g FROM cart_items ci JOIN products p ON p.id = ci.product_id
      WHERE ci.cart_id = ? ORDER BY ci.added_at`,
    [cart.id]
  );
  const subtotal = items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0);
  // Weight and item count feed the shipping quote: a zone can charge per extra
  // kilo and per extra item, so both have to travel with the cart.
  const weightGrams = items.reduce((sum, item) => sum + (Number(item.weight_g) || 0) * item.quantity, 0);
  return { token: cart.token, items, subtotal, count: items.reduce((n, i) => n + i.quantity, 0), weightGrams };
}

function addToCart(store, { token, productId, quantity = 1 }) {
  const product = db.get('SELECT * FROM products WHERE id = ? AND tenant_id = ? AND is_active = 1', [productId, store.tenant_id]);
  if (!product) throw new Error('Product not available');
  const qty = Math.max(1, Math.min(99, Math.round(Number(quantity) || 1)));
  if (product.track_stock && product.stock < qty) throw new Error('Not enough stock');
  const cart = cartFor(store, token, { create: true });
  const existing = db.get('SELECT * FROM cart_items WHERE cart_id = ? AND product_id = ?', [cart.id, productId]);
  if (existing) {
    const next = existing.quantity + qty;
    if (product.track_stock && product.stock < next) throw new Error('Not enough stock');
    db.run('UPDATE cart_items SET quantity = ?, unit_price = ? WHERE id = ?', [next, product.price, existing.id]);
  } else {
    db.run('INSERT INTO cart_items (id, cart_id, product_id, quantity, unit_price, added_at) VALUES (?, ?, ?, ?, ?, ?)', [
      security.randomId('cti'),
      cart.id,
      productId,
      qty,
      product.price,
      new Date().toISOString()
    ]);
  }
  db.run('UPDATE carts SET updated_at = ? WHERE id = ?', [new Date().toISOString(), cart.id]);
  return cartContents(store, cart.token);
}

function removeFromCart(store, { token, productId }) {
  const cart = cartFor(store, token);
  if (!cart) return { token, items: [], subtotal: 0, count: 0 };
  db.run('DELETE FROM cart_items WHERE cart_id = ? AND product_id = ?', [cart.id, productId]);
  return cartContents(store, cart.token);
}


/**
 * The shipping quote for a cart, computed on the server from the real cart.
 *
 * The shopper's screen asks for this when the city or the payment method
 * changes, so the number they see before confirming is the number the order
 * will be placed at. Nothing here trusts a price sent by the browser.
 */
function shippingQuote(store, { token, city, paymentMethod = 'cod', couponCode = null }) {
  const contents = cartContents(store, token);
  const settings = getSettings(store.tenant_id) || store;
  const shippingZones = require('./shipping');
  let discount = 0;
  if (couponCode) {
    try {
      discount = couponFor(store, couponCode, contents.subtotal).discount;
    } catch (_) {
      discount = 0;
    }
  }
  const priced = shippingZones.quote({
    tenantId: store.tenant_id,
    city,
    subtotal: contents.subtotal,
    itemCount: contents.count,
    weightGrams: contents.weightGrams,
    paymentMethod,
    freeOverFallback: settings.free_shipping_over,
    defaultFee: settings.shipping_fee || 0
  });
  if (!priced.ok) return { ...priced, subtotal: contents.subtotal, discount, count: contents.count, total: contents.subtotal - discount };
  return {
    ...priced,
    subtotal: contents.subtotal,
    discount,
    count: contents.count,
    total: Math.max(0, contents.subtotal + priced.charged - discount)
  };
}

/** The cities a shopper can choose from: the merchant's own zone list. */
function deliveryCities(tenantId) {
  const zones = require('./shipping').listZones(tenantId).filter((zone) => zone.is_active);
  const seen = new Set();
  const cities = [];
  for (const zone of zones) {
    for (const city of String(zone.cities || '').split(/[،,]/).map((value) => value.trim()).filter(Boolean)) {
      if (seen.has(city)) continue;
      seen.add(city);
      cities.push({ city, zone: zone.name, fee: zone.fee, eta_min: zone.eta_days_min, eta_max: zone.eta_days_max });
    }
  }
  return cities;
}

function couponFor(store, code, subtotal) {
  if (!code) return null;
  const coupon = db.get('SELECT * FROM coupons WHERE tenant_id = ? AND code = ? AND is_active = 1', [store.tenant_id, String(code).toUpperCase()]);
  if (!coupon) throw new Error('Coupon is not valid');
  if (coupon.expires_at && new Date(coupon.expires_at).getTime() < Date.now()) throw new Error('Coupon has expired');
  if (coupon.usage_limit && coupon.used_count >= coupon.usage_limit) throw new Error('Coupon usage limit reached');
  if (subtotal < coupon.min_total) throw new Error('Order total is below the coupon minimum');
  const discount = coupon.kind === 'percent' ? Math.round((subtotal * coupon.value) / 100) : Math.min(subtotal, coupon.value);
  return { coupon, discount };
}

/** Place an order from the cart: stock is decremented in the same transaction. */
function checkout(store, { token, customer, couponCode }) {
  const contents = cartContents(store, token);
  if (contents.items.length === 0) throw new Error('The cart is empty');
  const name = validate.text(customer.name, { min: 3, max: 120 });
  const phone = validate.normalizeEgyptPhone(customer.phone);
  const address = validate.text(customer.address, { min: 5, max: 300 });
  const city = validate.text(customer.city, { max: 80 });
  if (!name) throw new Error('Full name is required');
  if (!phone) throw new Error('A valid Egyptian mobile number is required');
  if (!address) throw new Error('Address is required');

  let discount = 0;
  let coupon = null;
  if (couponCode) {
    const applied = couponFor(store, couponCode, contents.subtotal);
    discount = applied.discount;
    coupon = applied.coupon;
  }
  const settings = getSettings(store.tenant_id) || store;
  // Shipping comes from the delivery zone the customer's city falls in, priced
  // by the merchant's own rule: base fee, weight, item count, remote area and
  // the COD fee. When the merchant has zones and the city is in none of them,
  // the order is refused rather than quietly priced with the store default: a
  // fee the merchant never set is how a shop loses money on every out-of-zone
  // order.
  const shippingZones = require('./shipping');
  const paymentMethod = customer.payment_method === 'manual_transfer' ? 'manual_transfer' : 'cod';
  // The merchant's own switch. A shop with cash on delivery turned off does not
  // take a cash-on-delivery order just because an old page still offered it.
  if (paymentMethod === 'cod' && Number(settings.cod_enabled) === 0) {
    throw new Error('الدفع عند الاستلام مقفول في المتجر ده دلوقتي. اختار تحويل بنكي أو كلّم المتجر — Cash on delivery is turned off at this store');
  }
  const priced = shippingZones.quote({
    tenantId: store.tenant_id,
    city,
    subtotal: contents.subtotal,
    itemCount: contents.count,
    weightGrams: contents.weightGrams,
    paymentMethod,
    freeOverFallback: settings.free_shipping_over,
    defaultFee: settings.shipping_fee || 0
  });
  if (!priced.ok) throw new Error('مفيش توصيل للمنطقة دي لسه. اختار مدينة تانية أو كلّم المتجر — Delivery to this area is not set up yet');
  const shipping = priced.charged;
  const total = Math.max(0, contents.subtotal + shipping - discount);
  const number = `S-${Date.now().toString().slice(-6)}-${security.randomToken(2).replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase()}`;
  const orderId = security.randomId('ord');
  const now = new Date().toISOString();

  db.tx(() => {
    // The shopper's own email, or the guest key built from his phone. Looked up
    // before inserting, so a second order from the same person lands on the
    // customer row he already has instead of failing on the unique key.
    const customerEmail = String(customer.email || `${phone}@guest.local`).toLowerCase();
    let customerRow = db.get('SELECT * FROM store_customers WHERE tenant_id = ? AND email = ?', [store.tenant_id, customerEmail]);
    if (!customerRow) {
      const customerId = security.randomId('cus');
      db.run(
        'INSERT INTO store_customers (id, tenant_id, email, full_name, phone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [customerId, store.tenant_id, customerEmail, name, phone, now, now]
      );
      customerRow = db.get('SELECT * FROM store_customers WHERE id = ?', [customerId]);
    }
    // The month's order allowance is the plan's, checked before the order exists.
    require('./entitlements').assertWithin(store.tenant_id, 'monthly_orders', 'طلب في الشهر');
    db.run(
      `INSERT INTO orders (id, tenant_id, number, customer_id, customer_name, phone, email, address, city, notes,
         subtotal, shipping_fee, discount, total, coupon_code, payment_method, status, created_at, updated_at,
         shipping_breakdown, shipping_cost)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?)`,
      [
        orderId,
        store.tenant_id,
        number,
        customerRow.id,
        name,
        phone,
        String(customer.email || '').toLowerCase() || null,
        address,
        city,
        validate.text(customer.notes, { max: 500 }),
        contents.subtotal,
        shipping,
        discount,
        total,
        coupon ? coupon.code : null,
        paymentMethod,
        now,
        now,
        JSON.stringify(priced),
        priced.merchantAbsorbs || 0
      ]
    );
    for (const item of contents.items) {
      const product = db.get('SELECT * FROM products WHERE id = ? AND tenant_id = ?', [item.product_id, store.tenant_id]);
      if (product.track_stock && product.stock < item.quantity) throw new Error(`Not enough stock for ${product.name}`);
      db.run(
        'INSERT INTO order_items (id, order_id, tenant_id, product_id, name, unit_price, quantity, line_total, unit_cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          security.randomId('oit'),
          orderId,
          store.tenant_id,
          item.product_id,
          item.name,
          item.unit_price,
          item.quantity,
          item.unit_price * item.quantity,
          product.cost === null || product.cost === undefined ? null : Number(product.cost)
        ]
      );
      if (product.track_stock) {
        db.run('UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND tenant_id = ?', [
          item.quantity,
          now,
          product.id,
          store.tenant_id
        ]);
        require('./inventory').mirror({
          tenantId: store.tenant_id,
          productId: product.id,
          delta: -item.quantity,
          reason: 'sale',
          referenceType: 'order',
          referenceId: orderId,
          note: `طلب ${number}`
        });
      }
    }
    db.run('DELETE FROM cart_items WHERE cart_id = (SELECT id FROM carts WHERE token = ? AND tenant_id = ?)', [contents.token, store.tenant_id]);
    db.run('UPDATE store_customers SET orders_count = orders_count + 1, total_spent = total_spent + ?, updated_at = ? WHERE id = ?', [
      total,
      now,
      customerRow.id
    ]);
    if (coupon) db.run('UPDATE coupons SET used_count = used_count + 1 WHERE id = ?', [coupon.id]);
    db.run('INSERT INTO order_status_history (id, order_id, tenant_id, from_status, to_status, note, created_at) VALUES (?, ?, ?, NULL, ?, ?, ?)', [
      security.randomId('osh'),
      orderId,
      store.tenant_id,
      'new',
      'الطلب اتسجل من المتجر',
      now
    ]);
  });

  const tenant = tenants.get(store.tenant_id);
  notifications.notify({
    userId: tenant ? tenant.owner_user_id : null,
    tenantId: store.tenant_id,
    templateKey: 'store.order_new',
    locale: 'ar',
    vars: { number, total }
  });
  return getOrder(store.tenant_id, orderId);
}

// ── Orders (store admin) ───────────────────────────────────────────────────
const STATUSES = ['new', 'confirmed', 'preparing', 'shipped', 'delivered', 'cancelled'];

function listOrders(tenantId, { status = 'all', q = '', from = '', to = '', page = 1, perPage = 20 } = {}) {
  const params = [tenantId];
  // A parcel the shipping desk took in by hand is a row in the same book but not
  // a sale of this shop: it is not in the shop's list, its totals or its profit.
  let where = "WHERE tenant_id = ? AND coalesce(source, 'store') <> 'ship_intake'";
  if (status && status !== 'all') {
    where += ' AND status = ?';
    params.push(status);
  }
  if (q) {
    where += ' AND (number LIKE ? OR customer_name LIKE ? OR phone LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (from) {
    where += ' AND created_at >= ?';
    params.push(`${from}T00:00:00.000Z`);
  }
  if (to) {
    where += ' AND created_at <= ?';
    params.push(`${to}T23:59:59.999Z`);
  }
  const total = db.get(`SELECT count(*) AS c FROM orders ${where}`, params).c;
  const rows = db.all(`SELECT * FROM orders ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, [
    ...params,
    perPage,
    (page - 1) * perPage
  ]);
  // What each order contains, in one query for the whole page: the list shows
  // the first product and a count, and the expander shows the rest.
  if (rows.length) {
    const marks = rows.map(() => '?').join(', ');
    const items = db.all(
      `SELECT order_id, name, quantity FROM order_items WHERE tenant_id = ? AND order_id IN (${marks}) ORDER BY order_id, rowid`,
      [tenantId, ...rows.map((row) => row.id)]
    );
    const byOrder = new Map();
    for (const item of items) {
      if (!byOrder.has(item.order_id)) byOrder.set(item.order_id, []);
      byOrder.get(item.order_id).push(item);
    }
    for (const row of rows) row.items = byOrder.get(row.id) || [];
  } else {
    for (const row of rows) row.items = [];
  }
  return { rows, total, page, perPage, pages: Math.max(1, Math.ceil(total / perPage)) };
}

function getOrder(tenantId, orderId) {
  const order = db.get('SELECT * FROM orders WHERE id = ? AND tenant_id = ?', [orderId, tenantId]);
  if (!order) return null;
  order.items = db.all('SELECT * FROM order_items WHERE order_id = ? AND tenant_id = ?', [orderId, tenantId]);
  order.history = db.all('SELECT * FROM order_status_history WHERE order_id = ? ORDER BY created_at DESC', [orderId]);
  order.next_statuses = nextStatuses(order.status);
  return order;
}

/**
 * The order lifecycle. A move that is not on this map is refused, so an order
 * cannot jump from "new" to "delivered" and quietly skip the work in between.
 * Cancelled and delivered are terminal: a delivered order comes back through a
 * return document, not by rewinding its status.
 */
const TRANSITIONS = {
  new: ['confirmed', 'cancelled'],
  confirmed: ['preparing', 'cancelled'],
  preparing: ['shipped', 'cancelled'],
  // A shipped order can still be cancelled: the customer refused the parcel or
  // the merchant pulled it back. Cancelling restores the stock, so a refused
  // shipment is the same move, not a separate state. Delivered is different:
  // money changed hands, and taking it back is a return document.
  shipped: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: []
};

function nextStatuses(status) {
  return TRANSITIONS[status] || [];
}

function setOrderStatus({ tenantId, orderId, status, note, req }) {
  if (!STATUSES.includes(status)) throw new Error('Invalid status');
  const order = db.get('SELECT * FROM orders WHERE id = ? AND tenant_id = ?', [orderId, tenantId]);
  if (!order) throw new Error('Order not found');
  if (order.status === status) throw new Error('Order already has this status');
  if (!nextStatuses(order.status).includes(status)) {
    throw new Error(`Cannot move an order from ${order.status} to ${status}`);
  }
  const now = new Date().toISOString();
  const actor = req && req.user ? req.user : null;
  const stampColumn = { confirmed: 'confirmed_at', shipped: 'shipped_at', delivered: 'delivered_at', cancelled: 'cancelled_at' }[status];
  db.tx(() => {
    db.run(
      `UPDATE orders SET status = ?, updated_at = ?${stampColumn ? `, ${stampColumn} = coalesce(${stampColumn}, ?)` : ''} WHERE id = ? AND tenant_id = ?`,
      stampColumn ? [status, now, now, orderId, tenantId] : [status, now, orderId, tenantId]
    );
    db.run(
      'INSERT INTO order_status_history (id, order_id, tenant_id, from_status, to_status, note, actor_user_id, actor_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        security.randomId('osh'),
        orderId,
        tenantId,
        order.status,
        status,
        note || null,
        actor ? actor.id || null : null,
        actor ? actor.full_name || actor.email || null : null,
        now
      ]
    );
    if (status === 'cancelled') {
      // A cancelled order cannot leave a parcel in transit: its open shipments
      // are closed with the reason, in the same transaction.
      db.run(
        `UPDATE shipments SET status = 'refused', notes = coalesce(notes || ' · ', '') || ?, updated_at = ?
          WHERE order_id = ? AND tenant_id = ? AND status IN ('pending', 'out_for_delivery')`,
        ['أُلغي الطلب', now, orderId, tenantId]
      );
      // Returning the stock is part of cancelling, not a manual fix-up.
      for (const item of db.all('SELECT * FROM order_items WHERE order_id = ?', [orderId])) {
        const product = db.get('SELECT * FROM products WHERE id = ? AND tenant_id = ?', [item.product_id, tenantId]);
        if (product && product.track_stock) {
          db.run('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?', [item.quantity, now, product.id]);
          require('./inventory').mirror({
            tenantId,
            productId: product.id,
            delta: item.quantity,
            reason: 'sale_return',
            referenceType: 'order',
            referenceId: orderId,
            note: 'إلغاء طلب — رجوع مخزون',
            req
          });
        }
      }
    }
  });
  require('../core/audit').log(req, { action: 'store.order_status', entityType: 'order', entityId: orderId, tenantId, meta: { from: order.status, to: status } });
  return getOrder(tenantId, orderId);
}

function orderByNumber(tenantId, number) {
  return db.get('SELECT * FROM orders WHERE tenant_id = ? AND number = ?', [tenantId, number]);
}

// ── Coupons ────────────────────────────────────────────────────────────────
function listCoupons(tenantId) {
  return db.all('SELECT * FROM coupons WHERE tenant_id = ? ORDER BY created_at DESC', [tenantId]);
}

function createCoupon({ tenantId, data, req }) {
  // Coupons are a plan feature: the screen may show the form, the server decides.
  require('./entitlements').assertWithin(tenantId, 'coupons', 'كوبون');
  const code = String(data.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,24}$/.test(code)) throw new Error('Coupon code must be 3-24 letters or digits');
  const kind = data.kind === 'fixed' ? 'fixed' : 'percent';
  const value = Math.max(1, Math.round(Number(data.value) || 0));
  if (kind === 'percent' && value > 100) throw new Error('Percentage cannot exceed 100');
  if (db.get('SELECT 1 AS x FROM coupons WHERE tenant_id = ? AND code = ?', [tenantId, code])) throw new Error('Coupon already exists');
  const id = security.randomId('cpn');
  db.run(
    `INSERT INTO coupons (id, tenant_id, code, kind, value, min_total, is_active, expires_at, usage_limit, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    [
      id,
      tenantId,
      code,
      kind,
      value,
      Math.max(0, Math.round(Number(data.min_total) || 0)),
      data.expires_at || null,
      data.usage_limit ? Math.max(1, Math.round(Number(data.usage_limit))) : null,
      new Date().toISOString()
    ]
  );
  require('../core/audit').log(req, { action: 'store.coupon_created', entityType: 'coupon', entityId: id, tenantId, meta: { code, kind, value } });
  return db.get('SELECT * FROM coupons WHERE id = ?', [id]);
}

function toggleCoupon({ tenantId, couponId, isActive, req }) {
  const coupon = db.get('SELECT * FROM coupons WHERE id = ? AND tenant_id = ?', [couponId, tenantId]);
  if (!coupon) throw new Error('Coupon not found');
  db.run('UPDATE coupons SET is_active = ? WHERE id = ? AND tenant_id = ?', [isActive ? 1 : 0, couponId, tenantId]);
  require('../core/audit').log(req, { action: 'store.coupon_toggled', entityType: 'coupon', entityId: couponId, tenantId, meta: { isActive } });
  return db.get('SELECT * FROM coupons WHERE id = ?', [couponId]);
}

// ── Reports ────────────────────────────────────────────────────────────────
/**
 * The shop's numbers over a period.
 *
 * Every figure is defined on the screen as well as computed here: sales are the
 * totals of orders that are not cancelled, cost is the cost recorded on each
 * sold line (falling back to the product's cost when the line has none), and
 * profit is what is left after that cost. Shipping collected is shown apart
 * because it is not the shop's money.
 */
function salesReport(tenantId, { from = '', to = '' } = {}) {
  const params = [tenantId];
  let where = "WHERE o.tenant_id = ? AND o.status <> 'cancelled' AND coalesce(o.source, 'store') <> 'ship_intake'";
  if (from) { where += ' AND o.created_at >= ?'; params.push(from); }
  if (to) { where += ' AND o.created_at <= ?'; params.push(`${to}T23:59:59.999Z`); }
  const head = db.get(
    `SELECT count(*) AS orders, coalesce(sum(o.total), 0) AS revenue, coalesce(sum(o.subtotal), 0) AS goods,
            coalesce(sum(o.shipping_fee), 0) AS shipping, coalesce(sum(o.discount), 0) AS discount
       FROM orders o ${where}`,
    params
  );
  const cost = db.get(
    `SELECT coalesce(sum(coalesce(i.unit_cost, p.cost, 0) * i.quantity), 0) AS cost
       FROM order_items i
       JOIN orders o ON o.id = i.order_id
       LEFT JOIN products p ON p.id = i.product_id
       ${where}`,
    params
  );
  const top = db.all(
    `SELECT i.name, sum(i.quantity) AS units, sum(i.line_total) AS revenue,
            sum(coalesce(i.unit_cost, p.cost, 0) * i.quantity) AS cost
       FROM order_items i
       JOIN orders o ON o.id = i.order_id
       LEFT JOIN products p ON p.id = i.product_id
       ${where}
      GROUP BY i.name ORDER BY revenue DESC LIMIT 8`,
    params
  );
  const cancelled = db.get(
    `SELECT count(*) AS c FROM orders o WHERE o.tenant_id = ? AND o.status = 'cancelled' AND coalesce(o.source, 'store') <> 'ship_intake'
      ${from ? 'AND o.created_at >= ?' : ''} ${to ? 'AND o.created_at <= ?' : ''}`,
    [tenantId, ...(from ? [from] : []), ...(to ? [`${to}T23:59:59.999Z`] : [])]
  ).c;
  const orders = Number(head.orders);
  const revenue = Number(head.revenue);
  const goodsCost = Number(cost.cost);
  return {
    orders,
    revenue,
    goods: Number(head.goods),
    shipping: Number(head.shipping),
    discount: Number(head.discount),
    cost: goodsCost,
    profit: Number(head.goods) - goodsCost,
    average: orders ? Math.round(revenue / orders) : 0,
    cancelled: Number(cancelled),
    top: top.map((row) => ({ name: row.name, units: Number(row.units), revenue: Number(row.revenue), profit: Number(row.revenue) - Number(row.cost || 0) }))
  };
}

/** What is on the shelf right now, and what moved over the period. */
function stockReport(tenantId, { from = '', to = '' } = {}) {
  const totals = db.get(
    `SELECT count(*) AS products,
            coalesce(sum(CASE WHEN track_stock = 1 THEN stock ELSE 0 END), 0) AS units,
            coalesce(sum(CASE WHEN track_stock = 1 THEN stock * coalesce(cost, 0) ELSE 0 END), 0) AS value
       FROM products WHERE tenant_id = ? AND is_active = 1`,
    [tenantId]
  );
  const low = db.all(
    `SELECT name, stock FROM products
      WHERE tenant_id = ? AND is_active = 1 AND track_stock = 1 AND stock <= 5
      ORDER BY stock ASC, name LIMIT 10`,
    [tenantId]
  );
  const params = [tenantId];
  let where = 'WHERE tenant_id = ?';
  if (from) { where += ' AND created_at >= ?'; params.push(from); }
  if (to) { where += ' AND created_at <= ?'; params.push(`${to}T23:59:59.999Z`); }
  const moved = db.get(`SELECT count(*) AS c, coalesce(sum(abs(delta)), 0) AS units FROM inventory_movements ${where}`, params);
  return {
    products: Number(totals.products),
    units: Number(totals.units),
    value: Number(totals.value),
    low: low.map((row) => ({ name: row.name, stock: Number(row.stock) })),
    movements: Number(moved.c),
    movedUnits: Number(moved.units)
  };
}

// ── Customers and reviews ──────────────────────────────────────────────────
/**
 * The merchant's customers.
 *
 * The figures on the screen are counted from the orders themselves rather than
 * read from the denormalised columns on the customer row, so a cancelled order
 * never inflates what a customer is worth and a stale total cannot survive.
 */
function listCustomers(tenantId, { q = '', page = 1, perPage = 20 } = {}) {
  const params = [tenantId];
  let where = 'WHERE c.tenant_id = ?';
  if (q) {
    where += ' AND (c.full_name LIKE ? OR c.email LIKE ? OR c.phone LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const total = db.get(`SELECT count(*) AS c FROM store_customers c ${where}`, params).c;
  const rows = db.all(
    `SELECT c.*,
       (SELECT count(*) FROM orders o WHERE o.customer_id = c.id AND o.tenant_id = c.tenant_id AND o.status <> 'cancelled') AS live_orders,
       (SELECT coalesce(sum(o.total), 0) FROM orders o WHERE o.customer_id = c.id AND o.tenant_id = c.tenant_id AND o.status <> 'cancelled') AS live_spent,
       (SELECT max(o.created_at) FROM orders o WHERE o.customer_id = c.id AND o.tenant_id = c.tenant_id) AS last_order_at
     FROM store_customers c
     ${where}
     ORDER BY live_spent DESC, c.created_at DESC
     LIMIT ? OFFSET ?`,
    [...params, perPage, (page - 1) * perPage]
  );
  return { rows, total, page, perPage, pages: Math.max(1, Math.ceil(total / perPage)) };
}

/** The three numbers at the top of the customers screen, over the whole list. */
function customersSummary(tenantId) {
  const row = db.get(
    `SELECT
       (SELECT count(*) FROM store_customers WHERE tenant_id = ?) AS total,
       (SELECT count(*) FROM (
          SELECT o.customer_id FROM orders o
           WHERE o.tenant_id = ? AND o.customer_id IS NOT NULL AND o.status <> 'cancelled'
           GROUP BY o.customer_id HAVING count(*) > 1) AS repeaters) AS repeat,
       (SELECT coalesce(sum(o.total), 0) FROM orders o
          WHERE o.tenant_id = ? AND o.customer_id IS NOT NULL AND o.status <> 'cancelled') AS spent`,
    [tenantId, tenantId, tenantId]
  );
  return { total: Number(row.total), repeat: Number(row.repeat), spent: Number(row.spent) };
}

function addReview(store, { productId, name, rating, body }) {
  const product = db.get('SELECT * FROM products WHERE id = ? AND tenant_id = ?', [productId, store.tenant_id]);
  if (!product) throw new Error('Product not found');
  const clean = validate.text(name, { min: 2, max: 80 });
  const stars = Math.max(1, Math.min(5, Math.round(Number(rating) || 5)));
  if (!clean) throw new Error('Name is required');
  db.run('INSERT INTO reviews (id, tenant_id, product_id, customer_name, rating, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    security.randomId('rev'),
    store.tenant_id,
    productId,
    clean,
    stars,
    validate.text(body, { max: 1000 }),
    new Date().toISOString()
  ]);
  return true;
}

/**
 * Every figure the merchant dashboard shows, computed from this tenant's own
 * rows. The definitions are printed on the card itself so nobody has to guess:
 * sales are the totals of orders that are not cancelled, profit is sales minus
 * the cost of the lines sold, and money is only "collected" for orders that
 * reached delivered.
 */
function storeStats(tenantId) {
  // Six statements, not twenty. Each of these used to be its own query - one per
  // order status, one per product count - and every query here holds the
  // process until it returns, so the dashboard paid for all of them in a row.
  // The same numbers come back from one statement with FILTER, which is also
  // where the database is fastest at counting.
  const NOT_INTAKE = "coalesce(source, 'store') <> 'ship_intake'";
  const statusRows = db.all(
    `SELECT status, count(*) AS c FROM orders WHERE tenant_id = ? AND ${NOT_INTAKE} GROUP BY status`,
    [tenantId]
  );
  const byStatus = {};
  for (const status of STATUSES) byStatus[status] = 0;
  for (const row of statusRows) byStatus[row.status] = Number(row.c);
  const totals = db.get(
    `SELECT count(*) AS orders,
            coalesce(sum(total) FILTER (WHERE status <> 'cancelled'), 0) AS sales,
            coalesce(sum(total) FILTER (WHERE status = 'delivered'), 0) AS collected
       FROM orders WHERE tenant_id = ? AND ${NOT_INTAKE}`,
    [tenantId]
  );
  // Profit is computed only from order lines whose product carries a recorded
  // cost. A line with no cost is not worth zero cost: it is unknown, and treating
  // it as free is what makes a profit figure read higher than the sales it came
  // from. Those lines are counted instead, so the card can say what it measures.
  const costed = db.get(
    `SELECT coalesce(sum(i.unit_price * i.quantity) FILTER (WHERE i.unit_cost IS NOT NULL), 0) AS sales,
            coalesce(sum(i.unit_cost * i.quantity) FILTER (WHERE i.unit_cost IS NOT NULL), 0) AS cogs,
            count(*) FILTER (WHERE i.unit_cost IS NULL) AS missing
       FROM order_items i
       JOIN orders o ON o.id = i.order_id
      WHERE o.tenant_id = ? AND o.status <> 'cancelled' AND coalesce(o.source, 'store') <> 'ship_intake'`,
    [tenantId]
  );
  const products = db.get(
    `SELECT count(*) AS total,
            count(*) FILTER (WHERE is_active = 1) AS active,
            count(*) FILTER (WHERE track_stock = 1 AND stock > 0 AND stock <= 5) AS low,
            count(*) FILTER (WHERE track_stock = 1 AND stock <= 0) AS out
       FROM products WHERE tenant_id = ?`,
    [tenantId]
  );
  const customers = db.get('SELECT count(*) AS c FROM store_customers WHERE tenant_id = ?', [tenantId]).c;
  const series = db.all(
    `SELECT substr(created_at, 1, 10) AS day, coalesce(sum(total),0) AS total, count(*) AS orders
       FROM orders WHERE tenant_id = ? AND status <> 'cancelled' AND coalesce(source, 'store') <> 'ship_intake'
      GROUP BY day ORDER BY day DESC LIMIT 14`, [tenantId]).reverse();
  const costedRevenue = Number(costed.sales || 0);
  const costOfGoods = Number(costed.cogs || 0);
  return {
    products: Number(products.total),
    activeProducts: Number(products.active),
    orders: Number(totals.orders),
    newOrders: byStatus.new,
    byStatus,
    revenue: Number(totals.sales || 0),
    costedRevenue,
    costOfGoods,
    profit: costedRevenue - costOfGoods,
    linesMissingCost: Number(costed.missing || 0),
    collected: Number(totals.collected || 0),
    customers: Number(customers),
    lowStock: Number(products.low),
    outOfStock: Number(products.out),
    returns: byStatus.cancelled,
    series
  };
}

module.exports = {
  salesReport,
  stockReport,
  listCustomers,
  customersSummary,
  shippingQuote,
  deliveryCities,
  getSettings,
  ensureStore,
  updateSettings,
  updateIdentity,
  setStoreMedia,
  verifyDomain,
  identityOf,
  homeSections,
  featuredIds,
  featuredProducts,
  pickedProducts,
  previewProduct,
  bestSellers,
  newArrivals,
  announcement,
  domainRecords,
  normalizeDomain,
  fontFor,
  SHOP_FONTS,
  HOME_SECTIONS,
  storeBySlug,
  listCategories,
  createCategory,
  deleteCategory,
  listProducts,
  getProduct,
  saveProduct,
  productImages,
  attachProductImage,
  removeProductImage,
  mediaUrl,
  deleteProduct,
  storefront,
  storefrontProducts,
  storefrontProduct,
  cartContents,
  addToCart,
  removeFromCart,
  checkout,
  couponFor,
  listOrders,
  getOrder,
  setOrderStatus,
  orderByNumber,
  listCoupons,
  createCoupon,
  toggleCoupon,
  listCustomers,
  addReview,
  storeStats,
  nextStatuses,
  TRANSITIONS,
  STATUSES
};
