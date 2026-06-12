// analyzer.js — Reads an SRT file and asks the LLM which cues need B-roll.
// Returns a list of B-roll specs: [{cueIndex, startMs, endMs, type, title, ...}]

import fs from 'node:fs';
import { chat } from '../llm.js';

/**
 * Parse SRT file into an array of cue objects.
 * @param {string} srtPath
 * @returns {{ index: number, startMs: number, endMs: number, text: string }[]}
 */
export function parseSRT(srtPath) {
  const raw = fs.readFileSync(srtPath, 'utf8');
  const blocks = raw.trim().split(/\n\s*\n/);
  return blocks.map((block) => {
    const lines = block.trim().split('\n');
    const index = parseInt(lines[0], 10);
    const times = lines[1];
    const text = lines.slice(2).join(' ').replace(/\r/g, '');
    const [startStr, endStr] = times.split(' --> ');
    return { index, startMs: srtTimeToMs(startStr), endMs: srtTimeToMs(endStr), text };
  }).filter((c) => !isNaN(c.index));
}

function srtTimeToMs(t) {
  // "00:00:06,900"
  const [hms, ms] = t.trim().split(',');
  const [h, m, s] = hms.split(':').map(Number);
  return h * 3600000 + m * 60000 + s * 1000 + Number(ms);
}

/**
 * Parse a potentially-wrapped LLM response, extracting JSON.
 * Handles Claude CLI JSON wrapper and raw JSON both.
 */
function extractJSON(raw) {
  // Claude CLI returns { type: 'result', result: '<...>' } or similar
  let text = raw.trim();
  try {
    const outer = JSON.parse(text);
    // Claude CLI wraps with { result: '...' }
    if (outer && typeof outer.result === 'string') text = outer.result.trim();
    // If outer is already an array or has a cuts key, use it
    else if (Array.isArray(outer)) return outer;
    else if (outer && outer.cuts) return outer.cuts;
    else if (outer && typeof outer === 'object') return outer;
  } catch {
    // Not JSON at outer level — look for embedded JSON array/object
  }
  // Strip markdown fences
  text = text.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/, '').trim();
  // Find JSON array or object in the text
  const arrMatch = text.match(/\[[\s\S]*\]/);
  if (arrMatch) return JSON.parse(arrMatch[0]);
  const objMatch = text.match(/\{[\s\S]*\}/);
  if (objMatch) {
    const parsed = JSON.parse(objMatch[0]);
    if (parsed.cuts) return parsed.cuts;
    return parsed;
  }
  throw new Error(`Could not extract JSON from LLM response: ${text.slice(0, 200)}`);
}

/**
 * Analyze SRT cues with the LLM to determine which need B-roll.
 *
 * @param {string} srtPath - Path to the .srt file
 * @param {{ maxCuts?: number, style?: string }} opts
 * @returns {Promise<Array>} - Array of B-roll spec objects
 */
export async function analyzeSRT(srtPath, { maxCuts = 5, style = 'cinematic' } = {}) {
  const cues = parseSRT(srtPath);

  const cueList = cues.map((c) => `[${c.index}] ${msFmt(c.startMs)}–${msFmt(c.endMs)}: "${c.text}"`).join('\n');

  const system = `You are a video editor AI. Given SRT cues from a narrated video, identify which cues benefit from a B-roll slide overlay.

B-roll is appropriate when narration describes:
- A statistic or number (e.g. "16 women saved" → stat slide)
- A named list of services or items (→ list slide)
- An award, honor, or recognition (→ callout slide)
- A mission statement, tagline, or brand promise (→ quote or callout slide)
- A set of data that could be charted (→ chart slide)

B-roll is NOT appropriate for:
- Navigation instructions ("click here", "scroll down")
- Transition phrases ("and now", "as you can see")
- Generic setup sentences

Return a JSON array (no prose, no markdown fences) of at most ${maxCuts} cuts. Each element:
{
  "cueIndex": <number>,
  "startMs": <number>,
  "endMs": <number>,
  "type": "stat" | "list" | "quote" | "callout" | "chart",
  "title": "<short title for slide>",
  "bullets": ["<item>", ...],   // for list type
  "stat": "<big number or text>",  // for stat type
  "label": "<stat label text>",    // for stat type
  "quote": "<quote text>",         // for quote type
  "attribution": "<who said it>",  // for quote type
  "labels": ["<x label>", ...],    // for chart type
  "values": [<number>, ...],       // for chart type
  "source": "<optional source attribution>"
}

Choose the ${maxCuts} most visually impactful moments. Prefer variety of types.`;

  const user = `SRT cues:\n${cueList}\n\nStyle preference: ${style}`;

  let raw;
  try {
    raw = await chat({ system, user, json: false });
  } catch (err) {
    throw new Error(`LLM call failed: ${err.message}`);
  }

  let cuts;
  try {
    cuts = extractJSON(raw);
  } catch (err) {
    throw new Error(`Failed to parse LLM response: ${err.message}\nRaw: ${String(raw).slice(0, 500)}`);
  }

  if (!Array.isArray(cuts)) {
    throw new Error(`Expected array from LLM, got: ${JSON.stringify(cuts).slice(0, 200)}`);
  }

  // Validate and fill in startMs/endMs from parsed cues if LLM omitted them
  return cuts.map((cut) => {
    const cue = cues.find((c) => c.index === cut.cueIndex);
    return {
      cueIndex: cut.cueIndex,
      startMs: cut.startMs ?? cue?.startMs ?? 0,
      endMs: cut.endMs ?? cue?.endMs ?? 0,
      type: cut.type ?? 'callout',
      title: cut.title ?? '',
      bullets: cut.bullets,
      stat: cut.stat,
      label: cut.label,
      quote: cut.quote,
      attribution: cut.attribution,
      labels: cut.labels,
      values: cut.values,
      source: cut.source,
    };
  });
}

function msFmt(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
