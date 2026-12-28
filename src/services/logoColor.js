'use strict';
/**
 * The tenant's accent, taken from their logo.
 *
 * White label means their mark sets the colour, not their settings page: if they
 * upload a logo, the accent on their screens is the logo's own dominant colour.
 * Only PNG is read here (8-bit, RGB or RGBA, the two shapes an uploaded mark is
 * almost always in); anything else falls back to the colour they chose, and the
 * fallback is stated rather than hidden.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

function readPng(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat = [];
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[12] !== 0) return null; // interlaced
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || !width || !height) return null;
  const channels = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  let pos = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[pos];
    pos += 1;
    const line = raw.subarray(pos, pos + stride);
    pos += stride;
    const prev = y === 0 ? Buffer.alloc(stride) : out.subarray((y - 1) * stride, y * stride);
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let value = line[x];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = value & 0xff;
    }
  }
  return { width, height, channels, pixels: out };
}

function hex(r, g, b) {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The dominant colour of a logo, ignoring transparency and near-neutral pixels
 * so a black or white wordmark does not become the accent.
 */
function dominant(filePath) {
  const image = readPng(filePath);
  if (!image) return null;
  const { channels, pixels } = image;
  const buckets = new Map();
  for (let i = 0; i < pixels.length; i += channels) {
    const alpha = channels === 4 ? pixels[i + 3] : 255;
    if (alpha < 128) continue;
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max - min < 28) continue; // grey, black or white: not a brand colour
    if (max < 40) continue;
    const key = `${r >> 4}-${g >> 4}-${b >> 4}`;
    const bucket = buckets.get(key) || { r: 0, g: 0, b: 0, n: 0 };
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    bucket.n += 1;
    buckets.set(key, bucket);
  }
  let best = null;
  for (const bucket of buckets.values()) {
    if (!best || bucket.n > best.n) best = bucket;
  }
  if (!best) return null;
  return hex(best.r / best.n, best.g / best.n, best.b / best.n);
}

/** Resolve a stored logo URL to a file on disk, when it is one of ours. */
function localPathFor(logoUrl, publicDir) {
  const value = String(logoUrl || '');
  if (!value.startsWith('/')) return null;
  const clean = value.split('?')[0];
  const target = path.join(publicDir, clean);
  const root = path.resolve(publicDir);
  if (!path.resolve(target).startsWith(root)) return null;
  return fs.existsSync(target) ? target : null;
}

module.exports = { dominant, readPng, localPathFor, hex };
