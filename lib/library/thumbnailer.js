/**
 * thumbnailer.js — Extract a poster frame from a video using ffmpeg.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';

const execFileAsync = promisify(execFile);

/**
 * Get the duration of a video in seconds via ffprobe.
 * Returns 0 on failure.
 * @param {string} videoPath
 * @returns {Promise<number>}
 */
async function getVideoDuration(videoPath) {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=duration',
      '-of', 'json',
      videoPath,
    ]);
    const data = JSON.parse(stdout);
    const stream = (data.streams || [])[0] || {};
    return parseFloat(stream.duration) || 0;
  } catch {
    return 0;
  }
}

/**
 * Extract a single frame from a video and save it as a JPEG.
 *
 * If the video is shorter than `atSec`, falls back to `atSec / 2`.
 * If still out of range, uses frame at 0.
 *
 * @param {string} videoPath   - Absolute path to the source video.
 * @param {string} outJpgPath  - Absolute path for the output JPEG.
 * @param {object} [opts]
 * @param {number} [opts.atSec=2] - Seek position in seconds.
 * @returns {Promise<void>}
 */
export async function generateThumbnail(videoPath, outJpgPath, { atSec = 2 } = {}) {
  // Ensure output directory exists
  fs.mkdirSync(path.dirname(outJpgPath), { recursive: true });

  const duration = await getVideoDuration(videoPath);

  // Determine the seek time
  let seekSec = atSec;
  if (duration > 0 && seekSec >= duration) {
    seekSec = atSec / 2;
  }
  if (duration > 0 && seekSec >= duration) {
    seekSec = 0;
  }

  // Run ffmpeg to extract one frame
  await execFileAsync('ffmpeg', [
    '-y',                      // overwrite output
    '-ss', String(seekSec),    // seek before input for speed
    '-i', videoPath,
    '-frames:v', '1',          // single frame
    '-q:v', '3',               // JPEG quality (1=best, 31=worst; 3 is near-lossless)
    outJpgPath,
  ]);
}
