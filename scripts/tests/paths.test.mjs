import test from 'node:test';
import assert from 'node:assert/strict';

import { domainFromUrl } from '../../lib/paths.js';

test('domainFromUrl returns the hostname for a normal URL', () => {
  assert.equal(domainFromUrl('https://example.com/foo'), 'example.com');
});

test('domainFromUrl strips the leading www.', () => {
  assert.equal(domainFromUrl('https://www.deltacrown.com'), 'deltacrown.com');
});

test('domainFromUrl returns "unknown" for an unparseable URL', () => {
  assert.equal(domainFromUrl('not a url'), 'unknown');
});

test('domainFromUrl handles non-http schemes (returns the hostname literally)', () => {
  assert.equal(domainFromUrl('ftp://files.example.com/x'), 'files.example.com');
});
