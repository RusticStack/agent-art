/**
 * Track a renderer: context events on its canvas, counters, subscribers. Called by createRenderer().
 * @param {WebGLRenderer} renderer
 * @param {{ clearColor?: number, clearAlpha?: number }} [opts]
 * @returns {RendererState}
 */
export function attachRenderer(renderer: WebGLRenderer, opts?: {
    clearColor?: number;
    clearAlpha?: number;
}): RendererState;
/**
 * Stop tracking (renderer disposed): remove the listeners and subscribers, tell whoever waits on it.
 * @param {WebGLRenderer} renderer
 */
export function detachRenderer(renderer: WebGLRenderer): void;
export function peekState(renderer: WebGLRenderer): RendererState | undefined;
export type WebGLRenderer = import("three").WebGLRenderer;
export type RendererState = {
    /**
     * The browser took the WebGL context away and has not given it back.
     */
    lost: boolean;
    /**
     * How many times that happened.
     */
    losses: number;
    /**
     * Frames reported with markFrame().
     */
    frames: number;
    /**
     * Warm frames still to request.
     */
    warm: number;
    disposed: boolean;
    /**
     * Clear colour to put back after a restore.
     */
    clear: {
        color: number;
        alpha: number;
    };
    onLost: Set<() => void>;
    onRestored: Set<() => void>;
    busy: Set<{
        fn: () => boolean;
        label: string;
    }>;
    /**
     * Called once when the renderer is disposed (whenIdle waiters reject, loads give up).
     */
    onDispose: Set<() => void>;
    /**
     * The mounted WebGLNodesHandler, if any.
     */
    nodesHandler: object | null;
    /**
     * Remove the canvas listeners.
     */
    detach: () => void;
};
