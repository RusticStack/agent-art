/**
 * @typedef {object} RendererOptions
 * @property {HTMLCanvasElement | OffscreenCanvas} [canvas] Draw into this canvas (default: a new one, renderer.domElement).
 * @property {boolean} [antialias] MSAA on the default framebuffer. Default true.
 * @property {number} [pixelRatio] Default min(devicePixelRatio, 2).
 * @property {boolean} [nodes] Mount WebGLNodesHandler so TSL node materials render on this WebGLRenderer. Loads
 *   three/webgpu and three/tsl (about 2.4 MB unminified) on demand; leave it off unless a model needs them. Default false.
 * @property {boolean} [alpha] Transparent canvas. Default false.
 * @property {boolean} [preserveDrawingBuffer] Needed to read the canvas back after the frame (toDataURL, drawImage,
 *   screenshots of a canvas that is not being redrawn). Default false.
 * @property {number} [clearColor] Default 0x15171c. Put back by the runtime after a context restore.
 * @property {number} [clearAlpha] Default 1.
 * @property {import('three').ToneMapping} [toneMapping] Default NeutralToneMapping. A lighting rig sets its own on apply().
 * @property {number} [exposure] Default 1.
 */
/**
 * Create the renderer. Resolves with a WebGLRenderer whose canvas is `renderer.domElement`.
 * It is async because `nodes: true` imports the node-material layer on demand; without it nothing is awaited
 * and the renderer is built synchronously inside the call.
 *
 * Context loss is handled for every consumer: the runtime keeps the canvas listeners (webglcontextlost is
 * prevented so the browser can restore), re-applies the clear colour on restore and tells the lighting rigs and
 * PostFX to drop their GPU-bound resources. See contextState / onContextRestored / warmFrames in state.js.
 * Throws when WebGL is unavailable (three's own error).
 * @param {RendererOptions} [opts]
 * @returns {Promise<WebGLRenderer>}
 */
export function createRenderer(opts?: RendererOptions): Promise<WebGLRenderer>;
/**
 * Mount three's WebGLNodesHandler (TSL node materials on WebGLRenderer, added in r184; the peer range of this
 * package starts there). createRenderer({ nodes: true }) calls this; call it yourself for a renderer you made.
 *
 * Side effects of the handler, all verified in S2 (docs/plans/spikes/S2.md) against three 0.187:
 *  - It sets `material.onBeforeRender` and `material.customProgramCacheKey` on every node material it draws: do
 *    not use those two hooks on node materials.
 *  - It increments `renderer.info.render.frame` once per node-material draw: never use it as a frame counter
 *    (use contextState(renderer).frames with markFrame()).
 *  - Node materials are tone-mapped and sRGB-encoded inside the material. That is right for the canvas but wrong
 *    for a render target (EffectComposer: the OutputPass does it once, at the end), where three's own materials
 *    write linear colour. This function decides it per draw, the way three does for its materials: output
 *    conversion only when `renderer.getRenderTarget()` is null, and that flag is part of the handler's program cache
 *    key, so one node material has one program for the canvas and one for targets. No `needsUpdate`, no global switch,
 *    and a plain `renderer.render()` is right while a PostFX exists. (XR render targets are not handled.)
 *  - Limits stated by the handler: no VSM shadows, no MRT, no transmission, no storage textures, instanced mesh
 *    geometry cannot be shared; fog and environment do not update by themselves (call the handler's dispose).
 *  - It imports `three/webgpu` and `three/tsl` (about 2.4 MB unminified): this function is the only place that does.
 * @param {WebGLRenderer} renderer a renderer from createRenderer()
 * @returns {Promise<void>}
 */
export function mountNodes(renderer: WebGLRenderer): Promise<void>;
/**
 * Release the renderer: stop tracking it (listeners, subscribers), free its GPU memory and, by default, give
 * the WebGL context back to the browser. Removing the canvas from the page is the caller's business.
 * @param {WebGLRenderer} renderer
 * @param {{ forceContextLoss?: boolean }} [opts]
 */
export function disposeRenderer(renderer: WebGLRenderer, opts?: {
    forceContextLoss?: boolean;
}): void;
export type RendererOptions = {
    /**
     * Draw into this canvas (default: a new one, renderer.domElement).
     */
    canvas?: HTMLCanvasElement | OffscreenCanvas | undefined;
    /**
     * MSAA on the default framebuffer. Default true.
     */
    antialias?: boolean | undefined;
    /**
     * Default min(devicePixelRatio, 2).
     */
    pixelRatio?: number | undefined;
    /**
     * Mount WebGLNodesHandler so TSL node materials render on this WebGLRenderer. Loads
     * three/webgpu and three/tsl (about 2.4 MB unminified) on demand; leave it off unless a model needs them. Default false.
     */
    nodes?: boolean | undefined;
    /**
     * Transparent canvas. Default false.
     */
    alpha?: boolean | undefined;
    /**
     * Needed to read the canvas back after the frame (toDataURL, drawImage,
     * screenshots of a canvas that is not being redrawn). Default false.
     */
    preserveDrawingBuffer?: boolean | undefined;
    /**
     * Default 0x15171c. Put back by the runtime after a context restore.
     */
    clearColor?: number | undefined;
    /**
     * Default 1.
     */
    clearAlpha?: number | undefined;
    /**
     * Default NeutralToneMapping. A lighting rig sets its own on apply().
     */
    toneMapping?: import("three").ToneMapping | undefined;
    /**
     * Default 1.
     */
    exposure?: number | undefined;
};
import { WebGLRenderer } from 'three';
