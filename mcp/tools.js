// mcp/tools.js — Tool definitions and handlers for Recast Studio MCP server.
// Each handler shells out to the CLI and returns MCP-shaped content.
import { spawn } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const RECAST_BIN = path.join(REPO_ROOT, 'bin', 'recast.js');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Run a CLI command, collect stdout+stderr, resolve with combined output. */
function runCli(args, { timeout = 300_000 } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const proc = spawn('node', [RECAST_BIN, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: REPO_ROOT,
    });

    let settled = false;
    let timer = null;

    const cleanup = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      if (!proc.killed && proc.exitCode === null) {
        try { proc.kill('SIGTERM'); } catch {}
      }
    };
    const resolveOnce = (value) => { if (!settled) { settled = true; cleanup(); resolve(value); } };
    const rejectOnce = (err) => { if (!settled) { settled = true; cleanup(); reject(err); } };

    proc.stdout.on('data', (d) => chunks.push(d));
    proc.stderr.on('data', (d) => chunks.push(d));

    timer = setTimeout(() => {
      rejectOnce(new Error(`recast CLI timed out after ${timeout / 1000}s`));
    }, timeout);

    proc.on('close', (code) => {
      const output = Buffer.concat(chunks).toString('utf8');
      if (code === 0) resolveOnce(output);
      else rejectOnce(new Error(`recast exited ${code}:\n${output}`));
    });

    proc.on('error', (err) => rejectOnce(err));
  });
}

/** Wrap a result string in MCP content format. */
function textResult(text) {
  return { content: [{ type: 'text', text: String(text) }] };
}

/** Wrap an error in MCP content format. */
function errorResult(err) {
  return {
    content: [{ type: 'text', text: `ERROR: ${err?.message || String(err)}` }],
    isError: true,
  };
}

/** Get ffprobe duration in seconds (best-effort, returns null on failure). */
async function probeDuration(filePath) {
  return new Promise((resolve) => {
    const proc = spawn('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    proc.stdout.on('data', (d) => out.push(d));
    proc.on('close', () => {
      const val = parseFloat(Buffer.concat(out).toString().trim());
      resolve(isNaN(val) ? null : val);
    });
    proc.on('error', () => resolve(null));
  });
}

/** Recursively list .mp4 files under a directory. */
async function listMp4s(dir) {
  const results = [];
  if (!existsSync(dir)) return results;
  async function walk(d) {
    let entries;
    try { entries = await readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile() && e.name.endsWith('.mp4')) results.push(full);
    }
  }
  await walk(dir);
  return results;
}

// ---------------------------------------------------------------------------
// Tool definitions (ListTools shape)
// ---------------------------------------------------------------------------

export const TOOL_DEFINITIONS = [
  {
    name: 'recast_train',
    description:
      'Run the full Recast Studio pipeline: plan → auto-drive → brand extract → script → TTS → render → overlay. ' +
      'Returns the path to the output MP4. This is a long-running operation (can take several minutes).',
    inputSchema: {
      type: 'object',
      properties: {
        goal: { type: 'string', description: 'What the video should teach or demonstrate.' },
        url: { type: 'string', description: 'Starting URL of the app to record.' },
        output: { type: 'string', description: 'Output MP4 file path.' },
        brand: { type: 'string', description: '(optional) Path to an existing brand.json.' },
        voice: { type: 'string', description: '(optional) TTS voice. Plain names use Kokoro (e.g. "af_heart"); use "clone:NAME" or "elevenlabs:VOICE_ID" for other providers.' },
        llm: { type: 'string', description: '(optional) Force LLM provider: synthetic | claude | codex | openai.' },
        refreshBrand: { type: 'boolean', description: '(optional) Force brand re-extraction even if cached.' },
        dryRun: { type: 'boolean', description: '(optional) Stop after planning stage and return the JSON plan.' },
      },
      required: ['goal', 'url', 'output'],
    },
  },
  {
    name: 'recast_render',
    description:
      'Manually render a Playwright trace + audio file into an MP4. ' +
      'Skips the plan/drive/TTS stages. Returns the output MP4 path.',
    inputSchema: {
      type: 'object',
      properties: {
        trace: { type: 'string', description: 'Path to trace.zip from Playwright.' },
        audio: { type: 'string', description: 'Path to narration audio file (WAV or MP3).' },
        output: { type: 'string', description: 'Output MP4 file path.' },
        srt: { type: 'string', description: '(optional) Path to SRT subtitle file.' },
      },
      required: ['trace', 'audio', 'output'],
    },
  },
  {
    name: 'recast_brand',
    description:
      'Extract a brand pack (colors, fonts, logo, name) for any public URL. ' +
      'Result is always cached to ~/.recast-studio/brands/<domain>.json.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Public website URL to extract branding from.' },
        refresh: { type: 'boolean', description: '(optional) Force re-extraction even if cached.' },
      },
      required: ['url'],
    },
  },
  {
    name: 'recast_list_videos',
    description:
      'List all MP4 videos under ./output/ and ~/.recast-studio/library/ with metadata: ' +
      'file size, duration (via ffprobe), and modification time.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
  {
    name: 'recast_voices',
    description: 'Return the list of available Kokoro TTS voices that can be used with recast_train.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: [],
    },
  },
];

// ---------------------------------------------------------------------------
// Tool handlers
// ---------------------------------------------------------------------------

export async function handleTool(name, args = {}) {
  switch (name) {
    case 'recast_train':     return handleTrain(args);
    case 'recast_render':    return handleRender(args);
    case 'recast_brand':     return handleBrand(args);
    case 'recast_list_videos': return handleListVideos();
    case 'recast_voices':    return handleVoices();
    default:
      return errorResult(new Error(`Unknown tool: ${name}`));
  }
}

// --- recast_train -----------------------------------------------------------
async function handleTrain({ goal, url, output, brand, voice, llm, refreshBrand, dryRun }) {
  if (!goal || !url || !output) {
    return errorResult(new Error('goal, url, and output are required'));
  }
  const args = ['train', '--goal', goal, '--url', url, '--output', output];
  if (brand)         args.push('--brand', brand);
  if (voice)         args.push('--voice', voice);
  if (llm)           args.push('--llm', llm);
  if (refreshBrand)  args.push('--refresh-brand');
  if (dryRun)        args.push('--dry-run');
  try {
    const out = await runCli(args, { timeout: 600_000 }); // 10 min
    return textResult(`Pipeline complete.\nOutput: ${output}\n\n${out}`);
  } catch (err) {
    return errorResult(err);
  }
}

// --- recast_render ----------------------------------------------------------
async function handleRender({ trace, audio, output, srt }) {
  if (!trace || !audio || !output) {
    return errorResult(new Error('trace, audio, and output are required'));
  }
  const args = ['render', '--trace', trace, '--audio', audio, '--output', output];
  if (srt) args.push('--srt', srt);
  try {
    const out = await runCli(args, { timeout: 300_000 });
    return textResult(`Render complete.\nOutput: ${output}\n\n${out}`);
  } catch (err) {
    return errorResult(err);
  }
}

// --- recast_brand -----------------------------------------------------------
async function handleBrand({ url, refresh }) {
  if (!url) return errorResult(new Error('url is required'));
  const args = ['brand', '--url', url];
  if (refresh) args.push('--refresh');
  try {
    const out = await runCli(args, { timeout: 120_000 });
    // out should be JSON; try to parse it so clients get a clean object description
    let parsed;
    try { parsed = JSON.parse(out); } catch { parsed = out; }
    return textResult(typeof parsed === 'string' ? parsed : JSON.stringify(parsed, null, 2));
  } catch (err) {
    return errorResult(err);
  }
}

// --- recast_list_videos -----------------------------------------------------
async function handleListVideos() {
  const dirs = [
    path.join(REPO_ROOT, 'output'),
    path.join(os.homedir(), '.recast-studio', 'library'),
  ];

  const allFiles = (await Promise.all(dirs.map(listMp4s))).flat();
  if (allFiles.length === 0) {
    return textResult('No MP4 videos found in ./output/ or ~/.recast-studio/library/');
  }

  const rows = await Promise.all(
    allFiles.map(async (fp) => {
      const s = await stat(fp);
      const dur = await probeDuration(fp);
      return {
        path: fp,
        size_mb: (s.size / 1_048_576).toFixed(2),
        duration_s: dur != null ? dur.toFixed(1) : 'unknown',
        mtime: s.mtime.toISOString(),
      };
    }),
  );

  const lines = rows.map(
    (r) => `${r.path}\n  size: ${r.size_mb} MB | duration: ${r.duration_s}s | modified: ${r.mtime}`,
  );
  return textResult(`Found ${rows.length} video(s):\n\n${lines.join('\n\n')}`);
}

// --- recast_voices ----------------------------------------------------------
async function handleVoices() {
  // Import listVoices from the lib without running the full pipeline.
  // We use dynamic import so the ESM module graph doesn't pull in kokoro at startup.
  try {
    const { listVoices } = await import('../lib/tts.js');
    const voices = await listVoices();
    return textResult(`Available TTS voices (${voices.length}):\n${voices.join('\n')}`);
  } catch (err) {
    // Fallback known list if kokoro can't load
    const fallback = ['af_heart', 'af_bella', 'am_adam', 'bf_emma', 'bm_george'];
    return textResult(
      `Could not load kokoro pipeline (${err.message}). Known default voices:\n${fallback.join('\n')}`,
    );
  }
}
