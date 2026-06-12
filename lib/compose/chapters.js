// chapters.js — write mp4 chapter metadata via ffmpeg's FFMETADATA format.
//
// Usage:
//   import { writeChapters } from './chapters.js';
//
//   writeChapters({
//     inputVideo : 'composite-no-chapters.mp4',
//     outputVideo: 'composite.mp4',
//     title      : 'Delta Crown Complete Brand Story',
//     chapters   : [
//       { title: 'Brand Introduction',    startMs: 0,     endMs: 15000 },
//       { title: 'Crown Weft Walkthrough', startMs: 15000, endMs: 45000 },
//     ],
//   });
//
// The function writes a temporary FFMETADATA1 file, calls ffmpeg with
// -map_metadata 1 -codec copy, then removes the temp file.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/**
 * Serialise an FFMETADATA1 document from a list of chapter entries.
 *
 * @param {string}  title     Global title written to the container.
 * @param {Array<{ title: string, startMs: number, endMs: number }>} chapters
 * @returns {string}          The full text content for the metadata file.
 */
export function buildMetadataFile(title, chapters) {
  const lines = [';FFMETADATA1', `title=${title}`, ''];
  for (const ch of chapters) {
    lines.push('[CHAPTER]');
    lines.push('TIMEBASE=1/1000');
    lines.push(`START=${Math.round(ch.startMs)}`);
    lines.push(`END=${Math.round(ch.endMs)}`);
    lines.push(`title=${ch.title}`);
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * Burn chapter markers (and optional title) into an mp4 by muxing a
 * generated FFMETADATA1 file.  Uses codec copy — no re-encode.
 *
 * @param {object} opts
 * @param {string}  opts.inputVideo   Path to the source mp4.
 * @param {string}  opts.outputVideo  Path for the output mp4 with chapters.
 * @param {string}  opts.title        Container title metadata value.
 * @param {Array<{ title: string, startMs: number, endMs: number }>} opts.chapters
 */
export function writeChapters({ inputVideo, outputVideo, title, chapters }) {
  if (!chapters || chapters.length === 0) {
    // Nothing to do — just copy the file.
    fs.copyFileSync(inputVideo, outputVideo);
    return;
  }

  const metaContent = buildMetadataFile(title, chapters);
  const metaFile = path.join(os.tmpdir(), `recast-chapters-${Date.now()}.txt`);
  fs.writeFileSync(metaFile, metaContent, 'utf8');

  try {
    const result = spawnSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error',
      '-y',
      '-i', inputVideo,
      '-i', metaFile,
      '-map_metadata', '1',
      '-codec', 'copy',
      outputVideo,
    ], { encoding: 'utf8' });

    if (result.status !== 0) {
      throw new Error(
        `ffmpeg chapter mux failed (exit ${result.status}).\n${result.stderr || ''}`
      );
    }
  } finally {
    try { fs.unlinkSync(metaFile); } catch { /* non-fatal */ }
  }
}

/**
 * Convert an array of clip segments (with durations and chapter titles) into
 * the chapter list expected by writeChapters.
 *
 * @param {Array<{ chapter?: string, durationMs: number }>} segments
 *   Each segment describes one clip (or intro card).  If `chapter` is
 *   omitted the segment is skipped in the chapter list.
 * @returns {Array<{ title: string, startMs: number, endMs: number }>}
 */
export function buildChapterList(segments) {
  const chapters = [];
  let cursor = 0;
  for (const seg of segments) {
    const end = cursor + seg.durationMs;
    if (seg.chapter) {
      chapters.push({ title: seg.chapter, startMs: cursor, endMs: end });
    }
    cursor = end;
  }
  return chapters;
}
