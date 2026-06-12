// One-shot scripted-run orchestrator.
// Reads scripted-runs/<name>/{plan.json, actions.json, script.srt, brand.json}
// Records a Playwright trace, generates TTS narration (if not present),
// renders an MP4 via playwright-recast, and applies brand overlay.
//
// CLI:  node scripts/run-scripted.mjs --dir <runDir> --output <mp4> [--voice <name>]
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { scriptedDrive } from '../lib/autodrive.js';
import { srtToNarration } from '../lib/tts.js';
import { renderMp4 } from '../lib/render.js';
import { applyOverlay } from '../lib/overlay.js';
import { preflight } from '../lib/preflight.js';

export async function runScripted({ dir, outputPath, voice = 'af_heart', log = console.log }) {
  preflight({ ffmpeg: true, chromium: true });
  const planPath = path.join(dir, 'plan.json');
  const actionsPath = path.join(dir, 'actions.json');
  const srtPath = path.join(dir, 'script.srt');
  const brandPath = path.join(dir, 'brand.json');
  for (const p of [planPath, actionsPath, srtPath, brandPath]) {
    if (!fs.existsSync(p)) throw new Error(`Missing artifact: ${p}`);
  }

  const actions = JSON.parse(fs.readFileSync(actionsPath, 'utf8'));
  const brand = JSON.parse(fs.readFileSync(brandPath, 'utf8'));

  const outputDir = path.dirname(outputPath);
  fs.mkdirSync(outputDir, { recursive: true });

  // Trace path lives next to the output mp4 so users can inspect.
  const tracePath = path.join(outputDir, path.basename(outputPath, '.mp4') + '.zip');
  const narrationPath = path.join(outputDir, 'narration.wav');
  const rawMp4 = path.join(outputDir, 'raw.mp4');

  // 1) TTS — skip if already present (idempotent).
  if (!fs.existsSync(narrationPath)) {
    log(`[scripted] generating narration -> ${narrationPath}`);
    await srtToNarration({ srtPath, outPath: narrationPath, voice });
  } else {
    log(`[scripted] reusing existing narration ${narrationPath}`);
  }

  // 2) Drive + record trace.
  const viewport = actions.viewport || { width: 1920, height: 1080 };
  log(`[scripted] launching chromium @ ${viewport.width}x${viewport.height}`);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await context.tracing.start({ screenshots: true, snapshots: true });
  const page = await context.newPage();
  try {
    await scriptedDrive({ actions: actions.actions, page, log });
  } finally {
    await context.tracing.stop({ path: tracePath });
    await context.close();
    await browser.close();
  }
  log(`[scripted] trace saved -> ${tracePath}`);

  // 3) Render base MP4.
  log(`[scripted] rendering raw mp4 -> ${rawMp4}`);
  await renderMp4({ tracePath, srtPath, audioPath: narrationPath, outputPath: rawMp4 });

  // 4) Brand overlay (title card + logo + outro).
  log(`[scripted] applying overlay -> ${outputPath}`);
  applyOverlay({
    inputVideo: rawMp4,
    logoPath: brand.logoPath,
    brandColor: brand.bgColor || brand.colors?.[0] || '#1A1A1A',
    accentColor: brand.accentColor || brand.colors?.[1] || '#C9A961',
    title: 'Delta Crown Extensions',
    subtitle: 'Premium Hair Extension Salon · Colorado Springs',
    outroTitle: 'deltacrown.com',
    outroSubtitle: 'Now Franchising',
    outputVideo: outputPath,
  });

  log(`[scripted] DONE -> ${outputPath}`);
  return outputPath;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({
    options: {
      dir:    { type: 'string', short: 'd' },
      output: { type: 'string', short: 'o' },
      voice:  { type: 'string' },
      help:   { type: 'boolean' },
    },
    strict: true,
  });
  if (values.help) {
    console.log('Usage: node scripts/run-scripted.mjs --dir <runDir> --output <mp4> [--voice <name>]');
    process.exit(0);
  }
  const dir = values.dir || 'scripted-runs/delta-crown';
  const outputPath = values.output || 'output/delta-crown-brand.mp4';
  runScripted({ dir, outputPath, voice: values.voice || 'af_heart' }).catch((e) => {
    console.error(e?.stack || e?.message || e);
    process.exit(1);
  });
}
