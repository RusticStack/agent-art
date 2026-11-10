// @ts-check
// Camera view maths, pure (no three import): spherical coordinates around an orbit target, named view
// presets and the distance that fits a bounding sphere. Used by frameObject() and by the web viewer's view
// presets. Azimuth = atan2(x, z) of the camera offset (0 = front, +Z), polar from +Y.

/** @typedef {'front' | 'back' | 'right' | 'left' | 'top' | 'bottom'} ViewPreset */
/** @typedef {{ azimuth: number, polar: number, radius: number }} Spherical */
/** @typedef {{ x: number, y: number, z: number }} Vec3 */

/** @type {readonly ViewPreset[]} */
export const VIEW_PRESETS = ['front', 'back', 'right', 'left', 'top', 'bottom'];
/** OrbitControls cannot sit exactly on a pole, and neither can lookAt() with a +Y up vector. */
export const POLE = 0.001;
/** @param {string} v @returns {v is ViewPreset} */
export const isPreset = (v) => /** @type {readonly string[]} */ (VIEW_PRESETS).includes(v);

/**
 * @param {ViewPreset} name
 * @returns {{ azimuth: number, polar: number }}
 */
export function presetAngles(name) {
  switch (name) {
    case 'front': return { azimuth: 0, polar: Math.PI / 2 };
    case 'back': return { azimuth: Math.PI, polar: Math.PI / 2 };
    case 'right': return { azimuth: Math.PI / 2, polar: Math.PI / 2 };
    case 'left': return { azimuth: -Math.PI / 2, polar: Math.PI / 2 };
    case 'top': return { azimuth: 0, polar: POLE };
    case 'bottom': return { azimuth: 0, polar: Math.PI - POLE };
  }
}

/**
 * The direction frameObject() uses for view 'iso': the three-quarter view the web viewer starts in
 * (camera offset 0.9, 0.6, 1.1 from the model centre), as a Spherical angle pair.
 */
export const ISO = Object.freeze(toSphericalUnit({ x: 0.9, y: 0.6, z: 1.1 }));

/** @param {ViewPreset} name @returns {ViewPreset} */
export function opposite(name) {
  /** @type {Record<ViewPreset, ViewPreset>} */
  const o = { front: 'back', back: 'front', right: 'left', left: 'right', top: 'bottom', bottom: 'top' };
  return o[name];
}

/** Wrap an angle to (-pi, pi]. @param {number} a */
export function wrapPi(a) {
  const t = ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  return t === -Math.PI ? Math.PI : t;
}

/**
 * Interpolate two sphericals; azimuth goes the short way round. t = 0 gives a, t = 1 gives b exactly.
 * @param {Spherical} a @param {Spherical} b @param {number} t @returns {Spherical}
 */
export function lerpSpherical(a, b, t) {
  if (t <= 0) return { ...a };
  if (t >= 1) return { ...b };
  const d = wrapPi(b.azimuth - a.azimuth);
  return { azimuth: wrapPi(a.azimuth + d * t), polar: a.polar + (b.polar - a.polar) * t, radius: a.radius + (b.radius - a.radius) * t };
}

/**
 * Camera distance that fits a bounding sphere of `radius` in a perspective view (vertical fov in degrees).
 * @param {number} radius @param {number} fovDeg @param {number} aspect
 */
export function frameDistance(radius, fovDeg, aspect) {
  const vHalf = (fovDeg * Math.PI) / 360;
  const hHalf = Math.atan(Math.tan(vHalf) * Math.max(1e-6, aspect));
  return radius / Math.sin(Math.max(1e-6, Math.min(vHalf, hHalf)));
}

/** @param {Vec3} off @returns {Spherical} */
export function toSpherical(off) {
  const r = Math.hypot(off.x, off.y, off.z) || 1;
  return { azimuth: Math.atan2(off.x, off.z), polar: Math.acos(Math.max(-1, Math.min(1, off.y / r))), radius: r };
}
/** @param {Spherical} s @returns {Vec3} */
export function fromSpherical(s) {
  const sp = Math.sin(s.polar);
  return { x: s.radius * sp * Math.sin(s.azimuth), y: s.radius * Math.cos(s.polar), z: s.radius * sp * Math.cos(s.azimuth) };
}
/** @param {Vec3} off @returns {{ azimuth: number, polar: number }} */
function toSphericalUnit(off) {
  const s = toSpherical(off);
  return { azimuth: s.azimuth, polar: s.polar };
}

/** Ease for a 200 ms camera move. @param {number} t */
export const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
