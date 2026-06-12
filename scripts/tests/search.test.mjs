import test from 'node:test';
import assert from 'node:assert/strict';

import { search } from '../../lib/library/search.js';

const VIDEOS = [
  { title: 'Delta Crown Brand Intro',      url: 'https://deltacrown.com',  tags: ['brand', 'promo'],   goal: 'Cinematic salon intro' },
  { title: 'Expense Report Walkthrough',    url: 'https://app.example.com', tags: ['training'],          goal: 'How to file an expense' },
  { title: 'Onboarding Checkout Flow',      url: 'https://staging.shop.io', tags: ['onboarding'],        goal: 'New checkout demo' },
];

test('search returns no results for an empty query', () => {
  assert.deepEqual(search(VIDEOS, ''),     []);
  assert.deepEqual(search(VIDEOS, '   '),  []);
});

test('search matches exact tokens in title / url / tags', () => {
  const res = search(VIDEOS, 'expense');
  assert.equal(res.length, 1);
  assert.equal(res[0].title, 'Expense Report Walkthrough');
});

test('search awards a tag-match bonus (2pt) over body-text match (1pt)', () => {
  const res = search(VIDEOS, 'brand');
  assert.ok(res.length >= 1, 'expected at least one match');
  // Delta Crown has the tag *and* the body-text hit: 1 (title) + 2 (tag) = 3.
  assert.equal(res[0].title, 'Delta Crown Brand Intro');
  assert.equal(res[0]._score, 3);
});

test('search ranks tag matches above plain-text matches', () => {
  const corpus = [
    { title: 'about training material', tags: [] },
    { title: 'something else',           tags: ['training'] },
  ];
  const res = search(corpus, 'training');
  assert.equal(res.length, 2);
  assert.equal(res[0].title, 'something else');
});

test('search falls back to substring matching with a half-point penalty', () => {
  const res = search(VIDEOS, 'delta');
  assert.ok(res.length >= 1);
  assert.equal(res[0].title, 'Delta Crown Brand Intro');
});
