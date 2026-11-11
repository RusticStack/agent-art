/** @typedef {'iso' | 'front' | 'back' | 'side' | 'right' | 'left' | 'top' | 'bottom'} FrameView */
/**
 * @typedef {object} FrameOptions
 * @property {FrameView} [view] Direction the camera looks from. 'iso' (default) is the three-quarter view the
 *   web viewer starts in; 'side' is an alias of 'right' (camera on +X). 'front' is the camera on +Z.
 * @property {number} [fov] Vertical field of view in degrees; sets camera.fov. Default: the camera's.
 * @property {number} [margin] Multiplier on the fitting distance. Default 1.1 (10 % air around the fitted extent).
 * @property {number} [aspect] Default: camera.aspect.
 * @property {'box' | 'sphere'} [fit] 'box' (default): the nearest distance at which all eight corners of the bounding box
 *   are inside the frustum from this view, so a long or flat asset fills the frame. 'sphere': the bounding sphere fits the
 *   narrower field-of-view angle, which is view independent but leaves a long asset at roughly half the frame width.
 */
/**
 * Fit `camera` to `object`: look at the centre of its bounding box from `view`, far enough that it is in view (see
 * `fit`). Updates near / far (distance / 200 and * 200) and the projection matrix. Returns what it did so a
 * controller can follow (OrbitControls: copy `target`, then update()).
 * @param {import('three').PerspectiveCamera} camera
 * @param {import('three').Object3D | import('three').Box3} object
 * @param {FrameOptions} [opts]
 * @returns {{ target: Vector3, position: Vector3, distance: number, radius: number, fit: 'box' | 'sphere' }} `radius` is the bounding sphere radius.
 */
export function frameObject(camera: import("three").PerspectiveCamera, object: import("three").Object3D | import("three").Box3, opts?: FrameOptions): {
    target: Vector3;
    position: Vector3;
    distance: number;
    radius: number;
    fit: "box" | "sphere";
};
export type FrameView = "iso" | "front" | "back" | "side" | "right" | "left" | "top" | "bottom";
export type FrameOptions = {
    /**
     * Direction the camera looks from. 'iso' (default) is the three-quarter view the
     * web viewer starts in; 'side' is an alias of 'right' (camera on +X). 'front' is the camera on +Z.
     */
    view?: FrameView | undefined;
    /**
     * Vertical field of view in degrees; sets camera.fov. Default: the camera's.
     */
    fov?: number | undefined;
    /**
     * Multiplier on the fitting distance. Default 1.1 (10 % air around the fitted extent).
     */
    margin?: number | undefined;
    /**
     * Default: camera.aspect.
     */
    aspect?: number | undefined;
    /**
     * 'box' (default): the nearest distance at which all eight corners of the bounding box
     * are inside the frustum from this view, so a long or flat asset fills the frame. 'sphere': the bounding sphere fits the
     * narrower field-of-view angle, which is view independent but leaves a long asset at roughly half the frame width.
     */
    fit?: "box" | "sphere" | undefined;
};
import { Vector3 } from 'three';
