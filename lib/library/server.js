/**
 * lib/library/server.js
 *
 * Standalone HTTP server for the Recast Companion Library.
 * Runs on port 7778 by default (separate from studio/server.js on 7777).
 *
 * Endpoints:
 *   GET /                          → library.html
 *   GET /api/library               → manifest JSON
 *   GET /api/videos/<filename>     → stream video (Range support)
 *   GET /api/thumbnails/<filename> → thumbnail JPEG
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const LIBRARY_ROOT = path.join(os.homedir(), '.recast-studio', 'library');
const VIDEOS_ROOT = path.join(LIBRARY_ROOT, 'videos');
const THUMBS_ROOT = path.join(LIBRARY_ROOT, 'thumbnails');
const MANIFEST_PATH = path.join(LIBRARY_ROOT, 'manifest.json');

/**
 * Resolve a filename under a fixed root and verify the canonical path stays
 * inside that root. Catches `..` segments, absolute-path injections, and
 * symlink escapes the simple substring check missed.
 */
function safeJoin(root, filename) {
  const requested = path.join(root, filename);
  const rootResolved = fs.realpathSync.native(root);
  let resolved;
  try {
    resolved = fs.realpathSync.native(requested);
  } catch {
    // File doesn't exist (yet) — fall back to the lexically resolved form so
    // we can still verify containment for 404-bound requests.
    resolved = path.resolve(requested);
  }
  if (resolved !== rootResolved && !resolved.startsWith(rootResolved + path.sep)) {
    return null;
  }
  return resolved;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function readManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    return { version: 1, videos: [] };
  }
  try {
    return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  } catch {
    return { version: 1, videos: [] };
  }
}

function sendJson(res, data, status = 200) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendError(res, status, message) {
  res.writeHead(status, { 'Content-Type': 'text/plain' });
  res.end(message);
}

/**
 * Serve a file with Range request support (for video streaming).
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 * @param {string} filePath
 * @param {string} contentType
 */
function serveFile(req, res, filePath, contentType) {
  if (!fs.existsSync(filePath)) {
    return sendError(res, 404, 'Not found');
  }

  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const rangeHeader = req.headers['range'];

  if (rangeHeader) {
    // Parse "bytes=start-end"
    const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
      return res.end();
    }

    const start = match[1] !== '' ? parseInt(match[1], 10) : 0;
    const end = match[2] !== '' ? parseInt(match[2], 10) : totalSize - 1;

    if (start > end || end >= totalSize) {
      res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
      return res.end();
    }

    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${totalSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': contentType,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Content-Length': totalSize,
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

// ── Request handler ───────────────────────────────────────────────────────────

function handleRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET' });
    return res.end();
  }

  if (req.method !== 'GET') {
    return sendError(res, 405, 'Method Not Allowed');
  }

  // Root → library.html
  if (pathname === '/' || pathname === '/library' || pathname === '/library.html') {
    const htmlPath = path.join(__dirname, '../../studio/library.html');
    if (!fs.existsSync(htmlPath)) {
      return sendError(res, 404, 'library.html not found');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(htmlPath).pipe(res);
  }

  // API: manifest
  if (pathname === '/api/library') {
    return sendJson(res, readManifest());
  }

  // API: video streaming
  if (pathname.startsWith('/api/videos/')) {
    const filename = decodeURIComponent(pathname.slice('/api/videos/'.length));
    const filePath = safeJoin(VIDEOS_ROOT, filename);
    if (!filePath) return sendError(res, 400, 'Invalid filename');
    return serveFile(req, res, filePath, 'video/mp4');
  }

  // API: thumbnail serving
  if (pathname.startsWith('/api/thumbnails/')) {
    const filename = decodeURIComponent(pathname.slice('/api/thumbnails/'.length));
    const filePath = safeJoin(THUMBS_ROOT, filename);
    if (!filePath) return sendError(res, 400, 'Invalid filename');
    return serveFile(req, res, filePath, 'image/jpeg');
  }

  return sendError(res, 404, 'Not found');
}

// ── Start server ─────────────────────────────────────────────────────────────

export function startLibraryServer({ port = 7778, host = process.env.RECAST_BIND_HOST || '127.0.0.1' } = {}) {
  // Make sure the directories we serve from exist so realpathSync doesn't throw
  // before the user has imported anything.
  for (const d of [LIBRARY_ROOT, VIDEOS_ROOT, THUMBS_ROOT]) {
    fs.mkdirSync(d, { recursive: true });
  }
  const server = http.createServer(handleRequest);
  server.listen(port, host, () => {
    console.log(`[library-server] http://${host}:${port}`);
    console.log(`[library-server] UI:  http://${host}:${port}/`);
    console.log(`[library-server] API: http://${host}:${port}/api/library`);
  });
  return server;
}

// Allow running directly: node lib/library/server.js [--port N]
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const portArg = process.argv.indexOf('--port');
  const port = portArg !== -1 ? parseInt(process.argv[portArg + 1], 10) : 7778;
  startLibraryServer({ port });
}
