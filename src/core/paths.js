'use strict';
/**
 * Where uploaded pictures live.
 *
 * The container is replaced on every deploy, so a file written inside the
 * application directory is gone the next time the site boots — a logo a customer
 * uploaded would turn into a broken image. The platform therefore writes uploads
 * to its persistent volume when one is mounted (/data on Railway) and only falls
 * back to the application directory when there is none, as in tests.
 */
const fs = require('node:fs');
const path = require('node:path');

const VOLUME = process.env.DATA_DIR || '/data';

function hasVolume() {
  try {
    return fs.existsSync(VOLUME) && fs.statSync(VOLUME).isDirectory();
  } catch (_) {
    return false;
  }
}

/** The directory uploads are written to and served from. */
function uploadsRoot() {
  return hasVolume() ? path.join(VOLUME, 'uploads') : path.join(__dirname, '..', 'public', 'uploads');
}

module.exports = { uploadsRoot, hasVolume, VOLUME };
