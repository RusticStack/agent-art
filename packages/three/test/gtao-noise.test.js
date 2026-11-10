// The real GTAOPass: its denoise noise texture is built from Math.random, and the seeded constructor makes it repeatable.
// (Construction needs no WebGL context.)
import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { withSeededRandom } from '../src/postfx.js';

const noise = (/** @type {GTAOPass} */ g) => Array.from(/** @type {Uint8Array} */ (g.pdNoiseTexture.image.data));
const build = () => new GTAOPass(new Scene(), new PerspectiveCamera(), 64, 64);

describe('GTAOPass noise', () => {
  it('differs between two plain constructions (this is the run-to-run difference deterministic mode removes)', () => {
    expect(noise(build())).not.toEqual(noise(build()));
  });
  it('is identical between two seeded constructions, and depends on the seed', () => {
    const a = noise(withSeededRandom(1, build)), b = noise(withSeededRandom(1, build)), c = noise(withSeededRandom(2, build));
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });
});
