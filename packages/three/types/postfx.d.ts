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
export function createPostFX({ renderer, scene, camera, ao, deterministic, seed, clearSpace, width, height, pixelRatio, samples, aoOptions }: PostFXOptions): PostFX;
export type PostFXOptions = {
    renderer: import("three").WebGLRenderer;
    scene: import("three").Scene;
    camera: import("three").Camera;
    /**
     * Add the GTAO pass. Default true.
     */
    ao?: boolean | undefined;
    /**
     * Make the output repeatable between runs: GTAOPass fills its denoise noise
     * texture from Math.random, so two runs differ by up to about 29 levels. With this on, that texture is replaced
     * right after the pass is built by one made from `new SimplexNoise(seededGenerator)` (the same algorithm, a seeded
     * source), so the picture is identical every time, also across fresh browser launches. Math.random is not touched.
     * Default false (the web viewer keeps three's own behaviour).
     */
    deterministic?: boolean | undefined;
    /**
     * Seed for deterministic mode. Default 1.
     */
    seed?: number | undefined;
    /**
     * How the clear colour enters the scene target (see the header comment). 'screen' (default)
     * writes it as the canvas would show it (sRGB-encoded numbers): this is the picture three's RenderPass settles on from
     * its second frame, which the web viewer shows, now also on the first frame and after a context restore. 'linear' writes the
     * colour-managed value: physically consistent with the rest of the scene, but a dark clear colour is crushed to near black by Neutral tone mapping.
     */
    clearSpace?: "screen" | "linear" | undefined;
    /**
     * CSS pixels. Default: the renderer's size.
     */
    width?: number | undefined;
    height?: number | undefined;
    /**
     * Default: the renderer's.
     */
    pixelRatio?: number | undefined;
    /**
     * MSAA samples of the scene target (0 = none). Default 0.
     */
    samples?: number | undefined;
    /**
     * Initial AO setup, see setAO().
     */
    aoOptions?: AOOptions | undefined;
};
export type AOOptions = {
    /**
     * Blend intensity of the AO (0..1.5). Default 1.
     */
    strength?: number | undefined;
    /**
     * World-space AO radius. Default 0.25.
     */
    radius?: number | undefined;
    /**
     * GTAO samples. Default 16.
     */
    samples?: number | undefined;
    /**
     * Poisson denoise samples. Default 16.
     */
    pdSamples?: number | undefined;
    /**
     * Poisson denoise rings. Default 2.
     */
    pdRings?: number | undefined;
    /**
     * Default 1.
     */
    distanceFallOff?: number | undefined;
    /**
     * Default 1.
     */
    thickness?: number | undefined;
};
export type PostFX = {
    /**
     * Draw the scene through the passes onto the canvas.
     */
    render: () => void;
    /**
     * Resize the targets (CSS pixels).
     */
    setSize: (width: number, height: number, pixelRatio?: number) => void;
    /**
     * setSize() from the renderer's current size and pixel ratio (after renderer.setSize()
     * or a window resize). It does not touch the camera: update camera.aspect yourself.
     */
    resize: () => void;
    /**
     * Update the AO pass (no-op without `ao`). Settings that change the shader are only applied when they changed.
     */
    setAO: (opts: AOOptions) => void;
    /**
     * Release the passes, the composer and its render targets.
     */
    dispose: () => void;
    /**
     * The current composer (a new one after a context restore).
     */
    composer: EffectComposer;
    /**
     * The current AO pass (a new one after a context restore).
     */
    aoPass: GTAOPass | null;
};
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
