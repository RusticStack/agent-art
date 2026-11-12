// V3c: preview look:"studio" | "hangar" | "dusk" (a presentation look = an env preset with rim light and softboxes).
import test from 'node:test';
import assert from 'node:assert/strict';
import { withLook, previewRenderer } from '../src/preview3/options.js';
import { envList } from '../src/preview3/env.js';
import { LOOK_NAMES, resolveEnvironment } from '../src/preview3/envpresets.js';

test('look becomes env {preset:<look>}; env overrides stay on top; the three.js preview is chosen', () => {
  assert.deepEqual(LOOK_NAMES.slice(0, 3), ['studio', 'hangar', 'dusk']);   // RL1 added showroom, bay after them
  const a = withLook({ name: 'ship', look: 'hangar' });
  assert.deepEqual(a, { name: 'ship', env: { preset: 'hangar' } });
  assert.equal(previewRenderer({ style: 'pixel' }, a), 'three');
  const b = withLook({ name: 'ship', look: 'studio', env: { rim: { intensity: 3 } } });
  assert.deepEqual(b.env, { rim: { intensity: 3 }, preset: 'studio' });
  const [e] = envList(b.env);
  assert.equal(e.params.rim.intensity, 3);
  assert.equal(e.params.softbox.intensity, resolveEnvironment('studio').softbox.intensity);
  assert.equal(withLook({ name: 'x' }).env, undefined);
});

test('a bad look or a look with an env preset name says how to fix it', () => {
  assert.throws(() => withLook({ look: 'night' }), /look must be one of studio, hangar, dusk/);
  assert.throws(() => withLook({ look: 'hangar', env: 'noon' }), /use one of look or env/);
});
