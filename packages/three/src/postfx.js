// @ts-check
// Post-processing: EffectComposer with a RenderPass, an optional GTAO ambient-occlusion pass and an OutputPass
// (tone mapping and sRGB output happen there, not in the scene pass). The scene renders into a half-float
// target, optionally multisampled.
//
// Context loss: the targets and passes belong to the lost context, so on a restore the PostFX disposes and rebuilds
// them itself (same size, same AO settings) and the next render() is right. Nothing for the owner to do.
//
// The background (found in the P0.2 review fixes; it is also what S1's "dark background until a later render, four warm
// frames" was about): the clear colour reaches the scene target through three's RenderPass, which calls
// `renderer.clear()` BEFORE it renders into the target, with whatever clear colour the GL state holds. That state was set
// by the last draw: the OutputPass's full-screen quad (a draw to the canvas: the colour encoded as sRGB numbers) from the
// second frame on, a PMREM / shadow pass (a draw to a target: linear) before the first. So frame 1 and frame 2+ got
// different backgrounds: 0x15171c = [21,23,28] reads [1,5,14] on the first PostFX frame and [58,63,75] on every later
// one (the tone mapper crushes the first, lifts the second), and a restore, which draws new frames, "changed the picture".
// PostFX.render() now primes the clear state before every composer.render(), so every frame is the same, see `clearSpace`.
// Either way the OutputPass tone-maps the clear colour, so it does not read as the same colour as without PostFX: with
// Neutral tone mapping a dark clear colour is lifted ('screen') or crushed ('linear'); pick a clear colour for the look
// you want, or tone mapping off, when the exact background matters.
import { Color, HalfFloatType, Vector2, WebGLRenderTarget } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { onContextRestored } from './state.js';
import { seededDenoiseNoise } from './aonoise.js';

/**
 * @typedef {object} PostFXOptions
 * @property {import('three').WebGLRenderer} renderer
 * @property {import('three').Scene} scene
 * @property {import('three').Camera} camera
 * @property {boolean} [ao] Add the GTAO pass. Default true.
 * @property {boolean} [deterministic] Make the output repeatable between runs: GTAOPass fills its denoise noise
 *   texture from Math.random, so two runs differ by up to about 29 levels. With this on, that texture is replaced
 *   right after the pass is built by one made from `new SimplexNoise(seededGenerator)` (the same algorithm, a seeded
 *   source), so the picture is identical every time, also across fresh browser launches. Math.random is not touched.
 *   Default false (the web viewer keeps three's own behaviour).
 * @property {number} [seed] Seed for deterministic mode. Default 1.
 * @property {'screen' | 'linear'} [clearSpace] How the clear colour enters the scene target (see the header comment). 'screen' (default)
 *   writes it as the canvas would show it (sRGB-encoded numbers): this is the picture three's RenderPass settles on from
 *   its second frame, which the web viewer shows, now also on the first frame and after a context restore. 'linear' writes the
 *   colour-managed value: physically consistent with the rest of the scene, but a dark clear colour is crushed to near black by Neutral tone mapping.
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
 * @property {(width: number, height: number, pixelRatio?: number) => void} setSize Resize the targets (CSS pixels).
 * @property {() => void} resize setSize() from the renderer's current size and pixel ratio (after renderer.setSize()
 *   or a window resize). It does not touch the camera: update camera.aspect yourself.
 * @property {(opts: AOOptions) => void} setAO Update the AO pass (no-op without `ao`). Settings that change the shader are only applied when they changed.
 * @property {() => void} dispose Release the passes, the composer and its render targets.
 * @property {EffectComposer} composer The current composer (a new one after a context restore).
 * @property {GTAOPass | null} aoPass The current AO pass (a new one after a context restore).
 */

/**
 * @param {PostFXOptions} opts
 * @returns {PostFX}
 */
export function createPostFX({ renderer, scene, camera, ao = true, deterministic = false, seed = 1, clearSpace = 'screen', width, height, pixelRatio, samples = 0, aoOptions = {} }) {
  const size = new Vector2(width, height);
  if (width === undefined || height === undefined) { try { renderer.getSize(size); } catch { size.set(width ?? 512, height ?? 512); } }
  let w = width ?? size.x, h = height ?? size.y;
  let pr = pixelRatio ?? (typeof renderer.getPixelRatio === 'function' ? renderer.getPixelRatio() : 1);
  /** @type {EffectComposer} */ let composer;
  /** @type {RenderPass} */ let renderPass;
  /** @type {OutputPass} */ let outputPass;
  /** @type {GTAOPass | null} */ let aoPass = null;
  /** @type {AOOptions | null} */ let aoLast = Object.keys(aoOptions).length ? aoOptions : null;
  let aoKey = '', dead = false;
  const clearTmp = new Color();

  const build = () => {
    const target = new WebGLRenderTarget(Math.round(w * pr), Math.round(h * pr), { type: HalfFloatType, samples });
    composer = new EffectComposer(renderer, target);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);
    aoPass = null;
    if (ao) {
      aoPass = new GTAOPass(scene, camera, w, h);
      if (deterministic) {
        // GTAOPass built its noise from Math.random; swap in the seeded one (the pass disposes whatever is in the field)
        const noise = seededDenoiseNoise(seed);
        aoPass.pdNoiseTexture.dispose();
        aoPass.pdNoiseTexture = noise;
        aoPass.pdMaterial.uniforms.tNoise.value = noise;
      }
      aoPass.output = GTAOPass.OUTPUT.Default;
      composer.addPass(aoPass);
    }
    outputPass = new OutputPass();
    composer.addPass(outputPass);
    aoKey = '';
    if (aoLast) applyAO(aoLast);
  };
  const teardown = () => {
    aoPass?.dispose();
    outputPass.dispose();
    renderPass.dispose();
    composer.dispose();   // renderTarget1 (ours, with the MSAA setting), renderTarget2 and the copy pass
  };
  /** @param {AOOptions} o */
  const applyAO = (o) => {
    const g = aoPass;
    if (!g) return;
    const samplesAO = o.samples ?? 16, pdSamples = o.pdSamples ?? 16, pdRings = o.pdRings ?? 2, radius = o.radius ?? 0.25;
    const key = `${samplesAO}/${pdSamples}/${pdRings}/${radius}/${o.distanceFallOff ?? 1}/${o.thickness ?? 1}`;
    if (key !== aoKey) {
      g.updateGtaoMaterial({ radius, distanceFallOff: o.distanceFallOff ?? 1, thickness: o.thickness ?? 1, samples: samplesAO });
      g.updatePdMaterial({ samples: pdSamples, rings: pdRings });
      aoKey = key;
    }
    g.blendIntensity = o.strength ?? 1;
  };

  /**
   * Put the GL clear colour in the state RenderPass's renderer.clear() should find (see the header comment): a
   * setClearColor() with the same colour while the matching target is bound recomputes it for that target's space.
   */
  const primeClear = () => {
    renderer.getClearColor(clearTmp);
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(clearSpace === 'linear' ? composer.readBuffer : null);
    renderer.setClearColor(clearTmp, renderer.getClearAlpha());
    renderer.setRenderTarget(prev);
  };

  build();
  // after a context restore the targets and passes are dead objects of the old context: rebuild them
  const unsubscribe = onContextRestored(renderer, () => { if (dead) return; teardown(); build(); });

  /** @type {PostFX} */
  const fx = {
    get composer() { return composer; },
    get aoPass() { return aoPass; },
    render() { if (dead) return; primeClear(); composer.render(); },
    setSize(nw, nh, npr) {
      if (dead) return;
      w = nw; h = nh;
      if (npr !== undefined) { pr = npr; composer.setPixelRatio(npr); }
      composer.setSize(nw, nh);
    },
    resize() {
      if (dead) return;
      const v = new Vector2();
      renderer.getSize(v);
      fx.setSize(v.x, v.y, renderer.getPixelRatio());
    },
    setAO(o) {
      if (dead) return;
      aoLast = o;
      applyAO(o);
    },
    dispose() {
      if (dead) return;
      dead = true;
      unsubscribe();
      teardown();
    },
  };
  return fx;
}
