#!/usr/bin/env node
/**
 * scripts/library.mjs — Recast Companion Library CLI
 *
 * Subcommands:
 *   import <video-path> [--title T] [--goal G] [--url U] [--tags a,b,c] [--link]
 *   list [--tag X] [--json]
 *   search <query>
 *   tag <id> <tag...>
 *   remove <id>
 *   serve [--port 7778]
 *
 * Exit codes:
 *   0 — success
 *   1 — general error / bad input
 *   2 — item not found
 */

import { LibraryDB } from '../lib/library/index.js';
import { search } from '../lib/library/search.js';

// ── Utilities ──────────────────────────────────────────────────────────────

function die(msg, code = 1) {
  process.stderr.write(`[library] Error: ${msg}\n`);
  process.exit(code);
}

function log(msg) {
  process.stdout.write(msg + '\n');
}

/**
 * Minimal arg parser — no external deps.
 * Returns { flags: {name: value}, positional: string[] }
 */
function parseArgs(argv) {
  const flags = {};
  const positional = [];
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const name = arg.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        // Boolean flag
        flags[name] = true;
        i++;
      } else {
        flags[name] = next;
        i += 2;
      }
    } else {
      positional.push(arg);
      i++;
    }
  }
  return { flags, positional };
}

function fmtDuration(sec) {
  if (!sec || isNaN(sec)) return '0:00';
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  const ss = String(s % 60).padStart(2, '0');
  return `${m}:${ss}`;
}

function fmtDate(iso) {
  if (!iso) return '';
  return iso.slice(0, 10);
}

function fmtSize(bytes) {
  if (!bytes) return '0 B';
  if (bytes > 1e9) return (bytes / 1e9).toFixed(1) + ' GB';
  if (bytes > 1e6) return (bytes / 1e6).toFixed(1) + ' MB';
  return (bytes / 1e3).toFixed(0) + ' KB';
}

function truncate(str, max) {
  if (!str) return '';
  return str.length > max ? str.slice(0, max - 1) + '…' : str;
}

// ── Table renderer ─────────────────────────────────────────────────────────

function renderTable(videos) {
  if (videos.length === 0) {
    log('(no videos)');
    return;
  }

  const cols = [
    { header: 'ID (short)', key: (v) => v.id.slice(0, 8) + '…', width: 11 },
    { header: 'Title',      key: (v) => truncate(v.title, 36),    width: 36 },
    { header: 'Duration',   key: (v) => fmtDuration(v.duration),  width: 9 },
    { header: 'Size',       key: (v) => fmtSize(v.size),          width: 9 },
    { header: 'Tags',       key: (v) => (v.tags || []).join(', '), width: 28 },
    { header: 'Date',       key: (v) => fmtDate(v.createdAt),     width: 10 },
  ];

  const sep = '+' + cols.map((c) => '-'.repeat(c.width + 2)).join('+') + '+';
  const row = (cells) =>
    '|' + cells.map((c, i) => ' ' + String(c).padEnd(cols[i].width) + ' ').join('|') + '|';

  log(sep);
  log(row(cols.map((c) => c.header)));
  log(sep);
  for (const v of videos) {
    log(row(cols.map((c) => c.key(v))));
  }
  log(sep);
  log(`${videos.length} video${videos.length !== 1 ? 's' : ''}`);
}

// ── Subcommands ────────────────────────────────────────────────────────────

async function cmdImport(args) {
  const { flags, positional } = parseArgs(args);
  const videoPath = positional[0];
  if (!videoPath) die('Usage: import <video-path> [--title T] [--goal G] [--url U] [--tags a,b,c] [--link]');

  const tags = flags.tags
    ? String(flags.tags).split(',').map((t) => t.trim()).filter(Boolean)
    : [];

  log(`[library] Importing: ${videoPath}`);
  if (flags.link) log('[library] Mode: symlink (--link)');
  else             log('[library] Mode: copy');

  try {
    const db = new LibraryDB();
    const entry = await db.importVideo(videoPath, {
      title: flags.title || '',
      goal: flags.goal || '',
      url: flags.url || '',
      tags,
      link: !!flags.link,
    });
    log(`[library] ✓ Imported as ID: ${entry.id}`);
    log(`[library]   Filename : ${entry.filename}`);
    log(`[library]   Thumbnail: ${entry.thumbnail}`);
    log(`[library]   Duration : ${fmtDuration(entry.duration)}`);
    log(`[library]   Tags     : ${(entry.tags || []).join(', ') || '(none)'}`);
  } catch (e) {
    die(e.message);
  }
}

async function cmdList(args) {
  const { flags } = parseArgs(args);

  try {
    const db = new LibraryDB();
    let videos = db.list();

    if (flags.tag) {
      const filterTag = String(flags.tag).toLowerCase();
      videos = videos.filter((v) => (v.tags || []).map((t) => t.toLowerCase()).includes(filterTag));
    }

    if (flags.json) {
      log(JSON.stringify(videos, null, 2));
    } else {
      renderTable(videos);
    }
  } catch (e) {
    die(e.message);
  }
}

async function cmdSearch(args) {
  const { positional } = parseArgs(args);
  const query = positional.join(' ');
  if (!query.trim()) die('Usage: search <query>');

  try {
    const db = new LibraryDB();
    const videos = db.list();
    const results = search(videos, query);

    if (results.length === 0) {
      log(`No results for: "${query}"`);
      return;
    }
    log(`Found ${results.length} result${results.length !== 1 ? 's' : ''} for: "${query}"\n`);
    renderTable(results);
  } catch (e) {
    die(e.message);
  }
}

async function cmdTag(args) {
  const { positional } = parseArgs(args);
  const id = positional[0];
  const newTags = positional.slice(1);

  if (!id || newTags.length === 0) die('Usage: tag <id> <tag...>');

  try {
    const db = new LibraryDB();

    // Support short IDs — find full ID by prefix
    const all = db.list();
    let fullId = id;
    if (id.length < 36) {
      const match = all.find((v) => v.id.startsWith(id));
      if (!match) die(`No video found with ID starting with: ${id}`, 2);
      fullId = match.id;
    }

    const entry = db.addTags(fullId, newTags);
    log(`[library] ✓ Tags updated for: ${entry.title || entry.filename}`);
    log(`[library]   Tags: ${entry.tags.join(', ')}`);
  } catch (e) {
    if (e.message.startsWith('Video not found')) die(e.message, 2);
    die(e.message);
  }
}

async function cmdRemove(args) {
  const { positional } = parseArgs(args);
  const id = positional[0];
  if (!id) die('Usage: remove <id>');

  try {
    const db = new LibraryDB();

    // Support short IDs
    const all = db.list();
    let fullId = id;
    if (id.length < 36) {
      const match = all.find((v) => v.id.startsWith(id));
      if (!match) die(`No video found with ID starting with: ${id}`, 2);
      fullId = match.id;
    }

    const entry = db.getById(fullId);
    db.remove(fullId);
    log(`[library] ✓ Removed: ${entry ? (entry.title || entry.filename) : fullId}`);
    log('[library]   Original source file was NOT deleted.');
  } catch (e) {
    if (e.message.startsWith('Video not found')) die(e.message, 2);
    die(e.message);
  }
}

async function cmdServe(args) {
  const { flags } = parseArgs(args);
  const port = flags.port ? parseInt(flags.port, 10) : 7778;

  try {
    const { startLibraryServer } = await import('../lib/library/server.js');
    startLibraryServer({ port });
  } catch (e) {
    die(`Failed to start server: ${e.message}`);
  }
}

// ── Usage ──────────────────────────────────────────────────────────────────

function usage() {
  log(`
Recast Companion Library CLI

Usage:
  node scripts/library.mjs <subcommand> [options]

Subcommands:
  import <video-path> [--title T] [--goal G] [--url U] [--tags a,b,c] [--link]
      Import a video into the library. Uses copy by default; --link creates a symlink.

  list [--tag X] [--json]
      List all videos. Optionally filter by tag or output as JSON.

  search <query>
      Full-text search across title, goal, url, and tags.

  tag <id> <tag...>
      Add one or more tags to a video (by full or short ID).

  remove <id>
      Remove a video from the library. Does NOT delete the original source file.

  serve [--port 7778]
      Start the library browser UI server on the given port.

Library location: ~/.recast-studio/library/
`.trim());
}

// ── Entrypoint ─────────────────────────────────────────────────────────────

const [,, subcommand, ...rest] = process.argv;

switch (subcommand) {
  case 'import': await cmdImport(rest); break;
  case 'list':   await cmdList(rest);   break;
  case 'search': await cmdSearch(rest); break;
  case 'tag':    await cmdTag(rest);    break;
  case 'remove': await cmdRemove(rest); break;
  case 'serve':  await cmdServe(rest);  break;
  default:
    usage();
    process.exit(subcommand ? 1 : 0);
}
