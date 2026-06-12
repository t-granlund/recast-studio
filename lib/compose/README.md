# lib/compose — Multi-Clip Composer

Stitches multiple Recast Studio `train` run outputs into a single long-form
mp4 with chapter markers, transitions, a unified intro/outro, and optional
background music.

---

## Quick start

```bash
node scripts/compose.mjs \
  --manifest examples/compose-example.json \
  --output output/composite.mp4
```

---

## Manifest format

```json
{
  "title": "Delta Crown Complete Brand Story",
  "brand": "scripted-runs/delta-crown/brand.json",
  "intro": {
    "type": "title",
    "text": "Delta Crown Extensions",
    "subtitle": "The Complete Brand Story",
    "duration": 3
  },
  "outro": {
    "type": "title",
    "text": "deltacrown.com",
    "subtitle": "Now Franchising",
    "duration": 3
  },
  "clips": [
    { "path": "output/delta-crown-FINAL.mp4", "chapter": "Brand Introduction" },
    { "path": "output/training-1.mp4", "chapter": "Crown Weft Walkthrough", "transition": "crossfade" },
    { "path": "output/training-2.mp4", "chapter": "Booking Your Visit", "transition": "dip-to-black" }
  ],
  "music": "assets/bgm.mp3"
}
```

All paths in the manifest are resolved relative to the manifest file's
directory unless they are absolute.

### Fields

| Field     | Required | Description |
|-----------|----------|-------------|
| `title`   | ✓        | Used for the mp4 container title and as a label in chapter metadata. |
| `clips`   | ✓        | Ordered array of clip entries (see below). |
| `brand`   |          | Path to a `brand.json` file; supplies colors for intro/outro cards. |
| `intro`   |          | Title card inserted before the first clip. |
| `outro`   |          | Title card appended after the last clip. |
| `music`   |          | Background audio mixed in at low volume (~1.5 % of narration level). |

### Clip entry fields

| Field        | Required | Description |
|--------------|----------|-------------|
| `path`       | ✓        | Path to an mp4 file. |
| `chapter`    |          | Chapter marker title written into mp4 metadata. |
| `transition` |          | Transition applied on this clip's *leading edge* (from the previous segment). One of `crossfade`, `dip-to-black`, `slide`. Default: hard cut. |

---

## Pipeline

```
manifest
   │
   ├─ validate (structural + schema)
   │
   ├─ normalise each clip → 1920×h, yuv420p, 30fps, aac 48 kHz
   │
   ├─ build intro card  (ffmpeg drawtext, same style as overlay.js)
   │
   ├─ apply xfade transitions (pairwise ffmpeg calls)
   │
   ├─ concat remaining segments (ffmpeg concat demuxer)
   │
   ├─ mix background music   (amix weights 10:0.15)
   │
   └─ write chapter metadata (FFMETADATA1 + -map_metadata 1 -codec copy)
```

---

## Transitions

| Name          | Duration | xfade filter    |
|---------------|----------|-----------------|
| `crossfade`   | 1.0 s    | `fade`          |
| `dip-to-black`| 0.8 s    | `fadeblack`     |
| `slide`       | 0.6 s    | `slideleft`     |

Transitions are applied on the **leading edge** of a clip, so setting
`"transition": "crossfade"` on `clips[1]` creates a crossfade between
`clips[0]` and `clips[1]`.

---

## Chapter metadata

Chapters are written as an FFMETADATA1 file and muxed into the mp4 with
`-map_metadata 1 -codec copy` (no re-encode).  Verify with:

```bash
ffprobe -show_chapters output/composite.mp4
```

---

## Module API

```js
import { compose, validateManifest } from './lib/compose/compose.js';

// Validate only
validateManifest(manifest);   // throws on error

// Full compose
await compose({
  manifest,
  outputVideo: 'output/composite.mp4',
  cwd: process.cwd(),          // base dir for relative paths
  log: console.log,
});
```

---

## Files

| File                    | Purpose |
|-------------------------|---------|
| `compose.js`            | Main pipeline: reads manifest, builds composite video. |
| `transitions.js`        | xfade filter helpers: crossfade, dip-to-black, slide. |
| `chapters.js`           | mp4 chapter metadata via FFMETADATA1 + ffmpeg. |
| `manifest-schema.json`  | JSON Schema (draft-07) for compose manifests. |
| `README.md`             | This file. |

The standalone runner lives at `scripts/compose.mjs`.
An example manifest is at `examples/compose-example.json`.
