// Tiny pure-Node HTTP server. Endpoints:
//   GET  /              -> index.html
//   GET  /api/events    -> SSE stream of progress logs
//   POST /api/train     -> kick off a training run; events emitted on the SSE channel
//   GET  /api/voices    -> list of kokoro voices (best-effort)
//   GET  /output/<file> -> serves files from ./output
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const RUN_TIMEOUT_MS = Number(process.env.RECAST_RUN_TIMEOUT_MS) || 30 * 60_000; // 30 min
const MAX_LINE_LENGTH = 4096;
const clients = new Set();
let activeRun = null; // { child, kill }

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try { res.write(payload); } catch {}
  }
}

function broadcastChildBytes(buf) {
  // Coerce to UTF-8 with replacement and cap line length so a misbehaving child
  // can't blow up SSE clients with multi-MB lines or invalid byte sequences.
  let line = buf.toString('utf8');
  if (line.length > MAX_LINE_LENGTH) {
    line = line.slice(0, MAX_LINE_LENGTH) + '…[truncated]';
  }
  broadcast('log', { line });
}

function serveFile(res, filePath, contentType) {
  if (!fs.existsSync(filePath)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': contentType });
  fs.createReadStream(filePath).pipe(res);
}

async function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function runTrain({ goal, url, output, voice, brand, llm, refreshBrand }) {
  if (activeRun) {
    const err = new Error('A training run is already in progress');
    err.statusCode = 409;
    throw err;
  }
  const outDir = path.join(process.cwd(), 'output');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, output || `recast-${Date.now()}.mp4`);

  const args = ['bin/recast.js', 'train', '--goal', goal, '--url', url, '--output', outPath];
  if (voice) args.push('--voice', voice);
  if (brand) args.push('--brand', brand);
  if (llm) args.push('--llm', llm);
  if (refreshBrand) args.push('--refresh-brand');
  const child = spawn('node', args, { cwd: path.resolve(__dirname, '..') });

  child.stdout.on('data', broadcastChildBytes);
  child.stderr.on('data', broadcastChildBytes);

  const timer = setTimeout(() => {
    broadcast('log', { line: `[studio] timeout after ${RUN_TIMEOUT_MS / 1000}s — terminating child\n` });
    try { child.kill('SIGTERM'); } catch {}
  }, RUN_TIMEOUT_MS);

  activeRun = {
    child,
    kill: () => {
      try { child.kill('SIGTERM'); } catch {}
    },
  };

  child.on('close', (code) => {
    clearTimeout(timer);
    activeRun = null;
    const fileUrl = code === 0
      ? `/output/${encodeURIComponent(path.basename(outPath))}`
      : null;
    broadcast('done', { code, file: fileUrl });
  });
  child.on('error', (err) => {
    clearTimeout(timer);
    activeRun = null;
    broadcast('log', { line: `[studio] spawn error: ${err.message}\n` });
    broadcast('done', { code: -1, file: null });
  });
  return outPath;
}

export function startServer({ port = 7777, host = process.env.RECAST_BIND_HOST || '127.0.0.1' } = {}) {
  const outputRoot = path.resolve(process.cwd(), 'output');

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, `http://${req.headers.host}`);

    if (req.method === 'GET' && u.pathname === '/') {
      return serveFile(res, path.join(__dirname, 'index.html'), 'text/html; charset=utf-8');
    }

    if (req.method === 'GET' && u.pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write('retry: 1000\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    if (req.method === 'POST' && u.pathname === '/api/train') {
      try {
        const body = await readJson(req);
        if (!body.goal || !body.url) {
          res.writeHead(400); return res.end('goal and url required');
        }
        const outPath = runTrain(body);
        res.writeHead(202, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, output: outPath }));
      } catch (e) {
        res.writeHead(e.statusCode || 500); return res.end(e.message);
      }
    }

    if (req.method === 'POST' && u.pathname === '/api/cancel') {
      if (!activeRun) { res.writeHead(404); return res.end('no active run'); }
      activeRun.kill();
      res.writeHead(202); return res.end('cancelling');
    }

    if (req.method === 'GET' && u.pathname === '/api/voices') {
      try {
        const { listVoices } = await import('../lib/tts.js');
        const voices = await listVoices();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(voices));
      } catch {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(['af_heart']));
      }
    }

    if (req.method === 'GET' && u.pathname.startsWith('/output/')) {
      const rel = decodeURIComponent(u.pathname.slice('/output/'.length));
      const candidate = path.resolve(outputRoot, rel);
      // Reject anything that resolves outside ./output (path traversal).
      if (candidate !== outputRoot && !candidate.startsWith(outputRoot + path.sep)) {
        res.writeHead(400); return res.end('invalid path');
      }
      return serveFile(res, candidate, 'video/mp4');
    }

    res.writeHead(404); res.end('not found');
  });

  server.listen(port, host, () => {
    console.log(`[studio] http://${host}:${port}`);
  });
  return server;
}
