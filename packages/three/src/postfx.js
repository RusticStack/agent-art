// @ts-check
// Post-processing: EffectComposer with a RenderPass, an optional GTAO ambient-occlusion pass and an OutputPass
// (tone mapping and sRGB output happen there, not in the scene pass). The scene renders into a half-float
// target, optionally multisampled.
import { HalfFloatType, Vector2, WebGLRenderTarget } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { noteComposer } from './renderer.js';

/**
 * @typedef {object} PostFXOptions
 * @property {import('three').WebGLRenderer} renderer
 * @property {import('three').Scene} scene
 * @property {import('three').Camera} camera
 * @property {boolean} [ao] Add the GTAO pass. Default true.
 * @property {boolean} [deterministic] Make the output repeatable between runs: GTAOPass fills its denoise noise
 *   texture from Math.random, so two runs differ by up to about 29 levels. With this on, the pass is built with a
 *   seeded generator in place of Math.random (restored right after the constructor), which gives the same noise
 *   texture every time. Default false (the web viewer keeps three's own behaviour).
 * @property {number} [seed] Seed for deterministic mode. Default 1.
 * @property {number} [width] CSS pixels. Default: the renderer's size.
 * @property {number} [height]
 * @property {number} [pixelRatio] Default: the renderer's.
 * @property {number} [samples] MSAA samples of the scene target (0 = none). Default 0.
 * @property {AOOptions} [aoOptions] Initial AO setup, see setAO().
 */
/**
 * @typedef {object} AOOptions
 * @property {number} [strength] Blend intensity of the AO (0..1.5). Default 1.
 * @property {number} [radius] World-space AO radius. Default 0.25.
 * @property {number} [samples] GTAO samples. Default 16.
 * @property {number} [pdSamples] Poisson denoise samples. Default 16.
 * @property {number} [pdRings] Poisson denoise rings. Default 2.
 * @property {number} [distanceFallOff] Default 1.
 * @property {number} [thickness] Default 1.
 */
/**
 * @typedef {object} PostFX
 * @property {() => void} render Draw the scene through the passes onto the canvas.
 * @property {(width: number, height: number, pixelRatio?: number) => void} setSize
 * @property {(opts: AOOptions) => void} setAO Update the AO pass (no-op without `ao`). Settings that change the shader are only applied when they changed.
 * @property {() => void} dispose Release the passes, the composer and its render targets.
 * @property {EffectComposer} composer
 * @property {GTAOPass | null} aoPass
 */

/**
 * @param {PostFXOptions} opts
 * @returns {PostFX}
 */
export function createPostFX({ renderer, scene, camera, ao = true, deterministic = false, seed = 1, width, height, pixelRatio, samples = 0, aoOptions = {} }) {
  const size = new Vector2(width, height);
  if (width === undefined || height === undefined) { try { renderer.getSize(size); } catch { size.set(width ?? 512, height ?? 512); } }
  const w = width ?? size.x, h = height ?? size.y;
  const pr = pixelRatio ?? (typeof renderer.getPixelRatio === 'function' ? renderer.getPixelRatio() : 1);
  const target = new WebGLRenderTarget(Math.round(w * pr), Math.round(h * pr), { type: HalfFloatType, samples });
  const composer = new EffectComposer(renderer, target);
  composer.setPixelRatio(pr);
  composer.setSize(w, h);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);
  /** @type {GTAOPass | null} */
  let aoPass = null;
  if (ao) {
    aoPass = deterministic ? withSeededRandom(seed, () => new GTAOPass(scene, camera, w, h)) : new GTAOPass(scene, camera, w, h);
    aoPass.output = GTAOPass.OUTPUT.Default;
    composer.addPass(aoPass);
  }
  const outputPass = new OutputPass();
  composer.addPass(outputPass);
  noteComposer(renderer, 1);   // node materials must output linear while a composer is alive (see mountNodes)
  let aoKey = '', dead = false;

  /** @type {PostFX} */
  const fx = {
    composer, aoPass,
    render() { if (!dead) composer.render(); },
    setSize(nw, nh, npr) {
      if (dead) return;
      if (npr !== undefined) composer.setPixelRatio(npr);
      composer.setSize(nw, nh);
    },
    setAO(o) {
      const g = aoPass;
      if (!g || dead) return;
      const samplesAO = o.samples ?? 16, pdSamples = o.pdSamples ?? 16, pdRings = o.pdRings ?? 2, radius = o.radius ?? 0.25;
      const key = `${samplesAO}/${pdSamples}/${pdRings}/${radius}/${o.distanceFallOff ?? 1}/${o.thickness ?? 1}`;
      if (key !== aoKey) {
        g.updateGtaoMaterial({ radius, distanceFallOff: o.distanceFallOff ?? 1, thickness: o.thickness ?? 1, samples: samplesAO });
        g.updatePdMaterial({ samples: pdSamples, rings: pdRings });
        aoKey = key;
      }
      g.blendIntensity = o.strength ?? 1;
    },
    dispose() {
      if (dead) return;
      dead = true;
      aoPass?.dispose();
      outputPass.dispose();
      renderPass.dispose();
      composer.dispose();   // renderTarget1 (ours, with the MSAA setting), renderTarget2 and the copy pass
      noteComposer(renderer, -1);
    },
  };
  if (Object.keys(aoOptions).length) fx.setAO(aoOptions);   // otherwise GTAOPass keeps its own defaults, no shader rebuild at creation
  return fx;
}

/**
 * Run `fn` with Math.random replaced by a seeded generator (mulberry32), then put the original back, also when
 * `fn` throws. GTAOPass's constructor builds its denoise noise with `new SimplexNoise()`, whose default random
 * source is `Math`, and exposes no way to pass another; replacing the method for the length of the synchronous
 * constructor is the smallest change that needs no patch of node_modules. Nothing else runs meanwhile.
 * @template T
 * @param {number} seed @param {() => T} fn @returns {T}
 */
export function withSeededRandom(seed, fn) {
  const original = Math.random;
  let a = seed >>> 0;
  Math.random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  try { return fn(); } finally { Math.random = original; }
}
