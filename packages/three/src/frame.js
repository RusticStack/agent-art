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
export function frameObject(camera, object, opts = {}) {
  const view = opts.view ?? 'iso';
  const fit = opts.fit ?? 'box';
  if (fit !== 'box' && fit !== 'sphere') throw new Error(`frameObject: unknown fit '${fit}' (box, sphere)`);
  const box = /** @type {Box3} */ (object).isBox3 ? /** @type {Box3} */ (object) : new Box3().setFromObject(/** @type {import('three').Object3D} */ (object));
  if (box.isEmpty()) throw new Error('frameObject: the object has no geometry to frame');
  const sphere = box.getBoundingSphere(new Sphere());
  if (opts.fov !== undefined) camera.fov = opts.fov;
  if (opts.aspect !== undefined) camera.aspect = opts.aspect;
  const radius = Math.max(1e-6, sphere.radius);
  const a = angles(view);
  const off = fromSpherical({ azimuth: a.azimuth, polar: a.polar, radius: 1 });
  const dir = new Vector3(off.x, off.y, off.z);
  const fitted = fit === 'sphere' ? frameDistance(radius, camera.fov, camera.aspect || 1) : boxDistance(box, dir, camera.fov, camera.aspect || 1);
  const distance = fitted * (opts.margin ?? 1.1);
  const target = sphere.center.clone();
  const position = target.clone().addScaledVector(dir, distance);
  camera.near = distance / 200;
  camera.far = distance * 200;
  camera.position.copy(position);
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  return { target, position, distance, radius, fit };
}

/**
 * The smallest distance along `dir` (unit vector from the box centre to the camera) at which the eight corners of
 * `box` are inside a perspective frustum looking at the centre. A corner at offset c from the centre sits at depth
 * d - c.dir and must satisfy |c.right| <= depth * tan(hHalf) and |c.up| <= depth * tan(vHalf); solve for d.
 * @param {Box3} box @param {Vector3} dir @param {number} fovDeg @param {number} aspect
 */
function boxDistance(box, dir, fovDeg, aspect) {
  const tanV = Math.tan((fovDeg * Math.PI) / 360), tanH = tanV * Math.max(1e-6, aspect);
  // same basis camera.lookAt() builds: z = dir, x = up x z, y = z x x
  const up = new Vector3(0, 1, 0);
  const right = up.clone().cross(dir);
  if (right.lengthSq() < 1e-12) right.set(1, 0, 0);
  right.normalize();
  const upv = dir.clone().cross(right).normalize();
  const centre = box.getCenter(new Vector3());
  const c = new Vector3();
  let d = 1e-6;
  for (let i = 0; i < 8; i++) {
    c.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(centre);
    const along = c.dot(dir);
    d = Math.max(d, Math.abs(c.dot(right)) / tanH + along, Math.abs(c.dot(upv)) / tanV + along);
  }
  return d;
}

/** @param {FrameView} view */
function angles(view) {
  if (view === 'iso') return ISO;
  if (view === 'side') return presetAngles('right');
  if (isPreset(view)) return presetAngles(view);
  throw new Error(`frameObject: unknown view '${view}' (iso, front, back, side, right, left, top, bottom)`);
}
