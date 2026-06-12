// lib/broll/index.js — Orchestrator for the B-roll pipeline.
// Exports runBrollPipeline({ video, srt, output, style, maxCuts, brand })

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { analyzeSRT } from './analyzer.js';
import { renderSlideClip } from './slide-renderer.js';
import { renderChartClip } from './chart-renderer.js';
import { mergeTimeline, getVideoDurationMs } from './timeline.js';

/**
 * Load brand.json from a well-known location, or fall back to defaults.
 *
 * Resolution order:
 *   1. explicit `brandPath`
 *   2. `./brand.json` in the current working directory
 *   3. `~/.recast-studio/brands/<domain>.json` if `domain` is known
 *   4. built-in defaults (charcoal + champagne, looks reasonable for any deck)
 *
 * @param {string} [brandPath] - Explicit path to brand.json
 * @param {string} [domain]    - Optional domain hint for the cached brand path
 * @returns {object}
 */
function loadBrand(brandPath, domain) {
  const defaults = {
    bgColor: '#1A1A1A',
    accentColor: '#C9A961',
    fgColor: '#FFFFFF',
  };

  const tryLoad = (p) => {
    if (!p || !fs.existsSync(p)) return null;
    try {
      return { ...defaults, ...JSON.parse(fs.readFileSync(p, 'utf8')) };
    } catch {
      return null;
    }
  };

  const explicit = tryLoad(brandPath);
  if (explicit) return explicit;

  const cwdBrand = tryLoad(path.resolve('brand.json'));
  if (cwdBrand) return cwdBrand;

  if (domain) {
    const cached = path.join(os.homedir(), '.recast-studio', 'brands', `${domain}.json`);
    const fromCache = tryLoad(cached);
    if (fromCache) return fromCache;
  }

  return defaults;
}

/**
 * Run the full B-roll pipeline.
 *
 * @param {object} opts
 * @param {string} opts.video      - Path to input MP4
 * @param {string} opts.srt        - Path to input SRT
 * @param {string} opts.output     - Path for output MP4
 * @param {string} [opts.style]    - 'cinematic' | 'clean' | 'technical'
 * @param {number} [opts.maxCuts]  - Maximum B-roll cuts (default 5)
 * @param {string} [opts.brand]    - Path to brand.json
 * @param {string} [opts.domain]   - Optional domain (used to look up cached brand)
 * @param {boolean} [opts.verbose]
 */
export async function runBrollPipeline({
  video,
  srt,
  output,
  style = 'cinematic',
  maxCuts = 5,
  brand: brandPath,
  domain,
  verbose = false,
}) {
  // ── 1. Validate inputs ─────────────────────────────────────────────────────
  if (!fs.existsSync(video)) throw new Error(`Input video not found: ${video}`);
  if (!fs.existsSync(srt)) throw new Error(`SRT file not found: ${srt}`);

  const brand = loadBrand(brandPath, domain);
  if (verbose) console.log('[broll] Brand:', brand);

  // ── 2. Analyze SRT → B-roll specs ──────────────────────────────────────────
  console.log('[broll] Analyzing SRT for B-roll opportunities…');
  let cuts;
  try {
    cuts = await analyzeSRT(srt, { maxCuts, style });
  } catch (err) {
    throw new Error(`Analyzer failed: ${err.message}`);
  }

  if (cuts.length === 0) {
    console.log('[broll] No B-roll cuts identified. Copying input to output.');
    fs.copyFileSync(video, output);
    return { cuts: [], outputPath: output };
  }

  console.log(`[broll] ${cuts.length} B-roll cut(s) identified:`);
  cuts.forEach((c, i) =>
    console.log(`  [${i + 1}] ${msFmt(c.startMs)}–${msFmt(c.endMs)} type=${c.type} "${c.title}"`)
  );

  // ── 3. Render slides/charts → clip MP4s ────────────────────────────────────
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'broll-'));
  if (verbose) console.log('[broll] Temp dir:', tmpDir);

  try {
    const brollCuts = [];

    for (let i = 0; i < cuts.length; i++) {
      const cut = cuts[i];
      const durationMs = cut.endMs - cut.startMs;
      const prefix = `broll-${i}-${cut.type}`;

      console.log(`[broll] Rendering clip ${i + 1}/${cuts.length}: ${cut.type} "${cut.title}"`);

      try {
        let result;
        if (cut.type === 'chart' && cut.labels && cut.values) {
          result = await renderChartClip(
            { title: cut.title, labels: cut.labels, values: cut.values, source: cut.source },
            tmpDir, prefix, durationMs, brand
          );
        } else {
          result = await renderSlideClip(cut, brand, {
            outDir: tmpDir,
            prefix,
            durationMs,
          });
        }

        brollCuts.push({
          startMs: cut.startMs,
          endMs: cut.endMs,
          clipPath: result.videoPath,
          type: cut.type,
          title: cut.title,
        });
      } catch (err) {
        console.warn(`[broll] Warning: failed to render clip ${i + 1}: ${err.message}. Skipping.`);
      }
    }

    if (brollCuts.length === 0) {
      console.warn('[broll] All clips failed to render. Copying input to output.');
      fs.copyFileSync(video, output);
      return { cuts, brollCuts: [], outputPath: output };
    }

    // ── 4. Merge into final video ─────────────────────────────────────────────
    console.log(`[broll] Merging ${brollCuts.length} B-roll clip(s) into video…`);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    await mergeTimeline(video, brollCuts, output, { verbose });

    const outputDurationMs = getVideoDurationMs(output);
    console.log(`[broll] Done! Output: ${output} (${(outputDurationMs / 1000).toFixed(1)}s)`);

    return {
      cuts,
      brollCuts,
      outputPath: output,
      outputDurationMs,
    };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

function msFmt(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
