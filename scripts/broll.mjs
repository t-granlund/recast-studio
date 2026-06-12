#!/usr/bin/env node
// scripts/broll.mjs — Standalone runner for the B-roll pipeline.
//
// Usage:
//   node scripts/broll.mjs \
//     --video output/raw.mp4 \
//     --srt output/raw.srt \
//     --output output/with-broll.mp4 \
//     [--style cinematic|clean|technical] \
//     [--max-cuts 5] \
//     [--brand scripted-runs/delta-crown/brand.json] \
//     [--verbose]
//
// NOTE: This is the standalone entry point for the B-roll feature. Once the
// modification queue for bin/recast.js clears, `recast broll` will be wired
// up as a subcommand there.

import { parseArgs } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Ensure we resolve imports relative to the project root
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

// Change to project root so relative paths (brand.json etc.) work as expected
process.chdir(projectRoot);

const { values, positionals } = parseArgs({
  options: {
    video:      { type: 'string', short: 'v' },
    srt:        { type: 'string', short: 's' },
    output:     { type: 'string', short: 'o' },
    style:      { type: 'string', default: 'cinematic' },
    'max-cuts': { type: 'string', default: '5' },
    brand:      { type: 'string' },
    verbose:    { type: 'boolean', default: false },
    help:       { type: 'boolean', short: 'h', default: false },
  },
  allowPositionals: true,
});

if (values.help || !values.video || !values.srt || !values.output) {
  console.log(`
B-roll Generator for Recast Studio
===================================
Usage:
  node scripts/broll.mjs --video <mp4> --srt <srt> --output <mp4> [options]

Options:
  --video,      -v  <path>  Input MP4 (required)
  --srt,        -s  <path>  Input SRT transcript (required)
  --output,     -o  <path>  Output MP4 path (required)
  --style           <name>  cinematic | clean | technical  (default: cinematic)
  --max-cuts        <n>     Max B-roll cuts to insert (default: 5)
  --brand           <path>  brand.json path (auto-detected if omitted)
  --verbose                 Print detailed progress
  --help,       -h          Show this help

Example:
  node scripts/broll.mjs \\
    --video output/raw.mp4 \\
    --srt output/raw.srt \\
    --output output/with-broll.mp4 \\
    --style cinematic \\
    --max-cuts 4
`);
  process.exit(values.help ? 0 : 1);
}

// Dynamic import so parse errors are caught cleanly
const { runBrollPipeline } = await import('../lib/broll/index.js');

try {
  const result = await runBrollPipeline({
    video: values.video,
    srt: values.srt,
    output: values.output,
    style: values.style,
    maxCuts: parseInt(values['max-cuts'], 10),
    brand: values.brand,
    verbose: values.verbose,
  });

  console.log('\nB-roll pipeline complete.');
  console.log(`  Output: ${result.outputPath}`);
  if (result.outputDurationMs) {
    console.log(`  Duration: ${(result.outputDurationMs / 1000).toFixed(1)}s`);
  }
  console.log(`  Cuts applied: ${result.brollCuts?.length ?? 0}`);
} catch (err) {
  console.error('\n[error]', err.message);
  if (values.verbose && err.stack) console.error(err.stack);
  process.exit(1);
}
