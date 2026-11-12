/**
 * @typedef {object} PavingOptions
 * @property {number} [factor] polygonOffsetFactor (scales with the slope of the face; 0 by default: the slope term pulled the strips over anything a few centimetres above them on oblique views). Default 0.
 * @property {number} [units] polygonOffsetUnits per level (smallest resolvable depth steps toward the camera; level 1 gets this, level 2 twice: kept small, because it also pulls the strips over anything lying only a few centimetres above them at distance). Default -2.
 */
/**
 * @typedef {object} PavingControl
 * @property {() => void} dispose Put the original polygon offsets back.
 * @property {number} materials Materials marked as paving that were changed.
 * @property {number} meshes Meshes that use one.
 */
/**
 * Give the paving materials under root a polygon offset. Only materials with a userData.pave level are touched.
 * @param {import('three').Object3D} root
 * @param {PavingOptions} [opts]
 * @returns {PavingControl}
 */
export function applyPaving(root: import("three").Object3D, opts?: PavingOptions): PavingControl;
export type PavingOptions = {
    /**
     * polygonOffsetFactor (scales with the slope of the face; 0 by default: the slope term pulled the strips over anything a few centimetres above them on oblique views). Default 0.
     */
    factor?: number | undefined;
    /**
     * polygonOffsetUnits per level (smallest resolvable depth steps toward the camera; level 1 gets this, level 2 twice: kept small, because it also pulls the strips over anything lying only a few centimetres above them at distance). Default -2.
     */
    units?: number | undefined;
};
export type PavingControl = {
    /**
     * Put the original polygon offsets back.
     */
    dispose: () => void;
    /**
     * Materials marked as paving that were changed.
     */
    materials: number;
    /**
     * Meshes that use one.
     */
    meshes: number;
};
