/**
 * LibraryDB — file-based JSON manifest for the Recast Companion library.
 *
 * Library root: ~/.recast-studio/library/
 *   manifest.json   — master index of all videos
 *   videos/         — copies or symlinks of video files
 *   thumbnails/     — poster-frame JPEGs
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';

const DEFAULT_ROOT = path.join(os.homedir(), '.recast-studio', 'library');
const MANIFEST_VERSION = 1;

export class LibraryDB {
  /**
   * @param {string} [root] - Override the library root directory.
   */
  constructor(root = DEFAULT_ROOT) {
    this.root = root;
    this.videosDir = path.join(root, 'videos');
    this.thumbsDir = path.join(root, 'thumbnails');
    this.manifestPath = path.join(root, 'manifest.json');
    this._ensureDirs();
  }

  // ── Internal helpers ──────────────────────────────────────────────────────

  _ensureDirs() {
    fs.mkdirSync(this.root, { recursive: true });
    fs.mkdirSync(this.videosDir, { recursive: true });
    fs.mkdirSync(this.thumbsDir, { recursive: true });
  }

  /** Load manifest from disk, or return empty manifest if missing. */
  _load() {
    if (!fs.existsSync(this.manifestPath)) {
      return { version: MANIFEST_VERSION, videos: [] };
    }
    try {
      const raw = fs.readFileSync(this.manifestPath, 'utf8');
      return JSON.parse(raw);
    } catch (e) {
      throw new Error(`Failed to parse manifest.json: ${e.message}`);
    }
  }

  /** Atomically write manifest to disk. */
  _save(manifest) {
    const tmp = this.manifestPath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), 'utf8');
    fs.renameSync(tmp, this.manifestPath);
  }

  // ── Public API ────────────────────────────────────────────────────────────

  /**
   * Return the full manifest object.
   * @returns {{ version: number, videos: VideoEntry[] }}
   */
  getManifest() {
    return this._load();
  }

  /**
   * Return all video entries.
   * @returns {VideoEntry[]}
   */
  list() {
    return this._load().videos;
  }

  /**
   * Find a video entry by id.
   * @param {string} id
   * @returns {VideoEntry|undefined}
   */
  getById(id) {
    return this._load().videos.find((v) => v.id === id);
  }

  /**
   * Import a video file into the library.
   *
   * @param {string} srcPath        - Absolute or relative path to source video.
   * @param {object} opts
   * @param {string} [opts.title]   - Human-readable title.
   * @param {string} [opts.goal]    - Goal/description of the video.
   * @param {string} [opts.url]     - Source URL used to generate the video.
   * @param {string[]} [opts.tags]  - Array of tag strings.
   * @param {boolean} [opts.link]   - If true, create a symlink instead of copying.
   * @returns {VideoEntry}          - The created manifest entry.
   */
  async importVideo(srcPath, { title = '', goal = '', url = '', tags = [], link = false } = {}) {
    const absPath = path.resolve(srcPath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`Source file not found: ${absPath}`);
    }

    const stat = fs.statSync(absPath);
    const id = randomUUID();
    const now = new Date().toISOString();

    // Build a timestamped filename to avoid collisions
    const datePart = now.slice(0, 10); // YYYY-MM-DD
    const baseName = path.basename(absPath, path.extname(absPath))
      .replace(/[^a-zA-Z0-9._-]/g, '-')
      .slice(0, 60);
    const ext = path.extname(absPath) || '.mp4';
    const filename = `${datePart}_${baseName}${ext}`;
    const destPath = path.join(this.videosDir, filename);

    // Copy or symlink
    if (link) {
      if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      fs.symlinkSync(absPath, destPath);
    } else {
      fs.copyFileSync(absPath, destPath);
    }

    // Probe video metadata
    let duration = 0;
    let resolution = 'unknown';
    try {
      const meta = await probeVideo(absPath);
      duration = meta.duration;
      resolution = meta.resolution;
    } catch {
      // Non-fatal — proceed without metadata
    }

    // Generate thumbnail
    const thumbFilename = filename.replace(/\.[^.]+$/, '.jpg');
    const thumbPath = path.join(this.thumbsDir, thumbFilename);
    try {
      const { generateThumbnail } = await import('./thumbnailer.js');
      await generateThumbnail(absPath, thumbPath);
    } catch (e) {
      process.stderr.write(`[library] Warning: thumbnail failed: ${e.message}\n`);
    }

    const entry = {
      id,
      filename,
      originalPath: absPath,
      title: title || path.basename(absPath, ext),
      goal,
      url,
      tags: Array.isArray(tags) ? tags.map((t) => String(t).trim()).filter(Boolean) : [],
      duration,
      size: stat.size,
      resolution,
      createdAt: now,
      thumbnail: `thumbnails/${thumbFilename}`,
    };

    const manifest = this._load();
    manifest.videos.push(entry);
    this._save(manifest);

    return entry;
  }

  /**
   * Add one or more tags to a video.
   * @param {string} id
   * @param {string[]} newTags
   * @returns {VideoEntry}
   */
  addTags(id, newTags) {
    const manifest = this._load();
    const entry = manifest.videos.find((v) => v.id === id);
    if (!entry) throw new Error(`Video not found: ${id}`);
    const toAdd = newTags.map((t) => String(t).trim()).filter(Boolean);
    for (const tag of toAdd) {
      if (!entry.tags.includes(tag)) entry.tags.push(tag);
    }
    this._save(manifest);
    return entry;
  }

  /**
   * Remove a video from the library manifest.
   * Does NOT delete the original source file.
   * Does delete the library copy/symlink and thumbnail.
   * @param {string} id
   */
  remove(id) {
    const manifest = this._load();
    const idx = manifest.videos.findIndex((v) => v.id === id);
    if (idx === -1) throw new Error(`Video not found: ${id}`);
    const entry = manifest.videos[idx];

    // Remove library copy / symlink
    const copyPath = path.join(this.videosDir, entry.filename);
    if (fs.existsSync(copyPath)) fs.unlinkSync(copyPath);

    // Remove thumbnail
    const thumbPath = path.join(this.root, entry.thumbnail);
    if (fs.existsSync(thumbPath)) fs.unlinkSync(thumbPath);

    manifest.videos.splice(idx, 1);
    this._save(manifest);
  }
}

// ── Utility: ffprobe wrapper ─────────────────────────────────────────────────

/**
 * Probe a video file for duration and resolution.
 * @param {string} videoPath
 * @returns {Promise<{duration: number, resolution: string}>}
 */
async function probeVideo(videoPath) {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);

  const { stdout } = await execFileAsync('ffprobe', [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,duration',
    '-of', 'json',
    videoPath,
  ]);
  const data = JSON.parse(stdout);
  const stream = (data.streams || [])[0] || {};
  const duration = parseFloat(stream.duration) || 0;
  const resolution =
    stream.width && stream.height ? `${stream.width}x${stream.height}` : 'unknown';
  return { duration, resolution };
}
