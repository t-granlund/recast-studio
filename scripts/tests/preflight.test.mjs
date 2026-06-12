import test from 'node:test';
import assert from 'node:assert/strict';

import { checkFfmpeg, checkChromium, preflight } from '../../lib/preflight.js';

const PATH_BACKUP = process.env.PATH;
const PWB_BACKUP = process.env.PLAYWRIGHT_BROWSERS_PATH;

test.afterEach(() => {
  process.env.PATH = PATH_BACKUP;
  if (PWB_BACKUP === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
  else process.env.PLAYWRIGHT_BROWSERS_PATH = PWB_BACKUP;
});

test('checkFfmpeg throws with the install commands when ffmpeg is missing', () => {
  process.env.PATH = '/nonexistent-path';
  assert.throws(() => checkFfmpeg(), (e) => {
    assert.match(e.message, /ffmpeg not found/);
    assert.match(e.message, /brew install ffmpeg/);
    assert.match(e.message, /apt-get install/);
    return true;
  });
});

test('checkChromium throws when no chromium dir exists', () => {
  // Point PLAYWRIGHT_BROWSERS_PATH at a guaranteed-empty location.
  process.env.PLAYWRIGHT_BROWSERS_PATH = '/nonexistent-pw-cache-xyz';
  assert.throws(() => checkChromium(), /npx playwright install chromium/);
});

test('preflight is a no-op when neither check is requested', () => {
  process.env.PATH = '/nonexistent-path';
  process.env.PLAYWRIGHT_BROWSERS_PATH = '/nonexistent-pw-cache-xyz';
  preflight(); // no flags → no checks → no throw
  preflight({});
});

test('preflight aggregates only the requested checks', () => {
  process.env.PATH = '/nonexistent-path';
  // ffmpeg missing, chromium not asked → throws on ffmpeg
  assert.throws(() => preflight({ ffmpeg: true }), /ffmpeg not found/);
  // chromium asked, ffmpeg not asked → throws on chromium
  process.env.PLAYWRIGHT_BROWSERS_PATH = '/nonexistent-pw-cache-xyz';
  assert.throws(() => preflight({ chromium: true }), /chromium/);
});
