import test from 'node:test';
import assert from 'node:assert/strict';

import { hexToAss, msToAssTime } from '../../lib/captions/ass-renderer.js';

test('hexToAss converts #RRGGBB to ASS &HAABBGGRR (reversed channels)', () => {
  // C9 A9 61 → reversed BGR → 61 A9 C9
  assert.equal(hexToAss('#C9A961'), '&H0061A9C9');
});

test('hexToAss expands the short #RGB form', () => {
  assert.equal(hexToAss('#fff'), '&H00FFFFFF');
});

test('hexToAss respects the alpha override', () => {
  assert.equal(hexToAss('#000000', 'A0'), '&HA0000000');
});

test('msToAssTime formats H:MM:SS.cc with zero-padding', () => {
  assert.equal(msToAssTime(0),       '0:00:00.00');
  assert.equal(msToAssTime(1234),    '0:00:01.23');
  assert.equal(msToAssTime(61_500),  '0:01:01.50');
  assert.equal(msToAssTime(3_660_010), '1:01:00.01');
});
