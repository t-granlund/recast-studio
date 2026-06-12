#!/usr/bin/env node
/**
 * captions.mjs
 * Standalone runner: parse SRT → generate .ass → burn into video.
 *
 * Usage:
 *   node scripts/captions.mjs \
 *     --video output/raw.mp4 \
 *     --srt output/raw.srt \
 *     --output output/with-captions.mp4 \
 *     [--style highlight|popup|underline|wave] \
 *     [--position bottom|center|top] \
 *     [--brand scripted-runs/delta-crown/brand.json]
 */

import { parseArgs } from 'util';
import { existsSync, readFileSync, mkdirSync } from 'fs';
import { resolve, dirname, basename, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// Resolve lib imports relative to project root
// ---------------------------------------------------------------------------
const { srtToWords } = await import(`${ROOT}/lib/captions/words.js`);
const { renderAss } = await import(`${ROOT}/lib/captions/ass-renderer.js`);
const { burnIn, hasLibass } = await import(`${ROOT}/lib/captions/burn-in.js`);

// ---------------------------------------------------------------------------
// CLI argument parsing
// ---------------------------------------------------------------------------
const { values: args } = parseArgs({
  options: {
    video:    { type: 'string' },
    srt:      { type: 'string' },
    output:   { type: 'string' },
    style:    { type: 'string', default: 'highlight' },
    position: { type: 'string', default: 'bottom' },
    brand:    { type: 'string' },
    crf:      { type: 'string', default: '18' },
    verbose:  { type: 'boolean', default: false },
  },
  allowPositionals: false,
  strict: false,
});

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------
function usage() {
  console.error(`
Usage:
  node scripts/captions.mjs \\
    --video <input.mp4> \\
    --srt <input.srt> \\
    --output <output.mp4> \\
    [--style highlight|popup|underline|wave] \\
    [--position bottom|center|top] \\
    [--brand brand.json] \\
    [--crf 18] \\
    [--verbose]
`);
  process.exit(1);
}

if (!args.video || !args.srt || !args.output) {
  console.error('Error: --video, --srt, and --output are required.');
  usage();
}

const videoPath  = resolve(ROOT, args.video);
const srtPath    = resolve(ROOT, args.srt);
const outputPath = resolve(ROOT, args.output);
const style      = args.style;
const position   = args.position;
const crf        = parseInt(args.crf, 10);
const verbose    = args.verbose;

if (!existsSync(videoPath)) {
  console.error(`Error: video file not found: ${videoPath}`);
  process.exit(1);
}
if (!existsSync(srtPath)) {
  console.error(`Error: SRT file not found: ${srtPath}`);
  process.exit(1);
}

const validStyles    = ['highlight', 'popup', 'underline', 'wave'];
const validPositions = ['bottom', 'center', 'top'];

if (!validStyles.includes(style)) {
  console.error(`Error: --style must be one of: ${validStyles.join(', ')}`);
  usage();
}
if (!validPositions.includes(position)) {
  console.error(`Error: --position must be one of: ${validPositions.join(', ')}`);
  usage();
}

// ---------------------------------------------------------------------------
// Load brand
// ---------------------------------------------------------------------------
let brand = null;
if (args.brand) {
  const brandPath = resolve(ROOT, args.brand);
  if (!existsSync(brandPath)) {
    console.warn(`Warning: brand file not found: ${brandPath} — using defaults`);
  } else {
    try {
      brand = JSON.parse(readFileSync(brandPath, 'utf8'));
      console.log(`[captions] Loaded brand from ${brandPath}`);
      console.log(`[captions] Brand colors: fg=${brand.fgColor}, accent=${brand.accentColor}, bg=${brand.bgColor}`);
    } catch (e) {
      console.warn(`Warning: failed to parse brand JSON: ${e.message}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Derived paths
// ---------------------------------------------------------------------------
const outputDir = dirname(outputPath);
mkdirSync(outputDir, { recursive: true });

// Place the .ass file next to the output video
const assPath = join(outputDir, basename(outputPath, '.mp4') + '.ass');

// ---------------------------------------------------------------------------
// Step 1: Parse SRT → per-word timing
// ---------------------------------------------------------------------------
console.log(`\n[captions] Step 1: Parsing SRT → per-word timing`);
console.log(`  SRT: ${srtPath}`);

const words = srtToWords(srtPath);
console.log(`  Words parsed: ${words.length}`);

if (words.length === 0) {
  console.error('Error: no words found in SRT file.');
  process.exit(1);
}

if (verbose) {
  console.log('  First 5 words:');
  words.slice(0, 5).forEach(w =>
    console.log(`    "${w.text}" ${w.startMs}ms → ${w.endMs}ms`)
  );
}

// ---------------------------------------------------------------------------
// Step 2: Generate .ass file
// ---------------------------------------------------------------------------
console.log(`\n[captions] Step 2: Rendering ASS file`);
console.log(`  Style: ${style}, Position: ${position}`);
console.log(`  Output: ${assPath}`);

renderAss({
  words,
  outputPath: assPath,
  style,
  position,
  brand,
  playResX: 1920,
  playResY: 1080,
  fontName: 'DejaVu Sans',
  fontSize: 72,
});

console.log(`  ASS file written: ${assPath}`);

// ---------------------------------------------------------------------------
// Step 3: Burn into video
// ---------------------------------------------------------------------------
console.log(`\n[captions] Step 3: Burning captions into video`);
console.log(`  Input:  ${videoPath}`);
console.log(`  Output: ${outputPath}`);
console.log(`  libass: ${hasLibass() ? 'available ✓' : 'NOT available — using drawtext fallback'}`);

const result = burnIn({
  inputVideo: videoPath,
  assFile: assPath,
  outputVideo: outputPath,
  crf,
  verbose,
});

if (!result.success) {
  console.error(`\n[captions] ERROR: ${result.error}`);
  console.error(`Command was: ${result.command}`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Done
// ---------------------------------------------------------------------------
console.log(`\n[captions] Done!`);
console.log(`  Output: ${outputPath}`);
if (result.fallback) {
  console.log(`  Note: Used drawtext fallback (no libass). Animations are simplified.`);
}
console.log(`\n  ASS file:    ${assPath}`);
console.log(`  Style used:  ${style}`);
console.log(`  Words:       ${words.length}`);
