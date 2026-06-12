# Voice Cloning — Recast Studio

Recast Studio supports three local TTS tiers plus two optional cloud providers.
All tiers fall back gracefully; existing `af_heart`/`am_michael`/etc. kokoro voices are unaffected.

---

## Tier 1 — XTTS-v2 (real voice clone) ⭐ Recommended

The highest quality option. Uses [Coqui XTTS-v2](https://github.com/coqui-ai/TTS) to clone your voice
from a 6–30 second audio sample. Requires running a local server.

**Quick start:**

```bash
# Option A: Docker (easiest)
docker run --rm -p 8020:8020 ghcr.io/coqui-ai/tts-server:latest \
  --model_name tts_models/multilingual/multi-dataset/xtts_v2

# Option B: pip
pip install TTS
tts-server --model_name tts_models/multilingual/multi-dataset/xtts_v2 --port 8020
```

Set a custom URL if needed:

```bash
export XTTS_URL=http://localhost:8020
```

**Clone your voice:**

```bash
# Record 10-30 seconds of clear speech, then:
node bin/recast.js voice clone --sample me.wav --name tyler

# Use your cloned voice for all narrations:
node bin/recast.js train --voice "clone:tyler" ...
```

The clone process:
1. Validates your sample (wav/mp3, 6–60s, ≥16kHz)
2. Normalizes it to mono 22050 Hz WAV via ffmpeg
3. Runs a test synthesis — listen to `voices/tyler/test.wav`
4. Saves metadata to `voices/tyler/meta.json`

---

## Tier 2 — Piper TTS (curated voices, no actual cloning)

[Piper](https://github.com/rhasspy/piper) is a fast local TTS with 100+ pretrained voices
across many languages and accents. **There is no real voice cloning here** — you select
a pre-trained voice and register it under a friendly name.

**Install:**

```bash
pip install piper-tts

# Download a voice model (example):
python -m piper.download --model en_US-amy-medium --data-dir ~/.local/share/piper
```

**Register a Piper voice:**

```bash
node bin/recast.js voice clone --piper-model en_US-amy-medium --name amy

# Or with a full path to the .onnx model file:
node bin/recast.js voice clone --piper-model /path/to/en_US-amy-medium.onnx --name amy

# Use it:
node bin/recast.js train --voice "clone:amy" ...
```

**List available Piper voices:**

```bash
piper --list-voices
```

---

## Tier 3 — Kokoro (built-in default)

Already works out of the box. Downloads ~80 MB on first use.

**Available voices:** `af_heart`, `am_michael`, `bf_emma`, `bm_george`, `am_adam`, `af_bella`

```bash
node bin/recast.js train --voice af_heart ...
```

No setup needed.

---

## Tier 4 — ElevenLabs (cloud, requires API key)

High-quality cloud synthesis. Requires an [ElevenLabs account](https://elevenlabs.io).

```bash
export ELEVENLABS_API_KEY=your_key_here

# Use with voice ID from ElevenLabs dashboard:
node bin/recast.js train --voice "elevenlabs:21m00Tcm4TlvDq8ikWAM" ...
```

Routing is handled automatically in `lib/tts.js` when the voice starts with `elevenlabs:`.

---

## Tier 5 — OpenAI TTS (cloud, requires API key)

Uses OpenAI's `tts-1` model. Set `OPENAI_API_KEY` and prefix voice names with `openai:`.

```bash
export OPENAI_API_KEY=your_key_here

# Available voices: alloy, echo, fable, onyx, nova, shimmer
node bin/recast.js train --voice "openai:nova" ...
```

---

## Voice management commands

```bash
# Clone/register a voice
node bin/recast.js voice clone --sample audio.wav --name myvoice
node bin/recast.js voice clone --piper-model en_US-amy-medium --name amy

# List registered voices
node bin/recast.js voice list

# Test a voice
node bin/recast.js voice test --voice myvoice --text "Hello, world!"

# Help
node bin/recast.js voice --help
```

---

## voices/ directory

The `voices/` directory at the project root stores cloned voice data at runtime:

```
voices/
  tyler/
    sample.wav    # normalized reference audio
    meta.json     # provider, language, timestamps
    test.wav      # test synthesis output
  amy/
    meta.json
    test.wav
```

This directory is **not committed to git** (only `.gitkeep` is tracked).
Back it up manually if you want to preserve your cloned voices across machines.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| XTTS server unreachable | Check Docker/server is running on port 8020 (or set `XTTS_URL`) |
| Sample too short | Record at least 6 seconds of clear speech |
| ffmpeg not found | Install ffmpeg: `brew install ffmpeg` or `apt install ffmpeg` |
| Piper not found | Install: `pip install piper-tts` |
| No voices listed | Download a piper model first (see Tier 2 instructions) |
