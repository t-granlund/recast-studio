// Piper TTS client — lightweight local TTS with 100+ pretrained voices.
// Install: pip install piper-tts
// Docs: https://github.com/rhasspy/piper
// No voice cloning; we register an existing Piper voice ID as a named voice.

import { execFile, exec } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const execP = promisify(exec);

/**
 * Check if piper is on PATH.
 * Returns the path string if found, null otherwise.
 */
export async function checkPiperAvailable() {
  try {
    const { stdout } = await execFileP('which', ['piper']);
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

/**
 * List available piper voices.
 * Runs `piper --list-voices`; parses one voice per line.
 * If piper is unavailable or has no voices downloaded, returns an empty array
 * with a `hint` property so callers can surface a helpful message.
 *
 * @returns {Promise<string[]>}  Array of voice model IDs
 */
export async function listPiperVoices() {
  const piperPath = await checkPiperAvailable();
  if (!piperPath) {
    const err = new Error('piper not found. Install with: pip install piper-tts');
    err.hint = 'Install piper: pip install piper-tts, then download a voice model.';
    err.voices = [];
    return [];
  }

  try {
    const { stdout } = await execP('piper --list-voices 2>/dev/null');
    const voices = stdout
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (voices.length === 0) {
      console.warn('[piper] No voice models found. Download one first:');
      console.warn('  python -m piper.download --model en_US-amy-medium --data-dir ~/.local/share/piper');
    }
    return voices;
  } catch {
    return [];
  }
}

/**
 * Synthesize text using Piper TTS.
 *
 * @param {object} opts
 * @param {string} opts.text        - Text to synthesize
 * @param {string} opts.voiceModel  - Path to piper .onnx model file OR a voice ID string
 * @param {string} opts.outPath     - Output WAV file path
 */
export async function synthesizePiper({ text, voiceModel, outPath }) {
  const piperPath = await checkPiperAvailable();
  if (!piperPath) throw new Error('piper not installed. Run: pip install piper-tts');

  // piper reads text from stdin and writes WAV to --output_file
  // echo "text" | piper --model <model> --output_file <out>
  const { spawn } = await import('node:child_process');

  await new Promise((resolve, reject) => {
    const proc = spawn(piperPath, ['--model', voiceModel, '--output_file', outPath], {
      stdio: ['pipe', 'inherit', 'inherit'],
    });
    proc.stdin.write(text);
    proc.stdin.end();
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`piper exited with code ${code}`));
    });
    proc.on('error', reject);
  });

  return outPath;
}
