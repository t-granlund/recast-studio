import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { parseSRT, srtToWords, srtToCueWords } from '../../lib/captions/words.js';

const SAMPLE_SRT = `1
00:00:00,000 --> 00:00:02,000
Hello world.

2
00:00:02,500 --> 00:00:05,000
This is the second cue with a longer line.
`;

test('parseSRT extracts every cue with start/end ms and text', () => {
  const cues = parseSRT(SAMPLE_SRT);
  assert.equal(cues.length, 2);
  assert.deepEqual(
    cues.map(({ startMs, endMs, text }) => ({ startMs, endMs, text })),
    [
      { startMs: 0,    endMs: 2000, text: 'Hello world.' },
      { startMs: 2500, endMs: 5000, text: 'This is the second cue with a longer line.' },
    ],
  );
});

test('parseSRT tolerates "." as decimal separator and HTML tags', () => {
  const srt = `1
00:00:01.000 --> 00:00:02.000
<i>tagged</i>
`;
  const cues = parseSRT(srt);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].text, 'tagged');
});

test('srtToWords distributes timing inside the cue window', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'recast-test-words-'));
  try {
    const srtPath = path.join(tmp, 'sample.srt');
    writeFileSync(srtPath, SAMPLE_SRT);
    const words = srtToWords(srtPath);
    assert.ok(words.length >= 9, `expected >=9 words, got ${words.length}`);
    // Every word's timing must stay within its cue's [startMs, endMs] window.
    for (const w of words) {
      assert.ok(w.startMs <= w.endMs);
      assert.ok(w.endMs <= 5000);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('srtToCueWords groups words back under each cue', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'recast-test-cue-words-'));
  try {
    const srtPath = path.join(tmp, 'sample.srt');
    writeFileSync(srtPath, SAMPLE_SRT);
    const cueWords = srtToCueWords(srtPath);
    assert.equal(cueWords.length, 2);
    assert.ok(cueWords[0].words.length >= 1);
    assert.equal(cueWords[0].startMs, 0);
    assert.equal(cueWords[1].startMs, 2500);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
