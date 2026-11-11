// @ts-check
// INTERNAL: the seeded replacement for GTAOPass's denoise noise texture (see postfx.js, `deterministic`).
import { DataTexture, RGBAFormat, RepeatWrapping, UnsignedByteType } from 'three';
import { SimplexNoise } from 'three/addons/math/SimplexNoise.js';

/**
 * mulberry32: a small seedable generator, uniform in [0, 1).
 * @param {number} seed @returns {() => number}
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The same texture GTAOPass._generateNoise() builds (64 x 64 RGBA, four simplex channels, repeat wrapping), from
 * `new SimplexNoise(rng)` with a seeded generator instead of Math. SimplexNoise takes any object with a `random()`
 * method, so nothing global is touched: Math.random keeps feeding three's UUID generator and everything else.
 * Checked against three 0.187 (examples/jsm/postprocessing/GTAOPass.js `_generateNoise`); the peer range is tight for this too.
 * @param {number} seed @param {number} [size]
 * @returns {DataTexture}
 */
export function seededDenoiseNoise(seed, size = 64) {
  const simplex = new SimplexNoise({ random: mulberry32(seed) });
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) {
      const o = (i * size + j) * 4;
      data[o] = (simplex.noise(i, j) * 0.5 + 0.5) * 255;
      data[o + 1] = (simplex.noise(i + size, j) * 0.5 + 0.5) * 255;
      data[o + 2] = (simplex.noise(i, j + size) * 0.5 + 0.5) * 255;
      data[o + 3] = (simplex.noise(i + size, j + size) * 0.5 + 0.5) * 255;
    }
  }
  const tex = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}
