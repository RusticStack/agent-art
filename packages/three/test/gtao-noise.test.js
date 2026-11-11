// The real GTAOPass: its denoise noise texture is built from Math.random; deterministic mode replaces it with one made
// from `new SimplexNoise(seededRng)`. (Construction needs no WebGL context.)
import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { mulberry32, seededDenoiseNoise } from '../src/aonoise.js';

const bytes = (/** @type {import('three').DataTexture} */ t) => Array.from(/** @type {Uint8Array} */ (t.image.data));
const build = () => new GTAOPass(new Scene(), new PerspectiveCamera(), 64, 64);

describe('GTAOPass noise', () => {
  it('differs between two plain constructions (this is the run-to-run difference deterministic mode removes)', () => {
    expect(bytes(build().pdNoiseTexture)).not.toEqual(bytes(build().pdNoiseTexture));
  });

  it('the seeded replacement is identical per seed, differs between seeds, and its pixels do not depend on Math.random', () => {
    const real = Math.random;
    const a = bytes(seededDenoiseNoise(1)), b = bytes(seededDenoiseNoise(1)), c = bytes(seededDenoiseNoise(2));
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    // (the texture's UUID still comes from Math.random: three's generateUUID. The pixels must not.)
    Math.random = () => 0.123;
    try { expect(bytes(seededDenoiseNoise(1))).toEqual(a); } finally { Math.random = real; }
  });

  it('is the same kind of texture GTAOPass builds itself (size, format, type, wrapping, value spread)', () => {
    const own = build().pdNoiseTexture, seeded = seededDenoiseNoise(1);
    for (const k of ['format', 'type', 'wrapS', 'wrapT']) expect(seeded[k]).toBe(own[k]);
    expect([seeded.image.width, seeded.image.height, seeded.image.data.length]).toEqual([own.image.width, own.image.height, own.image.data.length]);
    const spread = (t) => { const d = bytes(t); return [Math.min(...d), Math.max(...d), d.reduce((s, v) => s + v, 0) / d.length]; };
    const [lo, hi, mean] = spread(seeded), [olo, ohi, omean] = spread(own);
    expect(Math.abs(lo - olo)).toBeLessThan(40); expect(Math.abs(hi - ohi)).toBeLessThan(40);
    expect(Math.abs(mean - omean)).toBeLessThan(8);
  });

  it('replacing the texture after construction leaves the pass working off the new one', () => {
    const g = build();
    const old = g.pdNoiseTexture, fresh = seededDenoiseNoise(1);
    g.pdNoiseTexture = fresh;
    g.pdMaterial.uniforms.tNoise.value = fresh;
    expect(g.pdMaterial.uniforms.tNoise.value).toBe(g.pdNoiseTexture);
    expect(g.pdNoiseTexture).not.toBe(old);
  });

  it('mulberry32 is repeatable and ranges over [0, 1)', () => {
    const run = (seed) => { const r = mulberry32(seed); return Array.from({ length: 500 }, () => r()); };
    expect(run(1)).toEqual(run(1));
    expect(run(1)).not.toEqual(run(2));
    expect(run(3).every((v) => v >= 0 && v < 1)).toBe(true);
  });
});
