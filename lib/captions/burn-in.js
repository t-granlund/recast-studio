/**
 * burn-in.js
 * Burn an .ass subtitle file into a video using ffmpeg's libass subtitles filter.
 *
 * Falls back to a drawtext-based approach if libass is unavailable (rare on modern builds).
 *
 * Requirements:
 *   - ffmpeg compiled with --enable-libass (standard on most distros)
 *   - The .ass file must exist at the path provided
 */

import { execSync, spawnSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';

// ---------------------------------------------------------------------------
// Capability detection
// ---------------------------------------------------------------------------

/**
 * Check whether the installed ffmpeg has libass subtitles filter support.
 * @returns {boolean}
 */
export function hasLibass() {
  try {
    const result = execSync('ffmpeg -filters 2>&1', { encoding: 'utf8' });
    return /subtitles/.test(result);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Main burn-in function
// ---------------------------------------------------------------------------

/**
 * Burn .ass subtitles into a video file.
 *
 * @param {object} opts
 * @param {string}  opts.inputVideo    Path to the source video (e.g. output/raw.mp4)
 * @param {string}  opts.assFile       Path to the .ass subtitle file
 * @param {string}  opts.outputVideo   Path for the output video
 * @param {number}  [opts.crf=18]      libx264 CRF quality (lower = better, 18 is near-lossless)
 * @param {boolean} [opts.verbose=false] Pass to see ffmpeg output
 * @returns {{ success: boolean, command: string, error?: string }}
 */
export function burnIn(opts) {
  const {
    inputVideo,
    assFile,
    outputVideo,
    crf = 18,
    verbose = false,
  } = opts;

  if (!existsSync(inputVideo)) {
    return { success: false, command: '', error: `Input video not found: ${inputVideo}` };
  }
  if (!existsSync(assFile)) {
    return { success: false, command: '', error: `ASS file not found: ${assFile}` };
  }

  if (hasLibass()) {
    return _burnInLibass({ inputVideo, assFile, outputVideo, crf, verbose });
  } else {
    console.warn('[burn-in] libass not detected — falling back to drawtext (slower, simpler)');
    return _burnInDrawtext({ inputVideo, assFile, outputVideo, crf, verbose });
  }
}

// ---------------------------------------------------------------------------
// libass path (preferred)
// ---------------------------------------------------------------------------

function _burnInLibass({ inputVideo, assFile, outputVideo, crf, verbose }) {
  // Escape the ass path for ffmpeg filter string (colons need escaping on all platforms)
  const escapedAss = assFile
    .replace(/\\/g, '/')       // normalize to forward slashes
    .replace(/:/g, '\\:');     // escape colons

  const filterStr = `subtitles=${escapedAss}:fontsdir=/usr/share/fonts`;

  const args = [
    '-y',
    '-i', inputVideo,
    '-vf', filterStr,
    '-c:v', 'libx264',
    '-preset', 'fast',
    '-crf', String(crf),
    '-c:a', 'copy',
    outputVideo,
  ];

  const command = `ffmpeg ${args.join(' ')}`;
  if (verbose) console.log('[burn-in] Running:', command);

  const result = spawnSync('ffmpeg', args, {
    encoding: 'utf8',
    stdio: verbose ? 'inherit' : 'pipe',
  });

  if (result.status !== 0) {
    const stderr = (result.stderr || '').slice(-3000);
    return { success: false, command, error: `ffmpeg exited with code ${result.status}\n${stderr}` };
  }

  return { success: true, command };
}

// ---------------------------------------------------------------------------
// drawtext fallback (no libass needed)
// ---------------------------------------------------------------------------

/**
 * Convert ASS time "H:MM:SS.cs" to decimal seconds.
 * @param {string} t
 * @returns {number}
 */
function _assTimeToSec(t) {
  const [hms, cs] = t.split('.');
  const [h, m, s] = hms.split(':').map(Number);
  return h * 3600 + m * 60 + s + Number(cs) / 100;
}

/**
 * Fallback: generate a drawtext filter chain by parsing the .ass [Events] section.
 * No color transitions or scaling — but guarantees output on any ffmpeg build.
 *
 * NOTE: With many caption events this filter chain can become very long.
 * ffmpeg may silently truncate it. For best results use the libass path.
 */
function _burnInDrawtext({ inputVideo, assFile, outputVideo, crf, verbose }) {
  const content = readFileSync(assFile, 'utf8');

  const dialoguePattern =
    /^Dialogue:\s*\d+,(\d:\d{2}:\d{2}\.\d{2}),(\d:\d{2}:\d{2}\.\d{2}),[^,]*,[^,]*,[^,]*,[^,]*,[^,]*,[^,]*,(.+)$/gm;

  const filters = [];
  let match;
  const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

  while ((match = dialoguePattern.exec(content)) !== null) {
    const startSec = _assTimeToSec(match[1]);
    const endSec = _assTimeToSec(match[2]);
    const rawText = match[3].replace(/\{[^}]*\}/g, '').trim();
    if (!rawText) continue;

    // Escape special characters for drawtext filter
    const escaped = rawText
      .replace(/\\/g, '\\\\')
      .replace(/'/g, '')        // drop apostrophes (safest escape)
      .replace(/:/g, '\\:')
      .replace(/,/g, '\\,');

    filters.push(
      `drawtext=fontfile=${FONT}:` +
      `fontsize=72:fontcolor=white:borderw=4:bordercolor=black:` +
      `x=(w-text_w)/2:y=h-text_h-100:` +
      `text='${escaped}':` +
      `enable='between(t,${startSec},${endSec})'`
    );
  }

  if (filters.length === 0) {
    return { success: false, command: '', error: 'No drawable captions parsed from ASS file' };
  }

  const filterChain = filters.join(',');
  const args = [
    '-y',
    '-i', inputVideo,
    '-vf', filterChain,
    '-c:v', 'libx264',
    '-preset', 'fast',
    '-crf', String(crf),
    '-c:a', 'copy',
    outputVideo,
  ];

  const command = `ffmpeg ${args.slice(0, 4).join(' ')} ... [${filters.length} drawtext filters] ... ${outputVideo}`;
  if (verbose) console.log('[burn-in] drawtext fallback, events:', filters.length);

  const result = spawnSync('ffmpeg', args, {
    encoding: 'utf8',
    stdio: verbose ? 'inherit' : 'pipe',
    maxBuffer: 100 * 1024 * 1024,
  });

  if (result.status !== 0) {
    const stderr = (result.stderr || '').slice(-3000);
    return {
      success: false,
      command,
      error: `ffmpeg drawtext exited with code ${result.status}\n${stderr}`,
    };
  }

  return { success: true, command, fallback: true };
}
