// Plan stage: ask the LLM for an ordered step list given goal + url.
import { chat } from './llm.js';

const SYSTEM = `You are an automation planner. Given a user goal and a starting URL,
produce a concise ordered list of high-level UI steps needed to accomplish the goal in
a typical web app. Steps should be human-readable intents, NOT low-level Playwright calls.
Aim for 4-8 steps. Return JSON with shape: { "steps": [{"step": 1, "intent": "..."}, ...] }.`;

export async function plan({ goal, url }) {
  const user = `Goal: ${goal}\nStarting URL: ${url}\n\nReturn the JSON plan now.`;
  const raw = await chat({ system: SYSTEM, user, json: true });
  return parsePlan(raw);
}

export function parsePlan(raw) {
  // Strip code fences, extract JSON object, tolerate Claude/codex wrappers.
  const cleaned = String(raw).replace(/```json\n?|```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('No JSON object in LLM response');
  const obj = JSON.parse(cleaned.slice(start, end + 1));
  if (!Array.isArray(obj.steps)) throw new Error('Plan missing steps[]');
  return obj.steps.map((s, i) => ({ step: s.step ?? i + 1, intent: String(s.intent) }));
}

// Fallback used by --dry-run when no LLM is configured. Deliberately generic.
export function simulatedPlan(goal) {
  return [
    { step: 1, intent: `Navigate to the app and locate the area relevant to: ${goal}` },
    { step: 2, intent: 'Click the primary call-to-action button for the workflow' },
    { step: 3, intent: 'Fill in the required form fields and submit' },
  ];
}
