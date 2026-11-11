// @ts-check
// Renderer creation: a WebGLRenderer configured the way every consumer of the runtime renders (sRGB output,
// Neutral tone mapping, soft PCF shadows, a clear colour that survives a context restore), optionally with
// three's node-material layer mounted (TSL materials on WebGLRenderer, S2 decision C).
import { WebGLRenderer, SRGBColorSpace, NeutralToneMapping, PCFShadowMap } from 'three';
import { attachRenderer, detachRenderer, peekState } from './registry.js';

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
export async function createRenderer(opts = {}) {
  const renderer = new WebGLRenderer({
    ...(opts.canvas ? { canvas: opts.canvas } : {}),
    antialias: opts.antialias ?? true,
    alpha: opts.alpha ?? false,
    preserveDrawingBuffer: opts.preserveDrawingBuffer ?? false,
  });
  const dpr = typeof globalThis.devicePixelRatio === 'number' ? globalThis.devicePixelRatio : 1;
  renderer.setPixelRatio(opts.pixelRatio ?? Math.min(dpr || 1, 2));
  const clearColor = opts.clearColor ?? 0x15171c, clearAlpha = opts.clearAlpha ?? 1;
  renderer.setClearColor(clearColor, clearAlpha);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = opts.toneMapping ?? NeutralToneMapping;
  renderer.toneMappingExposure = opts.exposure ?? 1;
  renderer.shadowMap.type = PCFShadowMap;   // soft since r182; shadowMap.enabled is the lighting rig's to switch
  attachRenderer(renderer, { clearColor, clearAlpha });
  if (opts.nodes) await mountNodes(renderer);
  return renderer;
}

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
export async function mountNodes(renderer) {
  const s = peekState(renderer);
  if (!s) throw new Error('mountNodes: pass a renderer made by createRenderer()');
  if (s.nodesHandler) return;
  const { WebGLNodesHandler } = await import('three/addons/tsl/WebGLNodesHandler.js');
  const handler = /** @type {any} */ (new WebGLNodesHandler());   // getOutputCallback is an instance property the typings omit
  const toScreen = handler.getOutputCallback;
  /** @param {any} outputNode */
  handler.getOutputCallback = (outputNode) => (renderer.getRenderTarget() === null ? toScreen(outputNode) : outputNode);
  const cacheKey = handler.customProgramCacheKeyCallback;
  /** @this {any} */
  handler.customProgramCacheKeyCallback = function () { return cacheKey.call(this) + (renderer.getRenderTarget() === null ? '|screen' : '|target'); };
  renderer.setNodesHandler(handler);
  s.nodesHandler = handler;
}

/**
 * Release the renderer: stop tracking it (listeners, subscribers), free its GPU memory and, by default, give
 * the WebGL context back to the browser. Removing the canvas from the page is the caller's business.
 * @param {WebGLRenderer} renderer
 * @param {{ forceContextLoss?: boolean }} [opts]
 */
export function disposeRenderer(renderer, opts = {}) {
  detachRenderer(renderer);
  renderer.dispose();
  if (opts.forceContextLoss ?? true) renderer.forceContextLoss();
}
