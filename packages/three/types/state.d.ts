/** @typedef {import('three').WebGLRenderer} WebGLRenderer */
/**
 * Context state of a renderer made by createRenderer(): `lost` while the browser holds the context away,
 * `losses` how many times it did (software GL does it at page start), `frames` from markFrame().
 * @param {WebGLRenderer} renderer
 * @returns {{ lost: boolean, losses: number, frames: number }}
 */
export function contextState(renderer: WebGLRenderer): {
    lost: boolean;
    losses: number;
    frames: number;
};
/**
 * Run `fn` when the context is lost. Returns the unsubscribe function.
 * @param {WebGLRenderer} renderer @param {() => void} fn @returns {() => void}
 */
export function onContextLost(renderer: WebGLRenderer, fn: () => void): () => void;
/**
 * Run `fn` after the context came back and the clear colour was set again. Lighting rigs and PostFX subscribe
 * themselves to drop and rebuild their GPU-bound resources (environment map, shadow map, render targets, passes);
 * a consumer only needs this to reload what it owns (the viewer reloads its model, a game re-applies its rig) and to
 * request frames.
 * @param {WebGLRenderer} renderer @param {() => void} fn @returns {() => void}
 */
export function onContextRestored(renderer: WebGLRenderer, fn: () => void): () => void;
/** Count one drawn frame (the render loop calls this after each draw). @param {WebGLRenderer} renderer */
export function markFrame(renderer: WebGLRenderer): void;
/**
 * Register a source of "not done yet" (a load in flight, a render requested and not drawn, async work). The
 * picture is final only while every source returns false. Returns the unregister function.
 * @param {WebGLRenderer} renderer @param {() => boolean} busy @param {string} [label] shown in whenIdle() timeouts
 * @returns {() => void}
 */
export function registerBusy(renderer: WebGLRenderer, busy: () => boolean, label?: string): () => void;
/**
 * Request `n` more frames, one per animation frame, through `requestRender`; the renderer is not idle until
 * they were all requested.
 *
 * Why this exists (S1, found with software GL): after a context restore the frames drawn while the model reloads
 * are not the final picture in the Rendered + AO path (SwiftShader: dark background until a later render; one
 * extra frame was not enough, four were), and on-demand rendering would stop with that picture on screen.
 * Ruled out: PMREM fromScene is synchronous on the WebGL path; resizing the composer; the composer being rebuilt
 * after a restore (its targets are rebuilt at the right size); shader readiness. Unconfirmed hypothesis: on the
 * restore path nothing resizes and only the model frames are drawn, whereas a first load also gets frames from
 * damping and the resize observer, which fits a SwiftShader canvas-presentation effect. Guarded by the viewer's
 * e2e/model-context-loss.spec.ts. Remove once the cause is known.
 * @param {WebGLRenderer} renderer @param {number} n @param {() => void} requestRender
 */
export function warmFrames(renderer: WebGLRenderer, n: number, requestRender: () => void): void;
/**
 * Why a renderer is not idle: the context, pending warm frames and the labels of the busy sources that say so.
 * @param {WebGLRenderer} renderer
 * @returns {{ idle: boolean, reasons: string[] }}
 */
export function idleReport(renderer: WebGLRenderer): {
    idle: boolean;
    reasons: string[];
};
/**
 * Resolve when the picture is final: `target` is a renderer from createRenderer(), or any viewer-like object with
 * `isIdle()`, a boolean `idle`, or `debugInfo().idle`. The check must hold on `stable` consecutive animation frames
 * (default 2), so a render requested between two checks is not missed.
 *
 * It never hangs: the deadline is a real timer (it fires with no animation frames too, as in a hidden tab), so it
 * rejects after `timeout` ms (default 15000) with the reasons; disposing the renderer rejects it at once; a renderer
 * that was not made by createRenderer(), or an object it cannot watch, is refused with an error. P0.3's headless
 * preview awaits this before it reads the canvas.
 * @param {WebGLRenderer | { isIdle?: () => boolean, idle?: boolean, debugInfo?: () => unknown }} target
 * @param {{ timeout?: number, stable?: number }} [opts]
 * @returns {Promise<{ frames: number, losses: number }>}
 */
export function whenIdle(target: WebGLRenderer | {
    isIdle?: () => boolean;
    idle?: boolean;
    debugInfo?: () => unknown;
}, opts?: {
    timeout?: number;
    stable?: number;
}): Promise<{
    frames: number;
    losses: number;
}>;
export function isIdle(renderer: WebGLRenderer): boolean;
export type WebGLRenderer = import("three").WebGLRenderer;
