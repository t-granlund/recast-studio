// TTS routing. Three voice ID forms are supported:
//   "clone:<name>"        -> lib/voice/clone.js (XTTS / Piper / Kokoro fallback)
//   "elevenlabs:<voiceId>" -> lib/voice/elevenlabs-client.js (cloud, MP3)
//   "<kokoroVoice>"        -> kokoro-js, local, downloaded on first run (~80 MB)
//
// We synthesise one audio file per SRT cue and stitch them with ffmpeg into a
// single WAV. We always re-encode the concatenated output to PCM WAV so
// downstream renderers can rely on a uniform audio container regardless of
// which provider produced the cues.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { MODELS_DIR, ensureDirs } from './paths.js';

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

let _pipe = null;
async function getPipeline() {
  if (_pipe) return _pipe;
  ensureDirs();
  // Point HF cache at our models dir so re-runs don't re-download.
  process.env.HF_HOME = process.env.HF_HOME || MODELS_DIR;
  process.env.TRANSFORMERS_CACHE = process.env.TRANSFORMERS_CACHE || MODELS_DIR;
  console.log(`[tts] loading kokoro (${MODEL_ID}); first run downloads ~80MB to ${MODELS_DIR}`);
  const { KokoroTTS } = await import('kokoro-js');
  _pipe = await KokoroTTS.from_pretrained(MODEL_ID, { device: 'cpu', dtype: 'q8' });
  return _pipe;
}

export async function listVoices() {
  try {
    const tts = await getPipeline();
    // kokoro-js exposes voices via .voices map; fall back to known defaults.
    return Object.keys(tts.voices || {});
  } catch {
    return ['af_heart', 'af_bella', 'am_adam', 'bf_emma', 'bm_george'];
  }
}

function parseSrt(srt) {
  // Minimal SRT parser: index, time --> time, text(can be multi-line), blank line.
  const blocks = srt.split(/\r?\n\r?\n/).map((b) => b.trim()).filter(Boolean);
  return blocks.map((b) => {
    const lines = b.split(/\r?\n/);
    return { idx: Number(lines[0]), time: lines[1], text: lines.slice(2).join(' ') };
  });
}

async function synthesizeCue(tts, text, voice, outPath) {
  const audio = await tts.generate(text, { voice });
  // kokoro-js Audio object has .save(path) writing a WAV.
  await audio.save(outPath);
  return outPath;
}

// Concat heterogeneous (WAV/MP3) inputs into a single PCM WAV. We always
// re-encode so downstream consumers don't need to care which provider produced
// the per-cue files.
function ffmpegConcat(inputs, outPath) {
  if (inputs.length === 0) throw new Error('ffmpegConcat called with zero inputs');
  const listFile = path.join(os.tmpdir(), `recast-concat-${Date.now()}.txt`);
  fs.writeFileSync(listFile, inputs.map((w) => `file '${w.replace(/'/g, "'\\''")}'`).join('\n'));
  const args = [
    '-y', '-f', 'concat', '-safe', '0', '-i', listFile,
    '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le',
    outPath,
  ];
  const r = spawnSync('ffmpeg', args, { stdio: 'inherit' });
  try { fs.unlinkSync(listFile); } catch {}
  if (r.status !== 0) throw new Error('ffmpeg concat failed');
  return outPath;
}

export async function srtToNarration({ srtPath, outPath, voice = 'af_heart' }) {
  const srt = fs.readFileSync(srtPath, 'utf8');
  const cues = parseSrt(srt);
  if (cues.length === 0) throw new Error(`SRT has no cues: ${srtPath}`);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recast-tts-'));

  try {
    // --- clone:NAME — route through lib/voice/clone.js -----------------------
    if (voice && voice.startsWith('clone:')) {
      const { synthesizeWithCloned } = await import('./voice/clone.js');
      const files = [];
      for (const c of cues) {
        const w = path.join(tmpDir, `cue-${String(c.idx).padStart(4, '0')}.wav`);
        await synthesizeWithCloned({ voiceId: voice, text: c.text, outPath: w });
        files.push(w);
      }
      return ffmpegConcat(files, outPath);
    }

    // --- elevenlabs:VOICE_ID — cloud TTS, returns MP3 ------------------------
    if (voice && voice.startsWith('elevenlabs:')) {
      const voiceId = voice.slice('elevenlabs:'.length);
      if (!voiceId) throw new Error('elevenlabs voice id missing after "elevenlabs:"');
      const { synthesizeElevenLabs } = await import('./voice/elevenlabs-client.js');
      const files = [];
      for (const c of cues) {
        const m = path.join(tmpDir, `cue-${String(c.idx).padStart(4, '0')}.mp3`);
        await synthesizeElevenLabs({ voiceId, text: c.text, outPath: m });
        files.push(m);
      }
      return ffmpegConcat(files, outPath);
    }

    // --- kokoro (default) ----------------------------------------------------
    const tts = await getPipeline();
    const files = [];
    for (const c of cues) {
      const w = path.join(tmpDir, `cue-${String(c.idx).padStart(4, '0')}.wav`);
      await synthesizeCue(tts, c.text, voice, w);
      files.push(w);
    }
    return ffmpegConcat(files, outPath);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}
