// compose.js — Multi-clip composer for Recast Studio.
//
// Reads a validated compose manifest, stitches train-run clips into one
// long-form mp4 with:
//   • An optional intro title card
//   • Per-clip xfade transitions (crossfade / dip-to-black / slide)
//   • Hard cuts between clips that have no transition set
//   • Optional low-volume background music track
//   • Mp4 chapter metadata
//   • An optional outro title card
//
// The pipeline deliberately avoids importing overlay.js; title-card generation
// is reimplemented inline using the same ffmpeg drawtext approach.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { readFileSync } from 'node:fs';
import { writeChapters } from './chapters.js';
import { pickFont, escDrawtext, hexFf } from '../ffmpeg-helpers.js';
import { resolveTransition, buildXfadeFilter, buildAcrossfadeFilter } from './transitions.js';

// ---------------------------------------------------------------------------
// Tiny validation helper — we do NOT depend on ajv or similar at runtime.
// The schema is used by the runner script; here we do a fast structural check.
// ---------------------------------------------------------------------------

/**
 * Lightweight structural validation of a parsed manifest object.
 * Throws a descriptive Error if the manifest is invalid.
 *
 * @param {object} manifest
 */
export function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object') {
    throw new Error('Manifest must be a JSON object.');
  }
  if (!manifest.title || typeof manifest.title !== 'string') {
    throw new Error('Manifest must have a non-empty "title" string.');
  }
  if (!Array.isArray(manifest.clips) || manifest.clips.length === 0) {
    throw new Error('Manifest must have a non-empty "clips" array.');
  }
  const VALID_TRANSITIONS = new Set(['crossfade', 'dip-to-black', 'slide']);
  for (let i = 0; i < manifest.clips.length; i++) {
    const clip = manifest.clips[i];
    if (!clip.path || typeof clip.path !== 'string') {
      throw new Error(`clips[${i}].path must be a non-empty string.`);
    }
    if (clip.transition && !VALID_TRANSITIONS.has(clip.transition)) {
      throw new Error(
        `clips[${i}].transition "${clip.transition}" is not valid. ` +
        `Must be one of: ${[...VALID_TRANSITIONS].join(', ')}.`
      );
    }
  }
  const cardCheck = (card, label) => {
    if (card.type !== 'title') {
      throw new Error(`${label}.type must be "title".`);
    }
    if (!card.text || typeof card.text !== 'string') {
      throw new Error(`${label}.text must be a non-empty string.`);
    }
  };
  if (manifest.intro) cardCheck(manifest.intro, 'intro');
  if (manifest.outro) cardCheck(manifest.outro, 'outro');
}

// ---------------------------------------------------------------------------
// ffprobe helpers (local, no dependency on overlay.js)
// ---------------------------------------------------------------------------

function probeDuration(videoPath) {
  const r = spawnSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'csv=p=0',
    videoPath,
  ], { encoding: 'utf8' });
  return r.status === 0 ? (Number(r.stdout.trim()) || 0) : 0;
}

function probeResolution(videoPath) {
  const r = spawnSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height',
    '-of', 'default=noprint_wrappers=1:nokey=0', videoPath,
  ], { encoding: 'utf8' });
  const out = r.stdout || '';
  const w = Number((out.match(/^width=(\d+)/m) || [])[1]) || 1920;
  const h = Number((out.match(/^height=(\d+)/m) || [])[1]) || 1080;
  return { w, h };
}

function hasAudioStream(videoPath) {
  const r = spawnSync('ffprobe', [
    '-v', 'error', '-select_streams', 'a:0',
    '-show_entries', 'stream=codec_type',
    '-of', 'csv=p=0', videoPath,
  ], { encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() === 'audio';
}

// ---------------------------------------------------------------------------
// ffmpeg helper
// ---------------------------------------------------------------------------

function ff(args) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  if (r.status !== 0) {
    throw new Error(
      `ffmpeg failed (exit ${r.status}).\nargs: ${args.join(' ')}\n${r.stderr || ''}`
    );
  }
}

// ---------------------------------------------------------------------------
// Title card builder (reimplemented inline — does NOT import overlay.js)
// ---------------------------------------------------------------------------

/**
 * Render a title card mp4 using ffmpeg drawtext.
 *
 * @param {object} opts
 * @param {string}  opts.outPath
 * @param {number}  opts.w
 * @param {number}  opts.h
 * @param {number}  opts.durSec
 * @param {string}  opts.bg        Background color (hex).
 * @param {string}  opts.fg        Title text color (hex).
 * @param {string}  opts.text      Main heading.
 * @param {string}  [opts.subtitle]
 */
function buildTitleCard({ outPath, w, h, durSec, bg, fg, text, subtitle }) {
  const fontFile = pickFont();
  const titleEsc = escDrawtext(text);
  const subEsc = subtitle ? escDrawtext(subtitle) : '';
  const fontPart = fontFile ? `fontfile='${fontFile}':` : '';
  const titleFs = Math.round(h / 15);
  const subFs = Math.round(h / 34);

  const filters = [
    `drawtext=${fontPart}text='${titleEsc}':fontcolor=${hexFf(fg)}:fontsize=${titleFs}:x=(w-text_w)/2:y=(h-text_h)/2-${Math.round(titleFs * 0.6)}`,
  ];
  if (subEsc) {
    filters.push(
      `drawtext=${fontPart}text='${subEsc}':fontcolor=white:fontsize=${subFs}:x=(w-text_w)/2:y=(h-text_h)/2+${Math.round(titleFs * 0.6)}`
    );
  }

  ff([
    '-y',
    '-f', 'lavfi', '-i', `color=c=${hexFf(bg)}:s=${w}x${h}:d=${durSec}:r=30`,
    '-vf', filters.join(','),
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'fast', '-crf', '20',
    '-t', String(durSec),
    outPath,
  ]);
}

// ---------------------------------------------------------------------------
// Normalise a clip to a uniform stream profile
// ---------------------------------------------------------------------------

/**
 * Re-encode a clip to: 1920×h (scale preserving AR), yuv420p, 30 fps,
 * h264, aac stereo 48 kHz.  Adds a silent audio track when the source
 * has no audio (so concat never sees a missing stream).
 */
function normalizeClip({ inputVideo, outPath, w, h }) {
  const hasSrc = hasAudioStream(inputVideo);
  const args = ['-y', '-i', inputVideo];
  if (!hasSrc) {
    args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
  }
  args.push(
    '-vf', `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30`,
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
  );
  if (!hasSrc) {
    args.push('-shortest');
  }
  args.push(outPath);
  ff(args);
}

// ---------------------------------------------------------------------------
// Concat demuxer (hard cuts only)
// ---------------------------------------------------------------------------

function concatDemuxer({ files, outPath }) {
  const listFile = path.join(os.tmpdir(), `recast-compose-concat-${Date.now()}.txt`);
  fs.writeFileSync(listFile, files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));
  try {
    ff([
      '-y', '-f', 'concat', '-safe', '0', '-i', listFile,
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k',
      outPath,
    ]);
  } finally {
    try { fs.unlinkSync(listFile); } catch { /* non-fatal */ }
  }
}

// ---------------------------------------------------------------------------
// Transition stitcher (xfade — trim-region approach for performance)
//
// Running xfade on full-length clips buffers the entire stream and is
// prohibitively slow for 1080p clips > ~10 s.  Instead we:
//   1. Trim clip A: [0 .. offset]  →  body_a (everything before the transition)
//   2. Trim clip A: [offset .. end] → tail_a  (just the outgoing transition region)
//   3. Trim clip B: [0 .. duration*2] → head_b (just the incoming transition region)
//   4. xfade tail_a + head_b  →  trans_region
//   5. Trim clip B: [duration .. end] → body_b (remainder after transition region)
//   6. concat [body_a][trans_region][body_b]  →  outPath
//
// This keeps the xfade filter working on tiny segments regardless of total
// clip length.
// ---------------------------------------------------------------------------

/**
 * Merge two normalised clips with an xfade transition.
 * Uses the trim-region approach to avoid buffering full clips.
 *
 * @param {string} clipA
 * @param {string} clipB
 * @param {string} outPath
 * @param {object} transSpec  { filterName, duration, offset }
 * @param {number} aDuration  Duration of clipA in seconds.
 * @param {string} tmp        Temp directory for intermediate files.
 * @param {number} idx        Unique index for temp file naming.
 * @returns {number}          Duration of the merged output.
 */
function applyXfade(clipA, clipB, outPath, transSpec, aDuration, tmp, idx) {
  const { filterName, duration } = transSpec;
  // Pad the extraction window slightly so xfade has clean frames.
  const tailWindow = duration + 0.5;
  const bodyADur = Math.max(0, aDuration - tailWindow);

  const parts = [];

  // 1. Body of A (everything before transition window) — only if non-empty.
  if (bodyADur > 0.05) {
    const bodyA = path.join(tmp, `xa-body-${idx}.mp4`);
    ff(['-y', '-i', clipA, '-t', bodyADur.toFixed(3),
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', bodyA]);
    parts.push(bodyA);
  }

  // 2. Tail of A (transition window).
  const tailA = path.join(tmp, `xa-tail-${idx}.mp4`);
  ff(['-y', '-sseof', `-${tailWindow.toFixed(3)}`, '-i', clipA,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', tailA]);

  // 3. Head of B (transition window).
  const headB = path.join(tmp, `xb-head-${idx}.mp4`);
  ff(['-y', '-i', clipB, '-t', tailWindow.toFixed(3),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', headB]);

  const tailADur = probeDuration(tailA);
  const xOffset = Math.max(0, tailADur - duration);

  // 4. xfade the two short clips.
  const transRegion = path.join(tmp, `xa-trans-${idx}.mp4`);
  const vFilter = buildXfadeFilter('[0:v]', '[1:v]', '[vout]', filterName, duration, xOffset);
  const aFilter = buildAcrossfadeFilter('[0:a]', '[1:a]', '[aout]', duration);
  ff([
    '-y', '-i', tailA, '-i', headB,
    '-filter_complex', `${vFilter};${aFilter}`,
    '-map', '[vout]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', transRegion,
  ]);
  parts.push(transRegion);

  // 5. Remainder of B (after the head window).
  const bDuration = probeDuration(clipB);
  const bRemainderStart = tailWindow;
  if (bDuration - bRemainderStart > 0.1) {
    const bodyB = path.join(tmp, `xb-body-${idx}.mp4`);
    ff(['-y', '-i', clipB, '-ss', bRemainderStart.toFixed(3),
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', bodyB]);
    parts.push(bodyB);
  }

  // 6. Concat all parts.
  if (parts.length === 1) {
    fs.copyFileSync(parts[0], outPath);
  } else {
    concatDemuxer({ files: parts, outPath });
  }

  return probeDuration(outPath);
}

// ---------------------------------------------------------------------------
// Background music mixer
// ---------------------------------------------------------------------------

/**
 * Mix a background music track into a video at very low volume so narration
 * stays dominant.  Uses amix with weights 10:0.15.
 *
 * @param {string} inputVideo
 * @param {string} musicPath
 * @param {string} outPath
 */
function mixMusic(inputVideo, musicPath, outPath) {
  ff([
    '-y',
    '-i', inputVideo,
    '-stream_loop', '-1', '-i', musicPath,
    '-filter_complex',
    '[0:a][1:a]amix=inputs=2:duration=longest:weights=10 0.15[amixed]',
    '-map', '0:v:0', '-map', '[amixed]',
    '-c:v', 'copy',
    '-c:a', 'aac', '-b:a', '192k',
    '-shortest',
    outPath,
  ]);
}

// ---------------------------------------------------------------------------
// Main compose function
// ---------------------------------------------------------------------------

/**
 * Compose a multi-clip video from a manifest.
 *
 * @param {object} opts
 * @param {object}  opts.manifest      Validated manifest object.
 * @param {string}  opts.outputVideo   Destination mp4 path.
 * @param {string}  [opts.cwd]         Base directory for resolving relative paths.
 * @param {Function} [opts.log]        Logger function (defaults to console.log).
 * @returns {Promise<string>}          Resolves to the outputVideo path.
 */
export async function compose({ manifest, outputVideo, cwd = process.cwd(), log = console.log }) {
  validateManifest(manifest);

  const resolve = (p) => (path.isAbsolute(p) ? p : path.resolve(cwd, p));

  // Verify all clip files exist before doing any work.
  for (let i = 0; i < manifest.clips.length; i++) {
    const abs = resolve(manifest.clips[i].path);
    if (!fs.existsSync(abs)) {
      throw new Error(`clips[${i}].path not found: ${abs}`);
    }
  }

  // Optionally load brand colors.
  let brandBg = '#1A1A1A';
  let brandFg = '#C9A961';
  if (manifest.brand) {
    const bPath = resolve(manifest.brand);
    if (fs.existsSync(bPath)) {
      try {
        const b = JSON.parse(readFileSync(bPath, 'utf8'));
        if (b.bgColor)    brandBg = b.bgColor;
        if (b.accentColor) brandFg = b.accentColor;
      } catch { /* ignore parse errors */ }
    }
  }

  // Work in a temp directory; clean up afterwards.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'recast-compose-'));
  log(`[compose] working directory: ${tmp}`);

  try {
    // Determine target resolution from the first clip.
    const firstClipPath = resolve(manifest.clips[0].path);
    const { w, h } = probeResolution(firstClipPath);
    log(`[compose] target resolution: ${w}x${h}`);

    // -----------------------------------------------------------------------
    // Step 1: Normalise every clip to a uniform profile.
    // -----------------------------------------------------------------------
    const normPaths = [];
    const normDurations = [];

    for (let i = 0; i < manifest.clips.length; i++) {
      const clipPath = resolve(manifest.clips[i].path);
      const normOut = path.join(tmp, `norm-${i}.mp4`);
      log(`[compose] normalising clip ${i}: ${path.basename(clipPath)}`);
      normalizeClip({ inputVideo: clipPath, outPath: normOut, w, h });
      normPaths.push(normOut);
      normDurations.push(probeDuration(normOut));
    }

    // -----------------------------------------------------------------------
    // Step 2: Build intro / outro cards (if requested).
    // -----------------------------------------------------------------------
    let introPath = null;
    let introDuration = 0;
    if (manifest.intro) {
      const dur = manifest.intro.duration || 3;
      introPath = path.join(tmp, 'intro.mp4');
      log(`[compose] building intro card: "${manifest.intro.text}"`);
      buildTitleCard({
        outPath: introPath, w, h, durSec: dur,
        bg: brandBg, fg: brandFg,
        text: manifest.intro.text,
        subtitle: manifest.intro.subtitle || '',
      });
      // Normalise intro (adds silent audio so concat works cleanly).
      const introNorm = path.join(tmp, 'intro-norm.mp4');
      normalizeClip({ inputVideo: introPath, outPath: introNorm, w, h });
      introPath = introNorm;
      introDuration = probeDuration(introPath);
    }

    let outroPath = null;
    if (manifest.outro) {
      const dur = manifest.outro.duration || 3;
      const rawOutro = path.join(tmp, 'outro-raw.mp4');
      log(`[compose] building outro card: "${manifest.outro.text}"`);
      buildTitleCard({
        outPath: rawOutro, w, h, durSec: dur,
        bg: brandBg, fg: brandFg,
        text: manifest.outro.text,
        subtitle: manifest.outro.subtitle || '',
      });
      const outroNorm = path.join(tmp, 'outro-norm.mp4');
      normalizeClip({ inputVideo: rawOutro, outPath: outroNorm, w, h });
      outroPath = outroNorm;
    }

    // -----------------------------------------------------------------------
    // Step 3: Apply transitions between consecutive clips.
    //         Clips with transitions are merged pairwise; the result becomes
    //         the new "left side" for the next iteration.
    //         Clips without transitions are kept as-is and joined via concat.
    // -----------------------------------------------------------------------

    // We accumulate a list of "segments" (fully processed mp4 paths) that
    // will be joined with the concat demuxer at the end.
    // A segment has no pending transition on its right edge.

    // Track effective durations as we fold transitions in.
    let segments = normPaths.map((p, i) => ({ path: p, duration: normDurations[i] }));

    // Process transitions: manifest.clips[i].transition applies on the
    // *leading edge* of clip i, i.e. between clip i-1 and clip i.
    // We walk left-to-right and fold each transition into the preceding
    // segment accumulator.
    //
    // Additionally, we track the absolute start time (in seconds) of each
    // original clip in the final composed video so chapter markers are placed
    // at correct timestamps even when xfade overlaps reduce total duration.

    let mergedSegments = []; // items: { path, duration, clipIdx (first clip index in segment) }

    // clipStartTimes[i] = start time of clip i in the final video (seconds).
    // Computed as we go, accounting for transition overlaps.
    const clipStartTimes = new Array(segments.length).fill(0);
    // Accumulate the cursor: where the NEXT clip starts (before any overlap is applied).
    // We need to track what the cursor was at the *start* of each merged run so we can
    // compute per-clip offsets within a run.

    // For cursor tracking we maintain a separate pass over the original clip durations.
    // Within a xfade run, clip[i] starts at cursor + (sum of raw durations of clips 0..i-1)
    // minus (sum of transition overlaps for transitions 1..i-1).

    // Simpler: just track cursor as we iterate, updating it after each merge/concat.
    let cursor = 0; // cursor in the final timeline (seconds)

    // Start with the first clip (no leading transition allowed on clip 0).
    clipStartTimes[0] = cursor;
    let acc = { path: segments[0].path, duration: segments[0].duration, clipIdx: 0, startTime: cursor };
    cursor += segments[0].duration;

    for (let i = 1; i < segments.length; i++) {
      const clipSpec = manifest.clips[i];
      const transitionFn = resolveTransition(clipSpec.transition);

      if (transitionFn) {
        // Apply xfade between acc and segment[i].
        const transSpec = transitionFn(acc.duration);
        const xfadeOut = path.join(tmp, `xfade-${i}.mp4`);
        log(`[compose] applying ${clipSpec.transition} transition before clip ${i}`);
        const prevAccDuration = acc.duration;
        const mergedDuration = applyXfade(acc.path, segments[i].path, xfadeOut, transSpec, acc.duration, tmp, i);
        // The overlap trimmed: original two-clip total minus the merged duration.
        const overlap = (prevAccDuration + normDurations[i]) - mergedDuration;
        // clip[i] starts where acc started + acc's pre-transition body duration.
        clipStartTimes[i] = acc.startTime + (prevAccDuration - transSpec.duration);
        // Update cursor: rewind by overlap (the merged clip ends where cursor was
        // after clip[i-1], plus the rest of clip[i], minus overlap).
        cursor = acc.startTime + mergedDuration;
        acc = { path: xfadeOut, duration: mergedDuration, clipIdx: acc.clipIdx, startTime: acc.startTime };
      } else {
        // Hard cut: push accumulated segment and start fresh.
        mergedSegments.push(acc);
        clipStartTimes[i] = cursor;
        acc = { path: segments[i].path, duration: segments[i].duration, clipIdx: i, startTime: cursor };
        cursor += segments[i].duration;
      }
    }
    mergedSegments.push(acc); // push the final accumulator

    const totalClipsDuration = cursor; // total duration of all clips after transitions (excluding cards)

    // -----------------------------------------------------------------------
    // Step 4: Assemble final parts list and concat.
    // -----------------------------------------------------------------------
    const parts = [];
    if (introPath) parts.push({ path: introPath, label: null, duration: introDuration });
    for (const seg of mergedSegments) {
      parts.push({ path: seg.path, duration: seg.duration });
    }
    if (outroPath) parts.push({ path: outroPath, label: null, duration: probeDuration(outroPath) });

    const concatOut = path.join(tmp, 'concat.mp4');
    if (parts.length === 1) {
      fs.copyFileSync(parts[0].path, concatOut);
    } else {
      log(`[compose] concatenating ${parts.length} segment(s)`);
      concatDemuxer({ files: parts.map((p) => p.path), outPath: concatOut });
    }

    // -----------------------------------------------------------------------
    // Step 5: Mix background music (optional).
    // -----------------------------------------------------------------------
    let preChapterVideo = concatOut;
    if (manifest.music) {
      const musicPath = resolve(manifest.music);
      if (fs.existsSync(musicPath)) {
        log(`[compose] mixing background music: ${path.basename(musicPath)}`);
        const musicOut = path.join(tmp, 'with-music.mp4');
        mixMusic(concatOut, musicPath, musicOut);
        preChapterVideo = musicOut;
      } else {
        log(`[compose] WARN: music file not found, skipping: ${musicPath}`);
      }
    }

    // -----------------------------------------------------------------------
    // Step 6: Build chapter list.
    //
    // We use absolute start/end times derived from clipStartTimes[], adding
    // the intro offset.  Each clip with a `chapter` field gets a marker.
    // -----------------------------------------------------------------------
    const introOffsetMs = introDuration * 1000;
    const chapters = [];

    for (let i = 0; i < manifest.clips.length; i++) {
      const clipSpec = manifest.clips[i];
      if (!clipSpec.chapter) continue;

      const startMs = introOffsetMs + clipStartTimes[i] * 1000;
      // End: either start of next chapter-bearing clip, or end of all clips.
      let endMs;
      // Find next clip that has a chapter (or use end of all clips).
      let nextChapterStart = null;
      for (let j = i + 1; j < manifest.clips.length; j++) {
        if (manifest.clips[j].chapter) {
          nextChapterStart = introOffsetMs + clipStartTimes[j] * 1000;
          break;
        }
      }
      endMs = nextChapterStart !== null ? nextChapterStart : introOffsetMs + totalClipsDuration * 1000;

      chapters.push({ title: clipSpec.chapter, startMs, endMs });
    }

    log(`[compose] writing ${chapters.length} chapter(s)`);

    fs.mkdirSync(path.dirname(outputVideo), { recursive: true });
    writeChapters({
      inputVideo: preChapterVideo,
      outputVideo,
      title: manifest.title,
      chapters,
    });

    log(`[compose] done → ${outputVideo}`);
    return outputVideo;
  } finally {
    // Best-effort temp cleanup.
    try {
      for (const f of fs.readdirSync(tmp)) {
        try { fs.unlinkSync(path.join(tmp, f)); } catch { /* ignore */ }
      }
      fs.rmdirSync(tmp);
    } catch { /* ignore */ }
  }
}
