// @ts-check
// Paving without flicker (package E3): the pattern strips of an Agent Art paving (border, bands, accent line, joints) lie a few
// millimetres above the slab. In a 24-bit depth buffer with a near plane at 0.1 m one depth step is about 6 mm at 100 m and
// 24 mm at 200 m, so a 6 mm step flickers at distance. The exporter marks those materials (glTF extras.pave, GLTFLoader puts it in
// userData.pave); applyPaving gives each of them a polygon offset toward the camera, so the strips win the depth test at any
// distance without moving a vertex. The mark is a level: 1 = the slab (it wins over the surface it lies on), 2 = a pattern strip
// (it wins over the slab); the offset is level x units steps.
//
// Optional and separate: import it from '@rusticstack/agent-art-three/paving' (it is not re-exported from the package index).
// Only materials with a userData.pave level (1, 2 or true = 2) are touched, and only their polygonOffset fields: dispose() puts the old values
// back. Idempotent (a second call on the same root changes nothing, and the offsets come back when the last control is disposed). A material shared with other meshes is changed for all of
// them: that is the point, the strips and the slab are different materials.

/** Original polygon offset of every marked material, and how many controls hold it: the first dispose of the last holder restores it. */
const HELD = new WeakMap();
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
export function applyPaving(root, opts = {}) {
  const factor = Number.isFinite(opts.factor) ? /** @type {number} */ (opts.factor) : 0;
  const units = Number.isFinite(opts.units) ? /** @type {number} */ (opts.units) : -2;
  /** @type {Set<any>} */
  const mine = new Set();
  let meshes = 0;
  root.traverse((/** @type {any} */ o) => {
    if (!o.isMesh && !o.isInstancedMesh) return;
    let used = false;
    for (const mat of Array.isArray(o.material) ? o.material : [o.material]) {
      const lv = mat?.userData?.pave === true ? 2 : mat?.userData?.pave;
      if (lv !== 1 && lv !== 2) continue;
      used = true;
      if (!mine.has(mat)) {
        mine.add(mat);
        const h = HELD.get(mat);
        if (h) h.n++; else HELD.set(mat, { n: 1, on: mat.polygonOffset, factor: mat.polygonOffsetFactor, units: mat.polygonOffsetUnits });
        mat.polygonOffset = true; mat.polygonOffsetFactor = factor * lv || 0; mat.polygonOffsetUnits = units * lv;
        mat.needsUpdate = true;
      }
    }
    if (used) meshes++;
  });
  return {
    materials: mine.size,
    meshes,
    dispose() {
      for (const mat of mine) {
        const h = HELD.get(mat);
        if (!h || --h.n > 0) continue;
        mat.polygonOffset = h.on; mat.polygonOffsetFactor = h.factor; mat.polygonOffsetUnits = h.units; mat.needsUpdate = true;
        HELD.delete(mat);
      }
      mine.clear();
    },
  };
}
