import test from 'node:test';
import assert from 'node:assert/strict';

import { validateAction } from '../../lib/autodrive.js';

test('validateAction accepts each supported action verb', () => {
  for (const action of ['click', 'fill', 'press', 'wait', 'scroll', 'hover']) {
    validateAction({ action, selector: 'role=button' });
  }
  validateAction({ action: 'goto', url: 'https://example.com' });
});

test('validateAction rejects an unknown action verb', () => {
  assert.throws(() => validateAction({ action: 'evaluate', text: 'whatever' }), /Unsupported action/);
});

test('validateAction rejects file:// and other non-http schemes on goto', () => {
  assert.throws(() => validateAction({ action: 'goto', url: 'file:///etc/passwd' }), /scheme/);
  assert.throws(() => validateAction({ action: 'goto', url: 'data:text/html,hi' }), /scheme/);
  assert.throws(() => validateAction({ action: 'goto', url: 'javascript:alert(1)' }), /scheme/);
});

test('validateAction rejects an invalid url string on goto', () => {
  assert.throws(() => validateAction({ action: 'goto', url: 'not-a-url' }), /Invalid url/);
});

test('validateAction rejects unknown keys (preventing accidental capability creep)', () => {
  assert.throws(() => validateAction({ action: 'click', payload: 'oops' }), /Unknown action key/);
});

test('validateAction caps ms at 10000 to keep waits bounded', () => {
  const result = validateAction({ action: 'wait', ms: 999_999 });
  assert.equal(result.ms, 10_000);
});

test('validateAction rejects a non-object input', () => {
  assert.throws(() => validateAction(null), /object/);
  assert.throws(() => validateAction('hello'), /object/);
});
