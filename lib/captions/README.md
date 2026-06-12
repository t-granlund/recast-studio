# Animated Captions — `lib/captions/`

TikTok-style animated word-by-word captions for Recast Studio. Each word pops in highlighted on its own beat, dramatically more engaging than flat SRT subtitles.

## Quick Start

```bash
node scripts/captions.mjs \
  --video output/raw.mp4 \
  --srt output/raw.srt \
  --output output/with-captions.mp4
```

With all options:

```bash
node scripts/captions.mjs \
  --video output/raw.mp4 \
  --srt output/raw.srt \
  --output output/with-captions.mp4 \
  --style highlight \
  --position bottom \
  --brand scripted-runs/delta-crown/brand.json
```

## Pipeline

```
SRT file
  └─► words.js          → per-word timing array [{text, startMs, endMs}]
        └─► ass-renderer.js  → .ass subtitle file with karaoke effects
              └─► burn-in.js     → ffmpeg subtitles filter → final .mp4
```

### 1. `words.js` — SRT → per-word timing

Parses the SRT and distributes each cue's words across the cue duration using character-length weighting:

```
wordDuration = cueDuration × (wordChars / totalCharsInCue)
```

This means longer words hold the screen longer than short ones — matching natural speech rhythm better than even distribution.

**Exports:**
- `srtToWords(srtPath)` → `[{text, startMs, endMs}]`
- `srtToCueWords(srtPath)` → cue-grouped version
- `parseSRT(srtContent)` → raw cue array

### 2. `ass-renderer.js` — ASS file generation

Outputs an [Advanced SubStation Alpha](https://fileformats.fandom.com/wiki/SubStation_Alpha) `.ass` file. ASS supports per-word timing, color transitions, scaling, and positional overrides via `\t()` inline animation tags.

**Styles:**

| Style | Effect |
|-------|--------|
| `highlight` *(default)* | Single word shown; scales 115% and switches to accent color, then settles back |
| `popup` | Single word per beat with fade-in (`\fad(80,0)`) |
| `underline` | Full sentence visible; active word gets accent color + underline |
| `wave` | Each word bounces vertically (fscy 115%) as it activates |

**Positions:** `bottom` (default), `center`, `top`

**Brand colors** (`brand.json`):
- `accentColor` → active/highlighted word
- `fgColor` → inactive word text
- `bgColor` → outline/shadow

ASS colors use `&HAABBGGRR` format (BGR, not RGB). The `hexToAss(hex)` helper converts standard CSS hex.

**Export:**
- `renderAss(opts)` → writes `.ass` file, returns path

### 3. `burn-in.js` — ffmpeg render

Uses ffmpeg's `subtitles` filter (backed by libass) to composite the `.ass` file onto the video:

```
ffmpeg -i input.mp4 -vf "subtitles=captions.ass:fontsdir=/usr/share/fonts" \
       -c:v libx264 -preset fast -crf 18 -c:a copy output.mp4
```

Audio is passed through with `-c:a copy` — no re-encoding.

**Fallback (no libass):**  
If `ffmpeg -filters` doesn't show `subtitles`, burn-in.js automatically falls back to ffmpeg's `drawtext` filter chain with `enable='between(t,start,end)'` per word. This works on any ffmpeg build but:
- No color transitions or scaling animations
- Very long filter chains can hit argument limits (consider chunking for >200 words)

**Export:**
- `burnIn(opts)` → `{ success, command, error? }`
- `hasLibass()` → boolean capability check

## Font

Default: **DejaVu Sans Bold** (`/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf`)  
Size: 72pt at 1920×1080. Override via `fontName` and `fontSize` options in `renderAss()`.

To check available bold fonts on your system:
```bash
fc-list | grep -iE "bold|black" | head -20
```

## ASS Color Format

ASS uses `&HAABBGGRR` — note the **reversed RGB** and leading alpha byte:

```js
import { hexToAss } from './lib/captions/ass-renderer.js';

hexToAss('#C9A961')        // → "&H0061A9C9"  (gold, opaque)
hexToAss('#000000', 'A0')  // → "&HA0000000"  (black, semi-transparent)
```

## Requirements

- **ffmpeg ≥ 4.0** compiled with `--enable-libass` (verify: `ffmpeg -filters | grep subtitles`)
- **Node.js ≥ 18** (ESM modules, `import`/`export`)
- **libfontconfig** and **libfreetype** (almost always present alongside libass)

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `Error: subtitles filter not found` | ffmpeg missing libass; upgrade or use drawtext fallback |
| Captions don't appear | Check `.ass` file has correct `[Events]` section; verify timestamp range overlaps video duration |
| Font not rendering | Set `fontName` to an exact fc-list name, or specify `fontsdir` pointing to font directory |
| Text overlap | Increase `fontSize` reduction, or reduce to single-word-per-event (highlight/popup modes already do this) |
| Colors wrong | Remember ASS is BGR: `#FF0000` (red) → `&H000000FF` |
