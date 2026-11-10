// @ts-check
// Camera fitting: put a perspective camera where the whole object is in view from a named direction.
import { Box3, Sphere, Vector3 } from 'three';
import { ISO, frameDistance, fromSpherical, isPreset, presetAngles } from './views.js';

/** @typedef {'iso' | 'front' | 'back' | 'side' | 'right' | 'left' | 'top' | 'bottom'} FrameView */
/**
 * @typedef {object} FrameOptions
 * @property {FrameView} [view] Direction the camera looks from. 'iso' (default) is the three-quarter view the
 *   web viewer starts in; 'side' is an alias of 'right' (camera on +X). 'front' is the camera on +Z.
 * @property {number} [fov] Vertical field of view in degrees; sets camera.fov. Default: the camera's.
 * @property {number} [margin] Multiplier on the fitting distance. Default 1.1 (10 % air around the bounding sphere).
 * @property {number} [aspect] Default: camera.aspect.
 */

/**
 * Fit `camera` to `object`: look at the centre of its bounding box from `view`, far enough that its bounding
 * sphere fits the narrower of the two field-of-view angles. Updates near / far (distance / 200 and * 200) and
 * the projection matrix. Returns what it did so a controller can follow (OrbitControls: copy `target`, then update()).
 * @param {import('three').PerspectiveCamera} camera
 * @param {import('three').Object3D | import('three').Box3} object
 * @param {FrameOptions} [opts]
 * @returns {{ target: Vector3, position: Vector3, distance: number, radius: number }}
 */
export function frameObject(camera, object, opts = {}) {
  const view = opts.view ?? 'iso';
  const box = /** @type {Box3} */ (object).isBox3 ? /** @type {Box3} */ (object) : new Box3().setFromObject(/** @type {import('three').Object3D} */ (object));
  if (box.isEmpty()) throw new Error('frameObject: the object has no geometry to frame');
  const sphere = box.getBoundingSphere(new Sphere());
  if (opts.fov !== undefined) camera.fov = opts.fov;
  if (opts.aspect !== undefined) camera.aspect = opts.aspect;
  const radius = Math.max(1e-6, sphere.radius);
  const distance = frameDistance(radius, camera.fov, camera.aspect || 1) * (opts.margin ?? 1.1);
  const a = angles(view);
  const off = fromSpherical({ azimuth: a.azimuth, polar: a.polar, radius: distance });
  const target = sphere.center.clone();
  const position = new Vector3(target.x + off.x, target.y + off.y, target.z + off.z);
  camera.near = distance / 200;
  camera.far = distance * 200;
  camera.position.copy(position);
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  return { target, position, distance, radius };
}

/** @param {FrameView} view */
function angles(view) {
  if (view === 'iso') return ISO;
  if (view === 'side') return presetAngles('right');
  if (isPreset(view)) return presetAngles(view);
  throw new Error(`frameObject: unknown view '${view}' (iso, front, back, side, right, left, top, bottom)`);
}
