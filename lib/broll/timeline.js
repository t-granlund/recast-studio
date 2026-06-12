// timeline.js — Splice B-roll video clips into the main video using ffmpeg.
// Audio is always preserved from the main video; B-roll replaces video only.
//
// Strategy:
//   For each B-roll cut [startMs, endMs], replace the main video stream
//   with the B-roll clip while keeping the audio track unchanged.
//
//   We build an ffmpeg filter_complex that:
//     1. Trims the main video into segments (before, during, after each cut)
//     2. Scales the B-roll clip to match and trims to the cut duration
//     3. Concatenates all video segments
//     4. Passes the full original audio stream unchanged

import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/**
 * Get video duration in milliseconds using ffprobe.
 * @param {string} filePath
 * @returns {number}
 */
export function getVideoDurationMs(filePath) {
  const out = execFileSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    filePath,
  ], { encoding: 'utf8' });
  return Math.round(parseFloat(out.trim()) * 1000);
}

/**
 * Merge B-roll clips into the main video at specified timestamps.
 *
 * @param {string} mainVideo - Path to the main (raw) video
 * @param {Array<{startMs: number, endMs: number, clipPath: string}>} brollCuts
 *   Each cut must have a pre-rendered .mp4 clipPath and timing.
 * @param {string} outPath - Output MP4 path
 * @param {{ verbose?: boolean }} opts
 */
export async function mergeTimeline(mainVideo, brollCuts, outPath, { verbose = false } = {}) {
  if (!fs.existsSync(mainVideo)) throw new Error(`Main video not found: ${mainVideo}`);

  // Sort cuts by startMs. If endMs is missing, infer it from the clip's own duration.
  const cuts = [...brollCuts]
    .map((c) => ({
      ...c,
      endMs: c.endMs ?? c.startMs + getVideoDurationMs(c.clipPath),
    }))
    .sort((a, b) => a.startMs - b.startMs);

  const totalDurationMs = getVideoDurationMs(mainVideo);

  if (cuts.length === 0) {
    // No cuts — just copy
    execFileSync('ffmpeg', ['-y', '-i', mainVideo, '-c', 'copy', outPath], { stdio: 'pipe' });
    return;
  }

  // Build non-overlapping timeline segments:
  // Each segment is either "main" (from main video) or "broll" (from a clip)
  const segments = [];
  let cursor = 0; // ms

  for (const cut of cuts) {
    const start = Math.max(cursor, cut.startMs);
    const end = Math.min(cut.endMs, totalDurationMs);
    if (start >= end) continue; // skip invalid/past cuts

    // Main segment before this cut
    if (cursor < start) {
      segments.push({ type: 'main', startMs: cursor, endMs: start });
    }
    // B-roll segment
    segments.push({ type: 'broll', startMs: start, endMs: end, clipPath: cut.clipPath });
    cursor = end;
  }

  // Remaining main segment after last cut
  if (cursor < totalDurationMs) {
    segments.push({ type: 'main', startMs: cursor, endMs: totalDurationMs });
  }

  if (verbose) {
    console.log('[timeline] Segments:');
    segments.forEach((s, i) =>
      console.log(`  [${i}] ${s.type} ${msFmt(s.startMs)}–${msFmt(s.endMs)}${s.clipPath ? ' ' + path.basename(s.clipPath) : ''}`)
    );
  }

  // ── Build ffmpeg command ──────────────────────────────────────────────────

  // Input list: main video first (index 0), then each unique broll clip
  const brollPaths = [...new Set(segments.filter((s) => s.type === 'broll').map((s) => s.clipPath))];
  const brollIndexMap = new Map(brollPaths.map((p, i) => [p, i + 1])); // main=0, brolls=1+

  const inputs = [mainVideo, ...brollPaths];

  // filter_complex: trim each segment, setpts to start from 0, label, then concat
  const filters = [];
  const videoLabels = [];

  segments.forEach((seg, i) => {
    const durSec = (seg.endMs - seg.startMs) / 1000;
    const startSec = seg.startMs / 1000;

    if (seg.type === 'main') {
      // Trim from main video stream
      filters.push(
        `[0:v]trim=start=${startSec}:end=${seg.endMs / 1000},setpts=PTS-STARTPTS,scale=1920:1080[v${i}]`
      );
    } else {
      // Trim the B-roll clip (it may be longer than needed)
      const brollIdx = brollIndexMap.get(seg.clipPath);
      filters.push(
        `[${brollIdx}:v]trim=start=0:duration=${durSec},setpts=PTS-STARTPTS,scale=1920:1080[v${i}]`
      );
    }
    videoLabels.push(`[v${i}]`);
  });

  // Concat all video segments
  const n = segments.length;
  filters.push(`${videoLabels.join('')}concat=n=${n}:v=1:a=0[vout]`);

  const filterComplex = filters.join(';\n');

  const ffmpegArgs = [
    '-y',
    ...inputs.flatMap((inp) => ['-i', inp]),
    '-filter_complex', filterComplex,
    '-map', '[vout]',
    '-map', '0:a',            // audio always from main video (stream 0)
    '-c:v', 'libx264',
    '-c:a', 'aac',
    '-pix_fmt', 'yuv420p',
    '-r', '25',
    '-movflags', '+faststart',
    outPath,
  ];

  if (verbose) {
    console.log('[timeline] ffmpeg args:', ffmpegArgs.join(' '));
  }

  execFileSync('ffmpeg', ffmpegArgs, {
    stdio: verbose ? 'inherit' : 'pipe',
    maxBuffer: 64 * 1024 * 1024,
  });
}

function msFmt(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
}
