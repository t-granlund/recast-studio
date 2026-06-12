// ElevenLabs TTS client — cloud-based, high-quality voice synthesis.
// Requires ELEVENLABS_API_KEY environment variable.
// Usage via tts.js: voice: 'elevenlabs:<voice_id>'
// Voice IDs: https://api.elevenlabs.io/v1/voices (or ElevenLabs dashboard)

const ELEVENLABS_API = 'https://api.elevenlabs.io/v1';

/**
 * Check if the ElevenLabs API key is configured and the service is reachable.
 * Returns true if available, false otherwise.
 */
export async function checkElevenLabsAvailable() {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) return false;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`${ELEVENLABS_API}/user`, {
      headers: { 'xi-api-key': apiKey },
      signal: controller.signal,
    });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * List available ElevenLabs voices for the authenticated account.
 * Returns an array of { voice_id, name } objects.
 */
export async function listElevenLabsVoices() {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error('ELEVENLABS_API_KEY not set');

  const res = await fetch(`${ELEVENLABS_API}/voices`, {
    headers: { 'xi-api-key': apiKey },
  });
  if (!res.ok) {
    const msg = await res.text().catch(() => res.statusText);
    throw new Error(`ElevenLabs /voices failed (${res.status}): ${msg}`);
  }
  const data = await res.json();
  return (data.voices || []).map((v) => ({ voice_id: v.voice_id, name: v.name }));
}

/**
 * Synthesize text using ElevenLabs.
 *
 * The response body is always MP3 — pass an outPath ending in `.mp3` to make
 * the format explicit. The lib/tts.js pipeline re-encodes per-cue files to a
 * single PCM WAV via ffmpeg, so the extension here is informational.
 *
 * @param {object} opts
 * @param {string} opts.text      - Text to synthesize
 * @param {string} opts.voiceId   - ElevenLabs voice ID
 * @param {string} opts.outPath   - Output file path (MP3 bytes written verbatim)
 * @param {string} [opts.modelId] - ElevenLabs model ID (default: eleven_monolingual_v1)
 */
export async function synthesizeElevenLabs({ text, voiceId, outPath, modelId = 'eleven_monolingual_v1' }) {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error('ELEVENLABS_API_KEY not set');

  const res = await fetch(`${ELEVENLABS_API}/text-to-speech/${voiceId}`, {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'audio/mpeg',
    },
    body: JSON.stringify({
      text,
      model_id: modelId,
      voice_settings: { stability: 0.5, similarity_boost: 0.75 },
    }),
  });

  if (!res.ok) {
    const msg = await res.text().catch(() => res.statusText);
    throw new Error(`ElevenLabs TTS failed (${res.status}): ${msg}`);
  }

  const { writeFile } = await import('node:fs/promises');
  const audioBytes = Buffer.from(await res.arrayBuffer());
  await writeFile(outPath, audioBytes);
  return outPath;
}
