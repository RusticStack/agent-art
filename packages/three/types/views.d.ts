/**
 * @param {ViewPreset} name
 * @returns {{ azimuth: number, polar: number }}
 */
export function presetAngles(name: ViewPreset): {
    azimuth: number;
    polar: number;
};
/** @param {ViewPreset} name @returns {ViewPreset} */
export function opposite(name: ViewPreset): ViewPreset;
/** Wrap an angle to (-pi, pi]. @param {number} a */
export function wrapPi(a: number): number;
/**
 * Interpolate two sphericals; azimuth goes the short way round. t = 0 gives a, t = 1 gives b exactly.
 * @param {Spherical} a @param {Spherical} b @param {number} t @returns {Spherical}
 */
export function lerpSpherical(a: Spherical, b: Spherical, t: number): Spherical;
/**
 * Camera distance that fits a bounding sphere of `radius` in a perspective view (vertical fov in degrees).
 * @param {number} radius @param {number} fovDeg @param {number} aspect
 */
export function frameDistance(radius: number, fovDeg: number, aspect: number): number;
/** @param {Vec3} off @returns {Spherical} */
export function toSpherical(off: Vec3): Spherical;
/** @param {Spherical} s @returns {Vec3} */
export function fromSpherical(s: Spherical): Vec3;
/** @typedef {'front' | 'back' | 'right' | 'left' | 'top' | 'bottom'} ViewPreset */
/** @typedef {{ azimuth: number, polar: number, radius: number }} Spherical */
/** @typedef {{ x: number, y: number, z: number }} Vec3 */
/** @type {readonly ViewPreset[]} */
export const VIEW_PRESETS: readonly ViewPreset[];
/** OrbitControls cannot sit exactly on a pole, and neither can lookAt() with a +Y up vector. */
export const POLE: 0.001;
export function isPreset(v: string): v is ViewPreset;
/**
 * The direction frameObject() uses for view 'iso': the three-quarter view the web viewer starts in
 * (camera offset 0.9, 0.6, 1.1 from the model centre), as a Spherical angle pair.
 */
export const ISO: Readonly<{
    azimuth: number;
    polar: number;
}>;
export function easeInOut(t: number): number;
export type ViewPreset = "front" | "back" | "right" | "left" | "top" | "bottom";
export type Spherical = {
    azimuth: number;
    polar: number;
    radius: number;
};
export type Vec3 = {
    x: number;
    y: number;
    z: number;
};
