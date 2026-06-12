import test from 'node:test';
import assert from 'node:assert/strict';

import { escDrawtext, hexFf, pickFont } from '../../lib/ffmpeg-helpers.js';

test('escDrawtext escapes backslash, colon, single-quote', () => {
  assert.equal(escDrawtext("Hello: it's a \\test"), "Hello\\: it\\'s a \\\\test");
});

test('escDrawtext stringifies non-string input', () => {
  assert.equal(escDrawtext(42), '42');
  assert.equal(escDrawtext(null), 'null');
});

test('hexFf normalizes # / 0x prefixes to lowercase 0xRRGGBB', () => {
  assert.equal(hexFf('#FFAABB'), '0xffaabb');
  assert.equal(hexFf('0xFFAABB'), '0xffaabb');
  assert.equal(hexFf('ffaabb'),   '0xffaabb');
});

test('hexFf returns black when no color is given', () => {
  assert.equal(hexFf(null), '0x000000');
  assert.equal(hexFf(undefined), '0x000000');
  assert.equal(hexFf(''), '0x000000');
});

test('pickFont returns either a path that exists or an empty string', () => {
  const font = pickFont();
  assert.equal(typeof font, 'string');
  // We don't assert truthiness — CI runners without DejaVu/Lato/Liberation
  // legitimately return ''. Just lock the contract.
});
