// XTTS-v2 client — Coqui XTTS server over HTTP.
// The user runs a Coqui XTTS server locally (see README.md).
// We talk to it via built-in fetch (Node 20+). No extra deps.

const XTTS_URL = process.env.XTTS_URL || 'http://localhost:8020';

/**
 * Probe the XTTS server health endpoint.
 * Returns true if reachable within 2 seconds, false otherwise.
 */
export async function checkXttsAvailable() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${XTTS_URL}/health`, { signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Synthesize speech via XTTS-v2.
 *
 * Supports two endpoint styles:
 *  - POST /tts_to_audio  (JSON body, returns audio binary)
 *  - POST /tts           (multipart form, returns audio binary)
 *
 * We try /tts_to_audio first (simpler, no file upload needed for path-based servers),
 * then fall back to multipart /tts.
 *
 * @param {object} opts
 * @param {string} opts.text             - Text to synthesize
 * @param {string} opts.speakerWavPath   - Absolute path to the speaker reference WAV
 * @param {string} opts.outPath          - Where to write the output WAV
 * @param {string} [opts.language='en']  - Language code
 */
export async function synthesizeXtts({ text, speakerWavPath, outPath, language = 'en' }) {
  const { writeFile, readFile } = await import('node:fs/promises');

  // --- attempt 1: JSON endpoint (path-based) ---
  let audioBytes = null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    const res = await fetch(`${XTTS_URL}/tts_to_audio`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, speaker_wav_path: speakerWavPath, language }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      audioBytes = Buffer.from(await res.arrayBuffer());
    }
  } catch {
    // fall through to multipart attempt
  }

  // --- attempt 2: multipart form (upload the WAV file) ---
  if (!audioBytes) {
    const wavData = await readFile(speakerWavPath);
    const form = new FormData();
    form.append('text', text);
    form.append('language', language);
    form.append('speaker_wav', new Blob([wavData], { type: 'audio/wav' }), 'speaker.wav');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    const res = await fetch(`${XTTS_URL}/tts`, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      const msg = await res.text().catch(() => res.statusText);
      throw new Error(`XTTS synthesis failed (${res.status}): ${msg}`);
    }
    audioBytes = Buffer.from(await res.arrayBuffer());
  }

  await writeFile(outPath, audioBytes);
  return outPath;
}
