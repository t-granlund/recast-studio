// Script stage: turn the plan + autodrive history into a narration SRT.
// We align each plan step to its action timestamps from the trace history.
import fs from 'node:fs';
import { chat } from './llm.js';

const SYSTEM = `You write short, friendly narration scripts for screencast videos.
Given a list of high-level steps, produce one or two sentences of narration per step.
Keep each cue under 12 seconds of speech (~25 words). Return JSON:
{ "cues": [{ "step": 1, "text": "..." }, ...] }`;

// Build a deterministic cue list from the plan when the LLM is unavailable or
// returns garbage. Truncating to ~22 words keeps each cue under Kokoro's
// comfortable read length.
export function fallbackCues(plan) {
  return plan.map((p, i) => ({
    step: p.step ?? i + 1,
    text: String(p.intent || '').split(/\s+/).slice(0, 22).join(' '),
  }));
}

export async function generateScript({ goal, plan }) {
  const user =
    `Video goal: ${goal}\n\n` +
    `Steps:\n${plan.map((p) => `${p.step}. ${p.intent}`).join('\n')}\n\n` +
    `Return the JSON now.`;
  let raw;
  try {
    raw = await chat({ system: SYSTEM, user, json: true });
  } catch (e) {
    console.error(`[script] LLM call failed (${e.message.split('\n')[0]}); using plan-derived fallback narration.`);
    return fallbackCues(plan);
  }
  try {
    const cleaned = String(raw).replace(/```json\n?|```/g, '').trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start === -1 || end === -1) throw new Error('no JSON object');
    const obj = JSON.parse(cleaned.slice(start, end + 1));
    if (!Array.isArray(obj.cues) || obj.cues.length === 0) throw new Error('cues[] missing or empty');
    return obj.cues;
  } catch (e) {
    console.error(`[script] LLM JSON unusable (${e.message}); using plan-derived fallback narration.`);
    return fallbackCues(plan);
  }
}

function fmtTime(ms) {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const msR = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(msR).padStart(3, '0')}`;
}

export function alignToHistory({ cues, history }) {
  // Group action timestamps by step; the cue spans from that step's first
  // action to just before the next step's first action (or +5s if last).
  const byStep = new Map();
  for (const h of history) {
    if (!byStep.has(h.step)) byStep.set(h.step, []);
    byStep.get(h.step).push(h.t);
  }
  const steps = [...byStep.keys()].sort((a, b) => a - b);
  const t0 = history[0]?.t ?? Date.now();

  const rows = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const cue = cues.find((c) => c.step === step);
    if (!cue) continue;
    const startMs = (byStep.get(step)[0] ?? t0) - t0;
    const endMs =
      i + 1 < steps.length
        ? (byStep.get(steps[i + 1])[0] ?? t0) - t0 - 100
        : startMs + 5000;
    rows.push({ idx: rows.length + 1, start: startMs, end: Math.max(endMs, startMs + 1000), text: cue.text });
  }

  // When the autodrive produced no successful steps (or the LLM cues don't
  // match any step indices), still emit narration so downstream TTS / render
  // don't blow up on an empty SRT. We lay out the available cues end-to-end at
  // 5 s each starting at 0.
  if (rows.length === 0 && cues.length > 0) {
    const SLOT = 5000;
    return cues.map((c, i) => ({
      idx: i + 1,
      start: i * SLOT,
      end: (i + 1) * SLOT,
      text: c.text,
    }));
  }
  return rows;
}

export function writeSrt(rows, filePath) {
  const body = rows
    .map((r) => `${r.idx}\n${fmtTime(r.start)} --> ${fmtTime(r.end)}\n${r.text}\n`)
    .join('\n');
  fs.writeFileSync(filePath, body, 'utf8');
  return filePath;
}
