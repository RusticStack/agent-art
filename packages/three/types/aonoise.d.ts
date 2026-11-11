/**
 * mulberry32: a small seedable generator, uniform in [0, 1).
 * @param {number} seed @returns {() => number}
 */
export function mulberry32(seed: number): () => number;
/**
 * The same texture GTAOPass._generateNoise() builds (64 x 64 RGBA, four simplex channels, repeat wrapping), from
 * `new SimplexNoise(rng)` with a seeded generator instead of Math. SimplexNoise takes any object with a `random()`
 * method, so nothing global is touched: Math.random keeps feeding three's UUID generator and everything else.
 * Checked against three 0.187 (examples/jsm/postprocessing/GTAOPass.js `_generateNoise`); the peer range is tight for this too.
 * @param {number} seed @param {number} [size]
 * @returns {DataTexture}
 */
export function seededDenoiseNoise(seed: number, size?: number): DataTexture;
import { DataTexture } from 'three';
