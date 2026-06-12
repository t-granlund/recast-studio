// Voice clone management — detect best available TTS provider, register voices,
// and route synthesis for `clone:<name>` voice IDs.
//
// Provider tiers (best → fallback):
//  1. XTTS-v2  — real voice clone via Coqui XTTS server
//  2. Piper    — curated pretrained voices (no true clone)
//  3. Kokoro   — built-in default (no clone support, just registers the name)

import fs from 'node:fs/promises';
import path from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { checkXttsAvailable, synthesizeXtts } from './xtts-client.js';
import { checkPiperAvailable, synthesizePiper } from './piper-client.js';

const execFileP = promisify(execFile);

// voices/ lives at the project root, one directory up from lib/voice/
const __dir = path.dirname(new URL(import.meta.url).pathname);
export const voicesDir = path.resolve(__dir, '../../voices');

const TEST_PHRASE = 'Voice clone ready. The quick brown fox jumps over the lazy dog.';

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function voiceDir(name) {
  return path.join(voicesDir, name);
}

function metaPath(name) {
  return path.join(voiceDir(name), 'meta.json');
}

async function readMeta(name) {
  try {
    return JSON.parse(await fs.readFile(metaPath(name), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Detect the best available TTS provider.
 * Returns 'xtts' | 'piper' | 'kokoro'
 */
async function detectProvider() {
  if (await checkXttsAvailable()) return 'xtts';
  if (await checkPiperAvailable()) return 'piper';
  return 'kokoro';
}

/**
 * Convert an audio file to a normalised WAV suitable for XTTS:
 *   mono, 22050 Hz, max 30 seconds.
 * Requires ffmpeg on PATH.
 */
async function normalizeAudio(inputPath, outputPath) {
  await execFileP('ffmpeg', [
    '-y',
    '-i', inputPath,
    '-ac', '1',
    '-ar', '22050',
    '-t', '30',
    outputPath,
  ]);
}

/**
 * Validate basic constraints on the sample audio.
 * Uses ffprobe to read duration and format.
 */
async function validateSample(samplePath) {
  const ext = path.extname(samplePath).toLowerCase();
  if (!['.wav', '.mp3'].includes(ext)) {
    throw new Error(`Unsupported format "${ext}". Provide a .wav or .mp3 file.`);
  }

  // Use ffprobe to get duration
  try {
    const { stdout } = await execFileP('ffprobe', [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      samplePath,
    ]);
    const duration = parseFloat(stdout.trim());
    if (isNaN(duration)) throw new Error('Could not determine audio duration.');
    if (duration < 6) throw new Error(`Sample too short (${duration.toFixed(1)}s). Minimum is 6 seconds.`);
    if (duration > 60) throw new Error(`Sample too long (${duration.toFixed(1)}s). Maximum is 60 seconds.`);
  } catch (e) {
    if (e.message.startsWith('Sample')) throw e;
    // ffprobe not available — skip duration check
    console.warn('[clone] ffprobe not available; skipping duration validation.');
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Clone a voice from a sample audio file (XTTS) or register a Piper voice ID.
 *
 * @param {object} opts
 * @param {string}  opts.samplePath   - Path to the sample audio (wav/mp3). Required for XTTS.
 * @param {string}  opts.name         - Name for this voice (used as the voice ID suffix)
 * @param {string}  [opts.language]   - Language code (default: 'en')
 * @param {string}  [opts.piperModel] - Piper model ID/path (skips XTTS; registers Piper voice)
 * @returns {Promise<{voiceId: string, meta: object, testPath: string|null}>}
 */
export async function cloneVoice({ samplePath, name, language = 'en', piperModel = null }) {
  if (!name || !/^[a-zA-Z0-9_-]+$/.test(name)) {
    throw new Error('Voice name must contain only letters, digits, hyphens, and underscores.');
  }

  const dir = voiceDir(name);
  mkdirSync(dir, { recursive: true });
  mkdirSync(voicesDir, { recursive: true });

  let provider;
  let sample = null;

  if (piperModel) {
    // Explicitly requested Piper — skip XTTS even if available
    provider = 'piper';
  } else {
    if (!samplePath) throw new Error('--sample <audio> is required (unless using --piper-model).');
    provider = await detectProvider();
  }

  const meta = {
    name,
    provider,
    sample: null,
    piperModel: piperModel || null,
    createdAt: new Date().toISOString(),
    language,
  };

  let testPath = null;

  if (provider === 'xtts') {
    // Validate and normalise sample audio
    await validateSample(samplePath);
    const normalizedPath = path.join(dir, 'sample.wav');
    console.log(`[clone] Normalising audio with ffmpeg -> ${normalizedPath}`);
    await normalizeAudio(samplePath, normalizedPath);
    meta.sample = normalizedPath;

    // Test synthesis
    testPath = path.join(dir, 'test.wav');
    console.log(`[clone] Running test synthesis via XTTS-v2...`);
    await synthesizeXtts({
      text: TEST_PHRASE,
      speakerWavPath: normalizedPath,
      outPath: testPath,
      language,
    });
    console.log(`[clone] Test audio saved to ${testPath}`);
  } else if (provider === 'piper') {
    if (piperModel) {
      meta.piperModel = piperModel;
      console.log(`[clone] Registering Piper voice "${piperModel}" as "${name}".`);
      // Optionally run a test synthesis
      try {
        testPath = path.join(dir, 'test.wav');
        await synthesizePiper({ text: TEST_PHRASE, voiceModel: piperModel, outPath: testPath });
        console.log(`[clone] Test audio saved to ${testPath}`);
      } catch (e) {
        console.warn(`[clone] Test synthesis skipped: ${e.message}`);
        testPath = null;
      }
    } else {
      // Piper available but user provided a sample — we cannot truly clone; warn them
      console.warn('[clone] XTTS-v2 server not reachable. Piper does not support real voice cloning.');
      console.warn('[clone] To register a Piper voice instead, use: --piper-model <model_id>');
      console.warn('[clone] Falling back to registering a Kokoro voice entry (no cloning).');
      provider = 'kokoro';
      meta.provider = 'kokoro';
      if (samplePath) {
        // Still store the sample for potential future use
        const storedPath = path.join(dir, 'sample.wav');
        await normalizeAudio(samplePath, storedPath).catch(() => {});
        meta.sample = storedPath;
      }
      console.warn('[clone] Voice registered as kokoro fallback. Re-run once XTTS server is running.');
    }
  } else {
    // Kokoro — no clone capability; just register the entry so the user knows
    console.warn('[clone] No cloning provider available. Registered as kokoro fallback only.');
    if (samplePath) {
      try {
        const storedPath = path.join(dir, 'sample.wav');
        await normalizeAudio(samplePath, storedPath).catch(() => {});
        meta.sample = storedPath;
      } catch {
        // ignore
      }
    }
  }

  // Write meta.json
  await fs.writeFile(metaPath(name), JSON.stringify(meta, null, 2));

  const voiceId = `clone:${name}`;
  console.log(`[clone] Voice "${name}" registered (provider: ${provider}). Use with --voice "${voiceId}".`);
  return { voiceId, meta, testPath };
}

/**
 * List all registered cloned voices.
 *
 * @returns {Promise<Array<{name, provider, createdAt, hasTest}>>}
 */
export async function listClonedVoices() {
  mkdirSync(voicesDir, { recursive: true });

  let entries;
  try {
    entries = await fs.readdir(voicesDir);
  } catch {
    return [];
  }

  const results = [];
  for (const entry of entries) {
    if (entry === '.gitkeep') continue;
    const meta = await readMeta(entry);
    if (!meta) continue;
    const testFile = path.join(voiceDir(entry), 'test.wav');
    const hasTest = existsSync(testFile);
    results.push({ name: meta.name, provider: meta.provider, createdAt: meta.createdAt, hasTest });
  }
  return results;
}

/**
 * Synthesize text using a cloned voice.
 *
 * @param {object} opts
 * @param {string} opts.voiceId  - Voice ID in the form `clone:<name>`
 * @param {string} opts.text     - Text to synthesize
 * @param {string} opts.outPath  - Output WAV path
 */
export async function synthesizeWithCloned({ voiceId, text, outPath }) {
  if (!voiceId.startsWith('clone:')) {
    throw new Error(`Expected a voiceId starting with "clone:", got "${voiceId}"`);
  }
  const name = voiceId.slice('clone:'.length);
  const meta = await readMeta(name);
  if (!meta) throw new Error(`No voice named "${name}" found in ${voicesDir}. Run: recast voice clone --name ${name}`);

  switch (meta.provider) {
    case 'xtts': {
      if (!meta.sample) throw new Error(`Voice "${name}" has no sample audio stored.`);
      await synthesizeXtts({ text, speakerWavPath: meta.sample, outPath, language: meta.language || 'en' });
      break;
    }
    case 'piper': {
      if (!meta.piperModel) throw new Error(`Voice "${name}" has no piper model registered.`);
      await synthesizePiper({ text, voiceModel: meta.piperModel, outPath });
      break;
    }
    case 'kokoro':
    default: {
      // Delegate to the kokoro path via tts.js by throwing a clear error —
      // the tts.js routing layer handles kokoro directly; we should not reach here
      // for kokoro voices in normal flow. If we do, synthesize with a simple fallback.
      throw new Error(
        `Voice "${name}" is registered as kokoro fallback but routed through clone path. ` +
        `Use a plain kokoro voice name (e.g. "af_heart") instead of "clone:${name}".`
      );
    }
  }

  return outPath;
}
