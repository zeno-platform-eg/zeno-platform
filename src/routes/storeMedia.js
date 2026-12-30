'use strict';
/**
 * Store media uploads: the shop logo, the shop cover, and product pictures.
 *
 * The browser posts the file itself as the request body with its own image
 * content type, so there is no multipart parser to get wrong: the bytes that
 * arrive are the bytes that are stored. The route is mounted before the page
 * CSRF middleware because that middleware reads a parsed form body; the CSRF
 * token travels in the x-csrf-token header instead and is checked here against
 * the session.
 */
const express = require('express');
const fs = require('node:fs');
const nodePath = require('node:path');
const security = require('../core/security');
const rbac = require('../core/rbac');
const store = require('../services/store');

const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const UPLOAD_ROOT = require('../core/paths').uploadsRoot();

const router = express.Router();

function saveBody(req) {
  const ext = IMAGE_TYPES[String(req.headers['content-type'] || '').split(';')[0].trim()];
  if (!ext) return { error: 'only JPEG, PNG or WebP images are accepted' };
  if (!req.body || !req.body.length) return { error: 'the file arrived empty' };
  if (req.body.length > 6 * 1024 * 1024) return { error: 'the image is larger than 6 MB' };
  const dir = nodePath.join(UPLOAD_ROOT, String(req.session.tenantId));
  fs.mkdirSync(dir, { recursive: true });
  const name = `${security.randomToken(12)}.${ext}`;
  fs.writeFileSync(nodePath.join(dir, name), req.body);
  return { url: `/assets/uploads/${req.session.tenantId}/${name}` };
}

function guard(req, res, permission) {
  if (!req.session || !req.session.tenantId || !req.user) {
    res.status(401).json({ error: 'sign in again' });
    return false;
  }
  if (req.headers['x-csrf-token'] !== req.session.csrfToken) {
    res.status(403).json({ error: 'reload the page and try again' });
    return false;
  }
  if (permission && !rbac.can(req, permission)) {
    res.status(403).json({ error: 'this account cannot change store media' });
    return false;
  }
  return true;
}

const raw = express.raw({ type: Object.keys(IMAGE_TYPES), limit: '7mb' });

router.post('/upload', raw, (req, res) => {
  if (!guard(req, res, 'app.store.settings')) return;
  const saved = saveBody(req);
  if (saved.error) return res.status(400).json({ error: saved.error });
  // A logo or a cover is part of the store's identity and the field promises it
  // shows in the shop at once, so the store row takes it here. Product pictures
  // stay staged until the product is saved, which is what their screen says.
  const kind = String(req.query.kind || '');
  const applied = kind === 'logo' || kind === 'cover';
  if (applied) {
    try {
      store.setStoreMedia({ tenantId: req.session.tenantId, kind, url: saved.url, req });
    } catch (err) {
      return res.status(409).json({ error: 'الصورة اترفعت بس المتجر مارضيش يستقبلها، جرّب تاني' });
    }
  }
  return res.json({ url: saved.url, applied });
});

router.post('/products/:id/images', raw, (req, res, next) => {
  try {
    if (!guard(req, res, 'app.store.products')) return;
    const saved = saveBody(req);
    if (saved.error) return res.status(400).json({ error: saved.error });
    const images = store.attachProductImage({
      tenantId: req.session.tenantId,
      productId: req.params.id,
      url: saved.url,
      actor: req.user,
      req
    });
    return res.json({ url: saved.url, images });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
