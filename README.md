# Recast Studio

Local-first pipeline that turns a **goal + URL** into a polished training, onboarding, or promo MP4 — narrated, captioned, B-rolled, brand-aligned. No pay-per-token APIs in the critical path.

Built for [`playwright-recast`](https://github.com/ThePatriczek/playwright-recast). Routes LLM work through your existing subscriptions (Claude Code, Synthetic, ChatGPT) and runs TTS fully local.

## What it does

```
goal + URL  →  plan  →  autodrive Playwright  →  trace
                                                    ↓
brand pack ← auto-extract from URL              SRT script
                                                    ↓
                                                local TTS
                                                    ↓
                              playwright-recast render
                                                    ↓
                              brand overlay + B-roll + animated captions
                                                    ↓
                                              polished MP4
```

## Capabilities

| Feature | Subcommand / script | What it does |
|---|---|---|
| **Core pipeline** | `recast train` | Goal + URL → narrated MP4. The headline. |
| **Manual render** | `recast render` | trace.zip + audio → MP4. Bypasses LLM. |
| **Brand extraction** | `recast brand` | Auto-extracts logo + colors + font for any domain. |
| **Web studio** | `recast studio` | Drag-and-drop UI at `http://localhost:7777`. |
| **Voice cloning** | `recast voice clone` | XTTS-v2 / Piper / ElevenLabs / Kokoro routing. |
| **B-roll generator** | `node scripts/broll.mjs` | LLM picks moments → SVG slides → spliced in. |
| **Animated captions** | `node scripts/captions.mjs` | TikTok-style word-by-word highlighting via ASS. |
| **Multi-clip composer** | `node scripts/compose.mjs` | Stitch multiple videos with chapters + transitions. |
| **Library** | `node scripts/library.mjs` | Local catalog of every video you've made, with search + browser UI. |
| **MCP server** | `node mcp/standalone.js` | Recast callable from Claude Code, Cursor, Code Puppy. |
| **GitHub Actions** | `.github/workflows/` | PR → demo video posted as comment. |

## Quickstart

### Prerequisites
- Node 20+
- ffmpeg (with libass for animated captions)
- `npx playwright install chromium`
- `librsvg` (for B-roll slides): `apt install librsvg2-bin` or `brew install librsvg`

### Install
```bash
git clone https://github.com/t-granlund/recast-studio
cd recast-studio
npm install
npx playwright install chromium
```

### Generate a video
```bash
node bin/recast.js train \
  --goal "Show how this product works" \
  --url "https://yourapp.com" \
  --output ./demo.mp4
```

That's it. First run downloads the ~80MB Kokoro TTS model. Every run after is free.

> **No LLM configured?** Add `--simulate-plan` to run end-to-end with a
> built-in generic plan, or `--dry-run --simulate-plan` to just print the
> plan and exit. Useful for first-boot smoke tests and CI.

## LLM routing (free via existing subs)

Auto-detected in order:

| Provider | Env var / detection | Cost |
|---|---|---|
| **Synthetic** | `SYNTHETIC_API_KEY` | Your $60/mo Founders sub |
| **Claude Code** | `which claude` | Your Claude Pro/Max sub |
| **Codex** | `which codex` | Your ChatGPT Pro sub |
| **OpenAI** | `OPENAI_API_KEY` | Pay per token |

Override with `--llm synthetic|claude|codex|openai`.

## Voice options

| Tier | What | Setup | Quality |
|---|---|---|---|
| **Kokoro** (default) | Built-in multilingual voices (run `recast voice list` for the live list) | None | Good |
| **Piper** | Curated pretrained voices via `pip install piper-tts` + downloaded `.onnx` model | None beyond Piper install | Better |
| **XTTS-v2** | True voice cloning from a 6–60 second sample | Docker: `coqui-ai/tts-server` | Best (local) |
| **ElevenLabs** | API, use `--voice elevenlabs:<voice_id>` | `ELEVENLABS_API_KEY` | Best, pay-per-use |

Clone your voice:
```bash
node bin/recast.js voice clone --sample me.wav --name tyler
# then use --voice clone:tyler in any train command
```

## Examples

### A cinematic brand intro
```bash
# Auto-pilot mode (LLM writes plan + script)
node bin/recast.js train \
  --goal "Cinematic brand introduction for our newly franchised premium hair extension salon" \
  --url "https://deltacrown.com" \
  --output ./delta-crown-brand.mp4

# OR scripted mode (you provide the SRT + actions)
node scripts/run-scripted.mjs --dir scripted-runs/delta-crown --output ./delta-crown-brand.mp4
```

See `scripted-runs/delta-crown/` for a complete worked example — plan.json, actions.json, script.srt, brand.json.

### Composition pipeline (b-roll + captions)
```bash
# 1. Build base
node bin/recast.js train --goal "..." --url "..." --output base.mp4

# 2. Add B-roll
node scripts/broll.mjs --video base.mp4 --srt base.srt --output with-broll.mp4 --max-cuts 4

# 3. Add animated captions
node scripts/captions.mjs --video with-broll.mp4 --srt base.srt --output final.mp4 --style highlight

# 4. Add to library
node scripts/library.mjs import final.mp4 --title "..." --tags promo,brand
```

### Multi-clip stitching
```bash
# Create manifest (see examples/compose-example.json)
node scripts/compose.mjs --manifest my-series.json --output series.mp4
```

### MCP — use it from Claude Code
```bash
claude mcp add recast-studio -- node /full/path/to/recast-studio/mcp/standalone.js
```

Then in Claude Code: *"Use recast to make a 60-second training video for the deploy flow at https://staging.myapp.com"*.

## Architecture

```
bin/recast.js            CLI entry
lib/
├── plan.js              Goal → step list (LLM)
├── autodrive.js         Playwright act-loop (LLM-guided)
├── brand.js             Auto-extract brand pack
├── script.js            Steps + trace → SRT
├── tts.js               SRT → narration.wav (routes to voice/*)
├── voice/
│   ├── clone.js         Voice cloning orchestrator
│   ├── xtts-client.js   Coqui XTTS-v2
│   ├── piper-client.js  Piper TTS
│   └── elevenlabs-client.js
├── render.js            playwright-recast wrapper
├── overlay.js           ffmpeg logo + title-card pass
├── broll/
│   ├── analyzer.js      LLM picks B-roll moments
│   ├── slide-renderer.js SVG → PNG → video clip
│   ├── chart-renderer.js Data viz B-roll
│   └── timeline.js      Splice clips into video
├── captions/
│   ├── words.js         SRT → per-word timing
│   ├── ass-renderer.js  ASS karaoke effects
│   └── burn-in.js       ffmpeg subtitles filter
├── compose/
│   ├── compose.js       Multi-clip pipeline
│   ├── transitions.js   xfade helpers
│   └── chapters.js      MP4 chapter metadata
└── library/
    ├── index.js         LibraryDB class
    ├── search.js        Full-text search
    └── server.js        Library browser UI server
mcp/
├── standalone.js        MCP stdio entry
├── server.js            MCP server wiring
└── tools.js             5 MCP tools
studio/
├── server.js            Main studio UI server
├── index.html           Drag-and-drop studio
└── library.html         Library browser
.github/
├── workflows/           PR-on-push + tag-on-release
└── actions/recast-train/  Reusable composite action
scripts/                 Standalone runners
scripted-runs/           Worked examples
```

## Known limitations

- **`playwright-recast` has no `voiceoverFromFile` API.** Audio is attached via `.backgroundMusic({path})`. If you want true narration semantics (ducking), use the ffmpeg fallback in `render.js`.
- **Autodrive works best on simple SaaS-style apps.** Complex SPAs with dynamic content may need scripted mode (see `scripted-runs/delta-crown/`).
- **Brand extraction is heuristic.** Override `brand.json` for production use.
- **First TTS run downloads ~80MB.** Cached afterward in `~/.recast-studio/models/`.
- **The MCP server collects subprocess output and returns it at the end** rather than streaming progress notifications. Fine for most clients.

## Roadmap

- True voiceover support when playwright-recast adds the API
- Auto-zoom on click targets during autodrive
- Multi-page intro/outro variants
- Streaming MCP progress notifications
- Cloud-deployed mode (currently fully local)

## License

MIT. Have fun.
