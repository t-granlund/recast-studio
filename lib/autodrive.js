// Autonomous browser driver. Playwright-MCP-style "act loop":
// for each planned step, snapshot the page's accessibility tree, ask the LLM
// for a single next action, execute it, repeat. Hard caps everywhere so a
// confused LLM can't loop forever or run up huge bills.
//
// Designed for simple SaaS-style UIs. Doesn't try to handle iframes, shadow DOM,
// canvases, or dynamic content that requires complex waits.
import { chat } from './llm.js';

const MAX_ACTIONS = 25;           // total actions across the whole run
const MAX_RETRIES_PER_STEP = 2;   // LLM gets one error + one retry hint
const NET_IDLE_TIMEOUT = 5000;    // ms

const SYSTEM = `You are a browser automation agent. Given an accessibility tree snapshot
of the current page and an intent describing what to do next, output a single JSON action.

Schema: {"action": "click" | "fill" | "press" | "goto" | "wait", "selector"?: string,
"text"?: string, "url"?: string, "ms"?: number, "reason"?: string}

Use Playwright role/name selectors when possible, e.g. "role=button[name='Submit']" or
"text=New Expense". For 'fill', selector + text. For 'press', selector + text (key name).
For 'goto', url. For 'wait', ms (max 3000).

Return ONLY the JSON object.`;

function truncateTree(tree, maxChars = 12000) {
  // The a11y snapshot is a nested object; a JSON string is the cheapest
  // representation for the LLM. We hard-truncate to ~3k tokens worth.
  const s = JSON.stringify(tree);
  if (s.length <= maxChars) return s;
  return s.slice(0, maxChars) + '...[truncated]';
}

const ALLOWED_ACTIONS = new Set(['click', 'fill', 'press', 'goto', 'wait', 'scroll', 'hover']);
const ALLOWED_KEYS = new Set(['action', 'selector', 'to', 'text', 'url', 'ms', 'y', 'reason']);
const MAX_WAIT_MS = 10000;

function parseAction(raw) {
  const cleaned = String(raw).replace(/```json\n?|```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1) throw new Error('No JSON action in response');
  const obj = JSON.parse(cleaned.slice(start, end + 1));
  return validateAction(obj);
}

export function validateAction(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('Action must be an object');
  if (!ALLOWED_ACTIONS.has(obj.action)) {
    throw new Error(`Unsupported action "${obj.action}". Allowed: ${[...ALLOWED_ACTIONS].join(', ')}`);
  }
  for (const k of Object.keys(obj)) {
    if (!ALLOWED_KEYS.has(k)) throw new Error(`Unknown action key "${k}"`);
  }
  if (obj.action === 'goto') {
    if (typeof obj.url !== 'string') throw new Error('goto requires a string url');
    let parsed;
    try { parsed = new URL(obj.url); } catch { throw new Error(`Invalid url: ${obj.url}`); }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Disallowed url scheme: ${parsed.protocol}`);
    }
  }
  if (typeof obj.ms === 'number' && obj.ms > MAX_WAIT_MS) obj.ms = MAX_WAIT_MS;
  return obj;
}

async function runAction(page, action) {
  // Translate the LLM's JSON into a Playwright call. We accept a handful of
  // selector dialects: "role=button[name='X']" -> getByRole, "text=X" -> getByText,
  // otherwise treat as a raw CSS/locator string.
  const sel = action.selector || action.to || '';
  const locator = (() => {
    const roleMatch = sel.match(/^role=([a-z]+)(?:\[name=['"]([^'"]+)['"]\])?/i);
    if (roleMatch) return page.getByRole(roleMatch[1], roleMatch[2] ? { name: roleMatch[2] } : {});
    if (sel.startsWith('text=')) return page.getByText(sel.slice(5));
    return sel ? page.locator(sel) : null;
  })();

  switch (action.action) {
    case 'click':
      await locator.first().click({ timeout: 5000 });
      return;
    case 'fill':
      await locator.first().fill(action.text ?? '', { timeout: 5000 });
      return;
    case 'press':
      await locator.first().press(action.text ?? 'Enter', { timeout: 5000 });
      return;
    case 'goto':
      await page.goto(action.url, { waitUntil: 'domcontentloaded' });
      return;
    case 'wait':
      // Scripted mode allows up to 10s holds for cinematic pacing; LLM-driven
      // mode is still bounded at 3s by the LLM SYSTEM prompt.
      await page.waitForTimeout(Math.min(action.ms ?? 1000, 10000));
      return;
    case 'scroll':
      // Two flavors: scroll to a y offset, or scroll a selector into view.
      if (typeof action.y === 'number') {
        await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'smooth' }), action.y);
      } else if (sel && locator) {
        await locator.first().scrollIntoViewIfNeeded({ timeout: 5000 });
      } else {
        await page.evaluate(() => window.scrollBy({ top: 600, behavior: 'smooth' }));
      }
      return;
    case 'hover':
      if (!locator) throw new Error('hover requires a selector');
      await locator.first().hover({ timeout: 5000 });
      return;
    default:
      throw new Error(`Unknown action: ${action.action}`);
  }
}

// Scripted driver: replay a fixed list of actions from actions.json.
// No LLM, no a11y snapshots. Used by `--scripted` runs.
export async function scriptedDrive({ actions, page, log = console.log }) {
  const history = [];
  for (const action of actions) {
    const t = Date.now();
    log(`[scripted] -> ${action.action} ${action.url || action.selector || action.to || (action.y != null ? 'y=' + action.y : '') || (action.ms != null ? action.ms + 'ms' : '')}`);
    try {
      await runAction(page, action);
      history.push({ action, ok: true, t });
    } catch (e) {
      log(`[scripted]   !! ${e.message}`);
      history.push({ action, ok: false, error: e.message, t });
      // Continue on failure; cinematic intros tolerate missed scrolls.
    }
  }
  return { history, totalActions: actions.length };
}

export async function drive({ url, goal, plan, page, log = console.log }) {
  log(`[autodrive] navigating to ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  let totalActions = 0;
  const history = []; // { step, action, ok, error?, t }

  for (const step of plan) {
    if (totalActions >= MAX_ACTIONS) {
      log(`[autodrive] hit MAX_ACTIONS=${MAX_ACTIONS}, stopping`);
      break;
    }
    log(`[autodrive] step ${step.step}: ${step.intent}`);

    let lastError = null;
    for (let attempt = 0; attempt <= MAX_RETRIES_PER_STEP; attempt++) {
      if (totalActions >= MAX_ACTIONS) break;

      const tree = await page.accessibility.snapshot({ interestingOnly: true });
      const user =
        `Overall goal: ${goal}\n\n` +
        `Current step intent: ${step.intent}\n\n` +
        `Accessibility snapshot:\n${truncateTree(tree)}\n\n` +
        (lastError ? `Previous attempt failed: ${lastError}\nTry a different selector.\n\n` : '') +
        `Output the next action as JSON.`;

      let action;
      try {
        const raw = await chat({ system: SYSTEM, user, json: true });
        action = parseAction(raw);
      } catch (e) {
        lastError = `LLM/parse error: ${e.message}`;
        continue;
      }

      totalActions++;
      const t = Date.now();
      try {
        await runAction(page, action);
        // Best-effort network settle; ignore timeout (SPA pages may never idle).
        await page.waitForLoadState('networkidle', { timeout: NET_IDLE_TIMEOUT }).catch(() => {});
        history.push({ step: step.step, action, ok: true, t });
        log(`[autodrive]   -> ${action.action} ${action.selector ?? action.url ?? ''}`);
        lastError = null;
        break; // step succeeded
      } catch (e) {
        lastError = e.message;
        history.push({ step: step.step, action, ok: false, error: e.message, t });
        log(`[autodrive]   !! ${action.action} failed: ${e.message}`);
      }
    }
  }

  return { history, totalActions };
}
