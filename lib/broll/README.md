# B-roll Generator

Automatically inserts visually-designed slide overlays into a Recast Studio video
whenever the narration describes a concept that benefits from visual reinforcement
(statistics, lists, awards, quotes, charts).

## Architecture

```
lib/broll/
├── analyzer.js        LLM picks which SRT cues need B-roll
├── slide-renderer.js  SVG → PNG → 5-sec video for a "slide" B-roll
├── chart-renderer.js  Data-viz B-roll using pure handcrafted SVG
├── timeline.js        Merge B-roll clips back into the main video
├── index.js           Orchestrator — exports runBrollPipeline()
└── README.md          This file
```

## Usage

After `recast train` produces `output/raw.mp4` and `output/raw.srt`, run:

```bash
node scripts/broll.mjs \
  --video output/raw.mp4 \
  --srt output/raw.srt \
  --output output/with-broll.mp4 \
  [--style cinematic|clean|technical] \
  [--max-cuts 5] \
  [--brand scripted-runs/<name>/brand.json]
```

> **Note:** `recast broll` will be wired up as a subcommand in `bin/recast.js`
> once the modification queue resolves. For now, use `node scripts/broll.mjs`.

## Pipeline

1. **Analyzer** (`analyzer.js`) — Parses the SRT and calls the LLM to identify cues
   that warrant a B-roll slide. Returns at most `--max-cuts` cut specifications:

   ```json
   [
     {
       "cueIndex": 7,
       "startMs": 43900,
       "endMs": 51400,
       "type": "stat",
       "title": "Hair to Stay Program",
       "stat": "16",
       "label": "WOMEN SUPPORTED THROUGH CHEMOTHERAPY"
     }
   ]
   ```

   Supported types: `stat`, `list`, `quote`, `callout`, `chart`

2. **Slide Renderer** (`slide-renderer.js`) — Given a spec, generates an SVG (1920×1080),
   converts to PNG via **sharp** (which uses librsvg internally), then encodes to a
   looping `.mp4` clip via ffmpeg with fade-in/fade-out.

3. **Chart Renderer** (`chart-renderer.js`) — For `type: 'chart'`, builds a handcrafted
   SVG bar chart from `{labels, values, title}`. No Canvas dependency.

4. **Timeline** (`timeline.js`) — Splices each B-roll clip into the main video at the
   correct timestamp using ffmpeg `filter_complex` + `concat`. Audio is always
   preserved from the original video.

## Slide Designs

All slides are 1920×1080 and respect the brand colors from `brand.json`:

| Type      | Design |
|-----------|--------|
| `stat`    | Giant number (200pt accent), label below, gradient bg, accent glow |
| `list`    | Title top-left (64pt accent), bullet points with champagne dots |
| `quote`   | Decorative quote marks, italic quote text centered, attribution bottom-right |
| `callout` | Single large text centered (96-120pt), corner accents, accent underline |
| `chart`   | Bar chart with accent-colored bars, grid lines, value labels |

## Brand Integration

Brand colors are loaded (in priority order) from:
1. `--brand <path>` CLI argument
2. `scripted-runs/delta-crown/brand.json` (relative to project root)
3. `brand.json` (relative to project root)
4. Built-in defaults: charcoal `#1A1A1A`, champagne `#C9A961`, white `#FFFFFF`

## LLM Requirements

The analyzer uses `lib/llm.js`. Set one of:
- `SYNTHETIC_API_KEY` — recommended
- Install `claude` (Claude Code CLI)
- Install `codex` CLI
- `OPENAI_API_KEY`

## System Requirements

- **Node.js** ≥ 20
- **ffmpeg** — for PNG→video and timeline assembly
- **sharp** — `npm install sharp` (uses librsvg for SVG rendering; no Chromium needed)
- **Fonts** — Slides use `DejaVu Serif` (available on Debian/Ubuntu) with serif fallback
