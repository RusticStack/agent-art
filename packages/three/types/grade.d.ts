/**
 * @typedef {object} Grade
 * @property {(post: Record<string, any> | string) => void} set Change the settings (the depth-of-field pass is only made by attachGrade).
 * @property {(camera?: import('three').Camera) => void} update Place the sun on screen for the shafts (call when the camera moves).
 * @property {(metres: number) => void} setFocus
 * @property {ReturnType<typeof resolvePost>} params
 * @property {() => void} detach Take the passes off the PostFX and free them.
 */
/**
 * @param {import('./postfx.js').PostFX} fx
 * @param {Record<string, any> | string} post {grade, vignette, dof:{focus, aperture, max_blur}, shafts, streaks} (see resolvePost)
 * @param {{ scene?: import('three').Scene, camera?: import('three').Camera, sunDir?: number[] }} [opts] scene + camera are needed for dof; sunDir (towards the sun) for shafts.
 * @returns {Promise<Grade>}
 */
export function attachGrade(fx: import("./postfx.js").PostFX, post: Record<string, any> | string, opts?: {
    scene?: import("three").Scene;
    camera?: import("three").Camera;
    sunDir?: number[];
}): Promise<Grade>;
export type Grade = {
    /**
     * Change the settings (the depth-of-field pass is only made by attachGrade).
     */
    set: (post: Record<string, any> | string) => void;
    /**
     * Place the sun on screen for the shafts (call when the camera moves).
     */
    update: (camera?: import("three").Camera) => void;
    setFocus: (metres: number) => void;
    params: ReturnType<typeof resolvePost>;
    /**
     * Take the passes off the PostFX and free them.
     */
    detach: () => void;
};
import { GRADE_NAMES } from './fxsim.js';
import { GRADE_PRESETS } from './fxsim.js';
import { resolvePost } from './fxsim.js';
export { GRADE_NAMES, GRADE_PRESETS, resolvePost };
