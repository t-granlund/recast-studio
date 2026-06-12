import test from 'node:test';
import assert from 'node:assert/strict';

import { buildMetadataFile, buildChapterList } from '../../lib/compose/chapters.js';

test('buildMetadataFile emits FFMETADATA1 + one [CHAPTER] block per chapter', () => {
  const meta = buildMetadataFile('My video', [
    { title: 'Intro',    startMs: 0,     endMs: 5000  },
    { title: 'Outro',    startMs: 5000,  endMs: 10000 },
  ]);
  assert.match(meta, /^;FFMETADATA1/);
  assert.match(meta, /title=My video/);
  // Two [CHAPTER] blocks
  assert.equal((meta.match(/\[CHAPTER\]/g) || []).length, 2);
  assert.match(meta, /START=0\nEND=5000\ntitle=Intro/);
  assert.match(meta, /START=5000\nEND=10000\ntitle=Outro/);
});

test('buildChapterList accumulates durations and skips segments without a chapter title', () => {
  const chapters = buildChapterList([
    { durationMs: 3000, chapter: 'Intro' },
    { durationMs: 5000 },                       // unnamed gap
    { durationMs: 2000, chapter: 'Outro' },
  ]);
  assert.deepEqual(chapters, [
    { title: 'Intro', startMs: 0,    endMs: 3000 },
    { title: 'Outro', startMs: 8000, endMs: 10000 },
  ]);
});
