/**
 * Draw the hologram surfaces under root. Only materials with userData.hologram are touched.
 * @param {import('three').Object3D} root
 * @param {{ tier?: HoloTier, strength?: number }} [opts]
 * @returns {HoloControl}
 */
export function applyHolograms(root: import("three").Object3D, opts?: {
    tier?: HoloTier;
    strength?: number;
}): HoloControl;
/** @typedef {'low' | 'medium' | 'high'} HoloTier */
/**
 * @typedef {object} HoloControl
 * @property {(seconds: number, camera?: import('three').Camera) => void} update Set the clock; billboards face the camera.
 * @property {number} meshes Meshes with a hologram surface.
 * @property {number} materials Hologram materials made.
 * @property {number} skipped Node materials left as they are.
 * @property {() => void} dispose Put the original materials back and free what applyHolograms made.
 */
export const HOLO_CONTENT: string[];
/**
 * The renderOrder of a hologram surface: after the opaque scene and after glass, water and the vista (renderOrder 0;
 * three sorts those back to front among themselves), so a hologram glows over what stands behind it.
 */
export const HOLO_RENDER_ORDER: 10;
export type HoloTier = "low" | "medium" | "high";
export type HoloControl = {
    /**
     * Set the clock; billboards face the camera.
     */
    update: (seconds: number, camera?: import("three").Camera) => void;
    /**
     * Meshes with a hologram surface.
     */
    meshes: number;
    /**
     * Hologram materials made.
     */
    materials: number;
    /**
     * Node materials left as they are.
     */
    skipped: number;
    /**
     * Put the original materials back and free what applyHolograms made.
     */
    dispose: () => void;
};
