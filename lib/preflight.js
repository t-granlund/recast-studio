// Preflight: detect missing system prerequisites before a long-running command
// burns minutes of work. Each check throws a single-line Error whose message
// is meant to be printed verbatim and includes the exact install command.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

function which(bin) {
  try {
    execFileSync('command', ['-v', bin], { stdio: ['ignore', 'ignore', 'ignore'] });
    return true;
  } catch {
    try {
      execFileSync(bin, ['-version'], { stdio: ['ignore', 'ignore', 'ignore'] });
      return true;
    } catch {
      return false;
    }
  }
}

export function checkFfmpeg() {
  if (!which('ffmpeg')) {
    throw new Error(
      'ffmpeg not found on PATH.\n' +
      '  macOS:    brew install ffmpeg\n' +
      '  Debian:   sudo apt-get install -y ffmpeg\n' +
      '  Windows:  https://www.gyan.dev/ffmpeg/builds/'
    );
  }
}

// Playwright caches its bundled browsers under PLAYWRIGHT_BROWSERS_PATH (if
// set) or platform-specific defaults. We just look for any chromium-* dir so
// the check is cheap and doesn't import the (large) playwright package.
export function checkChromium() {
  const candidates = [];
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) candidates.push(process.env.PLAYWRIGHT_BROWSERS_PATH);
  if (process.platform === 'darwin') candidates.push(path.join(os.homedir(), 'Library/Caches/ms-playwright'));
  else if (process.platform === 'win32') candidates.push(path.join(os.homedir(), 'AppData/Local/ms-playwright'));
  else candidates.push(path.join(os.homedir(), '.cache/ms-playwright'));

  for (const dir of candidates) {
    try {
      const entries = fs.readdirSync(dir);
      if (entries.some((e) => e.startsWith('chromium'))) return;
    } catch { /* dir missing */ }
  }
  throw new Error(
    'Playwright Chromium not installed. Run:\n' +
    '  npx playwright install chromium'
  );
}

export function preflight({ ffmpeg = false, chromium = false } = {}) {
  if (ffmpeg) checkFfmpeg();
  if (chromium) checkChromium();
}
