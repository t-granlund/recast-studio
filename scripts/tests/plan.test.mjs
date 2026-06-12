import test from 'node:test';
import assert from 'node:assert/strict';

import { parsePlan, simulatedPlan } from '../../lib/plan.js';

test('parsePlan handles a clean JSON object response', () => {
  const raw = JSON.stringify({
    steps: [
      { step: 1, intent: 'open the app' },
      { step: 2, intent: 'click submit' },
    ],
  });
  assert.deepEqual(parsePlan(raw), [
    { step: 1, intent: 'open the app' },
    { step: 2, intent: 'click submit' },
  ]);
});

test('parsePlan strips ```json code fences and chat preamble', () => {
  const raw = "Sure! Here's the plan:\n```json\n" +
    JSON.stringify({ steps: [{ step: 1, intent: 'go' }] }) +
    '\n```';
  const steps = parsePlan(raw);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].intent, 'go');
});

test('parsePlan auto-numbers steps when the model omits the step field', () => {
  const raw = JSON.stringify({ steps: [{ intent: 'a' }, { intent: 'b' }] });
  const steps = parsePlan(raw);
  assert.equal(steps[0].step, 1);
  assert.equal(steps[1].step, 2);
});

test('parsePlan throws when there is no JSON object in the response', () => {
  assert.throws(() => parsePlan('I cannot help with that.'), /No JSON/i);
});

test('parsePlan throws when steps is not an array', () => {
  assert.throws(() => parsePlan(JSON.stringify({ steps: 'oops' })), /steps/);
});

test('simulatedPlan emits a deterministic 3-step plan referencing the goal', () => {
  const steps = simulatedPlan('Show how to file an expense');
  assert.equal(steps.length, 3);
  assert.ok(steps[0].intent.includes('Show how to file an expense'));
});
