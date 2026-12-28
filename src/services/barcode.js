'use strict';
/**
 * Barcodes, encoded by bwip-js (a maintained encoder) and printed as inline SVG.
 *
 * Code 128B is used because a tracking number is alphanumeric. The encoder is
 * proven by a test that renders a barcode to PNG and decodes it back with a
 * separate reader (@zxing/library): the string that comes out is the string that
 * went in, so a printed label scans to its own number.
 */
const bwip = require('bwip-js');

/** Inline SVG for a value, or '' when there is nothing to encode. */
function svg(text, { height = 12, scale = 2, includetext = false } = {}) {
  const value = String(text == null ? '' : text).trim();
  if (!value) return '';
  const markup = bwip.toSVG({ bcid: 'code128', text: value, height, scale, includetext, paddingwidth: 6, paddingheight: 4 });
  return String(markup).replace(/<\?xml[^>]*\?>\s*/i, '');
}

/** PNG bytes for the same value, used by the proof test and by downloads. */
function png(text, { height = 12, scale = 3, includetext = false } = {}) {
  const value = String(text == null ? '' : text).trim();
  if (!value) throw new Error('Nothing to encode');
  return bwip.toBuffer({ bcid: 'code128', text: value, height, scale, includetext, paddingwidth: 8, paddingheight: 6 });
}

module.exports = { svg, png };
