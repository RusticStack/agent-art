/**
 * The two caps for a tone mapping curve, so a plain dark chamfer lands a little above a mid-grey card and an edge
 * highlight about 1.45 x that in the picture: pass the result on to applyBroadSoftbox.
 * @param {string} [tone] "aces" | "neutral" | any other name (read as neutral)
 * @returns {{ ceiling: number, highlight: number }}
 */
export function broadCaps(tone?: string): {
    ceiling: number;
    highlight: number;
};
/**
 * @param {import('three').Object3D | import('three').Object3D[]} roots
 * @param {{ strength?: number, ceiling?: number, highlight?: number, exposure?: number }} [opts] strength = the box's radiance (linear; 0 = off). Default 8.
 *   ceiling = the most the box adds on a plain chamfer and highlight = on an edge-highlight bevel of amount 0.4 or more
 *   (the surface's whole output luminance, linear, at exposure 1; defaults 0.41 and 0.95, see broadCaps); exposure = the renderer's tone mapping exposure
 *   (default 1), so the caps hold the same picture level in every look.
 * @returns {{ materials: number, update: (camera: import('three').Camera, keyDir?: number[] | null) => void, dispose: () => void }}
 */
export function applyBroadSoftbox(roots: import("three").Object3D | import("three").Object3D[], opts?: {
    strength?: number;
    ceiling?: number;
    highlight?: number;
    exposure?: number;
}): {
    materials: number;
    update: (camera: import("three").Camera, keyDir?: number[] | null) => void;
    dispose: () => void;
};
