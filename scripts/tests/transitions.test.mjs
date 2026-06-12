import test from 'node:test';
import assert from 'node:assert/strict';

import {
  crossfade,
  dipToBlack,
  slide,
  resolveTransition,
  buildXfadeFilter,
  buildAcrossfadeFilter,
} from '../../lib/compose/transitions.js';

test('crossfade is a 1s fade beginning 1s before the end of clip A', () => {
  const t = crossfade(10);
  assert.deepEqual(t, { filterName: 'fade', duration: 1, offset: 9 });
});

test('dipToBlack returns a 0.8s fadeblack at the trailing edge', () => {
  const t = dipToBlack(5);
  assert.deepEqual(t, { filterName: 'fadeblack', duration: 0.8, offset: 4.2 });
});

test('slide returns a 0.6s slideleft transition', () => {
  const t = slide(2);
  assert.deepEqual(t, { filterName: 'slideleft', duration: 0.6, offset: 1.4 });
});

test('transitions clamp offset to 0 when clip A is shorter than the transition', () => {
  assert.equal(crossfade(0.5).offset, 0);
  assert.equal(dipToBlack(0.2).offset, 0);
});

test('resolveTransition picks the right function or returns null for hard cut', () => {
  assert.equal(resolveTransition('crossfade'),   crossfade);
  assert.equal(resolveTransition('dip-to-black'), dipToBlack);
  assert.equal(resolveTransition('slide'),       slide);
  assert.equal(resolveTransition(undefined),     null);
  assert.equal(resolveTransition('teleport'),    null);
});

test('buildXfadeFilter formats an xfade filter_complex segment', () => {
  const s = buildXfadeFilter('[v0]', '[v1]', '[out]', 'fade', 1, 4.5);
  assert.equal(s, '[v0][v1]xfade=transition=fade:duration=1:offset=4.500[out]');
});

test('buildAcrossfadeFilter formats an acrossfade audio segment', () => {
  const s = buildAcrossfadeFilter('[a0]', '[a1]', '[am]', 0.8);
  assert.equal(s, '[a0][a1]acrossfade=d=0.8:c1=tri:c2=tri[am]');
});
