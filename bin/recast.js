#!/usr/bin/env node
// Recast Studio CLI. Subcommands: train, render, brand, studio.
import { Command } from 'commander';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { plan as planFn, simulatedPlan } from '../lib/plan.js';
import { detectProvider } from '../lib/llm.js';
import { extractBrand } from '../lib/brand.js';
import { ensureDirs, TRACES_DIR, domainFromUrl } from '../lib/paths.js';
import { preflight } from '../lib/preflight.js';

const program = new Command();
program
  .name('recast')
  .description('Recast Studio — goal + URL -> polished training/onboarding/promo MP4')
  .version('0.2.0');

program
  .command('train')
  .description('Plan -> auto-drive -> brand -> script -> TTS -> render -> overlay')
  .requiredOption('--goal <text>', 'what the video should teach/show')
  .requiredOption('--url <url>', 'starting URL of the app')
  .requiredOption('--output <file>', 'output MP4 path')
  .option('--brand <path>', 'use an existing brand.json instead of auto-extracting')
  .option('--llm <provider>', 'force LLM: synthetic|claude|codex|openai')
  .option('--voice <name>', 'TTS voice; plain=Kokoro, "clone:NAME", or "elevenlabs:VOICE_ID"', 'af_heart')
  .option('--dry-run', 'stop after the plan stage and print the JSON plan')
  .option('--simulate-plan', 'use the built-in simulated plan instead of calling an LLM')
  .option('--refresh-brand', 'force re-extraction even if cached')
  .option('--headless', 'force a headless Chromium (also implied when $CI is set)')
  .action(async (opts) => {
    if (opts.llm) process.env.RECAST_LLM = opts.llm;
    ensureDirs();

    // --- Plan stage ---
    let steps;
    let simulated = false;
    if (opts.simulatePlan) {
      steps = simulatedPlan(opts.goal);
      simulated = true;
    } else {
      try {
        steps = await planFn({ goal: opts.goal, url: opts.url });
      } catch (e) {
        if (opts.dryRun) {
          console.error(`[warn] LLM unavailable (${e.message.split('\n')[0]}); using SIMULATED plan.`);
          steps = simulatedPlan(opts.goal);
          simulated = true;
        } else {
          console.error(`[error] plan stage failed: ${e.message}`);
          process.exit(1);
        }
      }
    }

    if (opts.dryRun) {
      console.log(JSON.stringify({ simulated, provider: detectProvider(), goal: opts.goal, url: opts.url, steps }, null, 2));
      return; // exit 0
    }

    // Preflight system prerequisites before the (slow) browser + TTS work.
    try { preflight({ ffmpeg: true, chromium: true }); }
    catch (e) { console.error(`[error] ${e.message}`); process.exit(1); }

    // --- Full pipeline (best-effort; each module logs its own progress) ---
    // We import lazily so `--dry-run` and `--help` don't pull in playwright/kokoro.
    const { chromium } = await import('playwright');
    const { drive } = await import('../lib/autodrive.js');
    const { generateScript, alignToHistory, writeSrt } = await import('../lib/script.js');
    const { srtToNarration } = await import('../lib/tts.js');
    const { renderMp4 } = await import('../lib/render.js');
    const { applyOverlay } = await import('../lib/overlay.js');

    // Persistent context so the user only logs in once, ever.
    const userDataDir = path.join(os.homedir(), '.recast-studio', 'chromium-profile');
    const traceDir = fs.mkdtempSync(path.join(TRACES_DIR, 'trace-'));
    const tracePath = path.join(traceDir, 'trace.zip');
    // Run headless when explicitly requested, when $CI is set, or when no
    // display is available — otherwise default to a visible window so the
    // operator can monitor / login interactively.
    const headless =
      !!opts.headless || !!process.env.CI || process.env.RECAST_HEADLESS === '1' || !process.env.DISPLAY;
    const ctx = await chromium.launchPersistentContext(userDataDir, { headless });
    await ctx.tracing.start({ screenshots: true, snapshots: true });
    const page = await ctx.newPage();

    let history;
    try {
      ({ history } = await drive({ url: opts.url, goal: opts.goal, plan: steps, page }));
    } finally {
      await ctx.tracing.stop({ path: tracePath });
      await ctx.close();
    }

    // Brand
    let brand;
    if (opts.brand) {
      brand = JSON.parse(fs.readFileSync(opts.brand, 'utf8'));
    } else {
      try {
        brand = await extractBrand(opts.url, { refresh: !!opts.refreshBrand });
      } catch {
        brand = { colors: ['#0a66c2', '#ffffff'], font: 'Inter', logoPath: null };
      }
    }

    // Script + SRT
    const cues = await generateScript({ goal: opts.goal, plan: steps });
    const rows = alignToHistory({ cues, history });
    const srtPath = path.join(traceDir, 'narration.srt');
    writeSrt(rows, srtPath);

    // TTS
    const narrationPath = path.join(traceDir, 'narration.wav');
    await srtToNarration({ srtPath, outPath: narrationPath, voice: opts.voice });

    // Render
    const rawMp4 = path.join(traceDir, 'raw.mp4');
    await renderMp4({ tracePath, srtPath, audioPath: narrationPath, outputPath: rawMp4 });

    // Overlay
    applyOverlay({
      inputVideo: rawMp4,
      logoPath: brand.logoPath,
      brandColor: brand.colors?.[0] || '#0a66c2',
      title: opts.goal,
      outputVideo: opts.output,
    });

    console.log(`[done] ${opts.output}`);
  });

program
  .command('render')
  .description('Manual render: trace + audio -> mp4 (skips plan/drive/tts)')
  .requiredOption('--trace <file>', 'trace.zip from Playwright')
  .requiredOption('--audio <file>', 'narration audio file')
  .requiredOption('--output <file>', 'output MP4')
  .option('--srt <file>', 'optional SRT for subtitles')
  .action(async (opts) => {
    try { preflight({ ffmpeg: true }); }
    catch (e) { console.error(`[error] ${e.message}`); process.exit(1); }
    const { renderMp4 } = await import('../lib/render.js');
    await renderMp4({
      tracePath: opts.trace,
      srtPath: opts.srt || null,
      audioPath: opts.audio,
      outputPath: opts.output,
    });
    console.log(`[done] ${opts.output}`);
  });

program
  .command('brand')
  .description('Extract a brand pack for a URL and print the JSON (always cached to ~/.recast-studio/brands)')
  .requiredOption('--url <url>', 'site URL')
  .option('--refresh', 'force re-extraction even if cached')
  .action(async (opts) => {
    try { preflight({ chromium: true }); }
    catch (e) { console.error(`[error] ${e.message}`); process.exit(1); }
    try {
      const brand = await extractBrand(opts.url, { refresh: !!opts.refresh });
      console.log(JSON.stringify(brand, null, 2));
    } catch (e) {
      if (e.message === 'CHROMIUM_MISSING') {
        console.error('Chromium not installed. Run: npx playwright install chromium');
        process.exit(1);
      }
      console.error(`[error] brand extract failed: ${e.message}`);
      process.exit(1);
    }
  });

program
  .command('studio')
  .description('Launch local web UI at http://localhost:7777')
  .option('--port <n>', 'port', '7777')
  .action(async (opts) => {
    const { startServer } = await import('../studio/server.js');
    startServer({ port: Number(opts.port) });
  });

// ---------------------------------------------------------------------------
// voice subcommand — clone, list, test
// ---------------------------------------------------------------------------
const voiceCmd = program
  .command('voice')
  .description('Manage cloned voices: clone, list, test');

voiceCmd
  .command('clone')
  .description('Clone a voice from a sample audio file, or register a Piper voice')
  .option('--sample <file>', 'path to sample audio (wav/mp3, 6-60s) — required for XTTS cloning')
  .requiredOption('--name <name>', 'name for this voice (alphanumeric, hyphens, underscores)')
  .option('--language <lang>', 'language code', 'en')
  .option('--piper-model <model>', 'Piper voice model ID or .onnx path (skips XTTS, no real clone)')
  .action(async (opts) => {
    const { cloneVoice } = await import('../lib/voice/clone.js');
    try {
      const result = await cloneVoice({
        samplePath: opts.sample || null,
        name: opts.name,
        language: opts.language,
        piperModel: opts.piperModel || null,
      });
      console.log(`\nVoice ID: ${result.voiceId}`);
      if (result.testPath) console.log(`Test audio: ${result.testPath}`);
      console.log(JSON.stringify(result.meta, null, 2));
    } catch (e) {
      console.error(`[error] ${e.message}`);
      process.exit(1);
    }
  });

voiceCmd
  .command('list')
  .description('List all registered cloned voices')
  .action(async () => {
    const { listClonedVoices } = await import('../lib/voice/clone.js');
    try {
      const voices = await listClonedVoices();
      if (voices.length === 0) {
        console.log('No cloned voices registered yet.');
        console.log('Run: node bin/recast.js voice clone --sample audio.wav --name myvoice');
        return;
      }
      console.log(`${'Name'.padEnd(20)} ${'Provider'.padEnd(10)} ${'Test?'.padEnd(6)} Created`);
      console.log('-'.repeat(70));
      for (const v of voices) {
        const created = new Date(v.createdAt).toLocaleDateString();
        console.log(`${v.name.padEnd(20)} ${v.provider.padEnd(10)} ${(v.hasTest ? 'yes' : 'no').padEnd(6)} ${created}`);
      }
    } catch (e) {
      console.error(`[error] ${e.message}`);
      process.exit(1);
    }
  });

voiceCmd
  .command('test')
  .description('Synthesize a test phrase with a cloned voice')
  .requiredOption('--voice <name>', 'voice name (without clone: prefix)')
  .option('--text <text>', 'text to synthesize', 'The quick brown fox jumps over the lazy dog.')
  .option('--out <file>', 'output WAV path (default: voices/<name>/test-manual.wav)')
  .action(async (opts) => {
    const { synthesizeWithCloned, voicesDir } = await import('../lib/voice/clone.js');
    const { default: pathMod } = await import('node:path');
    const outPath = opts.out || pathMod.join(voicesDir, opts.voice, 'test-manual.wav');
    const voiceId = `clone:${opts.voice}`;
    console.log(`[voice test] Synthesizing with ${voiceId} ...`);
    try {
      await synthesizeWithCloned({ voiceId, text: opts.text, outPath });
      console.log(`[voice test] Written to ${outPath}`);
    } catch (e) {
      console.error(`[error] ${e.message}`);
      process.exit(1);
    }
  });

program.parseAsync(process.argv).catch((e) => {
  console.error(e?.stack || e?.message || String(e));
  process.exit(1);
});
