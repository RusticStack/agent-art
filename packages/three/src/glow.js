// @ts-check
// X13: emissive pools. A small emissive lamp or screen lights what is near it: one bounded point light per emissive
// group (the emissive triangles of a mesh, clustered by distance), in the emissive colour, placed just in front of the
// group along its normal, reaching a few times the group's size. Cheap: no shadows, at most `max` lights (the
// brightest first), a fixed count per call. A material with extras.glow_light false (emissive:{glow_light:false} in
// Agent Art) is left out.
//   const glow = createGlowLights(model, { max: 6 });   // adds glow.group under the model
//   glow.dispose();
// The headless preview and createInterior({ glow: true }) use it.
import { Color, Group, PointLight, Vector3 } from 'three';

/**
 * @typedef {object} GlowOptions
 * @property {number} [max] Lights at most (brightest first). Default 6.
 * @property {number} [strength] Scales every light. Default 1.
 * @property {number} [reach] Range in group sizes. Default 6 (at least 0.35 m).
 * @property {number} [cluster] Emissive triangles closer than this (metres) are one group. Default 0.25.
 */
/**
 * @typedef {object} GlowGroup
 * @property {Vector3} at Light position (world).
 * @property {Color} color Linear emissive colour (normalised to its brightest channel).
 * @property {number} power Emissive strength x area (m^2).
 * @property {number} size Group size (m).
 */

/** Emissive radiance of a material (linear colour x intensity), or null. @param {any} m */
function emission(m) {
  if (!m || m.userData?.glow_light === false || !m.emissive) return null;
  const k = m.emissiveIntensity ?? 1, c = m.emissive;
  const peak = Math.max(c.r, c.g, c.b) * k;
  return peak > 0.05 ? { color: new Color(c.r, c.g, c.b), peak } : null;
}

/**
 * Find the emissive groups under root (world space).
 * @param {import('three').Object3D} root @param {number} [cluster] @returns {GlowGroup[]}
 */
export function glowGroups(root, cluster = 0.25) {
  /** @type {{ sum: Vector3, n: Vector3, w: number, area: number, peak: number, color: Color, min: Vector3, max: Vector3 }[]} */
  const out = [];
  root.updateWorldMatrix(true, true);
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), ab = new Vector3(), ac = new Vector3(), cen = new Vector3(), nrm = new Vector3();
  root.traverse((o) => {
    const mesh = /** @type {any} */ (o);
    if (!mesh.isMesh || mesh.isInstancedMesh || mesh.userData.helper || !mesh.geometry) return;
    const mats = /** @type {any[]} */ ([]).concat(mesh.material ?? []);
    const g = mesh.geometry, pos = g.getAttribute('position'), idx = g.index;
    if (!pos) return;
    const groups = Array.isArray(mesh.material) && g.groups.length ? g.groups : [{ start: 0, count: idx ? idx.count : pos.count, materialIndex: 0 }];
    for (const gr of groups) {
      const e = emission(mats[gr.materialIndex ?? 0]);
      if (!e) continue;
      const end = Math.min(gr.start + gr.count, idx ? idx.count : pos.count);
      for (let i = gr.start; i + 2 < end; i += 3) {
        const at = (/** @type {number} */ k, /** @type {Vector3} */ v) => v.fromBufferAttribute(pos, idx ? idx.getX(k) : k).applyMatrix4(mesh.matrixWorld);
        at(i, a); at(i + 1, b); at(i + 2, c);
        nrm.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
        const area = nrm.length() / 2;
        if (!(area > 0)) continue;
        nrm.normalize();
        cen.copy(a).add(b).add(c).multiplyScalar(1 / 3);
        let best = null;
        for (const q of out) if (q.color.equals(e.color) && cen.distanceTo(q.sum.clone().divideScalar(q.w)) < cluster) { best = q; break; }
        if (!best) { best = { sum: new Vector3(), n: new Vector3(), w: 0, area: 0, peak: e.peak, color: e.color, min: cen.clone(), max: cen.clone() }; out.push(best); }
        best.sum.addScaledVector(cen, area); best.n.addScaledVector(nrm, area); best.w += area; best.area += area;
        best.min.min(a).min(b).min(c); best.max.max(a).max(b).max(c);
      }
    }
  });
  return out.map((q) => {
    const centre = q.sum.divideScalar(q.w), size = Math.max(0.02, q.max.clone().sub(q.min).length());
    // a closed lamp box faces every way (normals cancel): the light sits at its centre; a panel's light sits in front
    const n = q.n.length() > 0.3 * q.w ? q.n.normalize() : new Vector3();
    const col = q.color.clone().multiplyScalar(1 / Math.max(1e-6, q.color.r, q.color.g, q.color.b));
    // a box's faces count once: a lamp emits from the side it shows (about a third of a closed box's area)
    const area = n.lengthSq() > 0 ? q.area : q.area / 3;
    return { at: centre.addScaledVector(n, Math.min(0.1, size * 0.3)), color: col, power: q.peak * area, size };
  }).sort((x, y) => y.power - x.power);
}

/**
 * @typedef {object} GlowLights
 * @property {Group} group @property {PointLight[]} lights @property {GlowGroup[]} groups Every group found.
 * @property {() => { groups: number, lights: number }} info
 * @property {() => void} dispose
 */
/**
 * Add one bounded point light per emissive group (brightest first, at most max).
 * @param {import('three').Object3D} root @param {GlowOptions} [opts] @returns {GlowLights}
 */
export function createGlowLights(root, opts = {}) {
  const groups = glowGroups(root, opts.cluster ?? 0.25);
  const group = new Group();
  group.name = 'glow_lights'; group.userData.helper = true;
  const max = Math.max(0, Math.round(opts.max ?? 6)), k = opts.strength ?? 1, reach = opts.reach ?? 6;
  const lights = groups.slice(0, max).map((q, i) => {
    const range = Math.max(0.35, reach * q.size);
    // irradiance at distance d ~ power / d^2 (a small panel of that radiance and area), lifted so a lamp reads; the
    // nearest lit surface (about a group size away) gets at most 3 (the hot-spot cap the light rigs use)
    const I = Math.min(4 * q.power * k, 3 * Math.max(0.05, q.size) ** 2 * 4);
    const L = new PointLight(q.color, I, range, 2);
    L.name = `glow_${i}`; L.position.copy(q.at); L.userData.helper = true;
    group.add(L);
    return L;
  });
  // world positions under root: the group undoes root's own transform (it moves with root between scenes)
  root.updateWorldMatrix(true, false);
  group.matrixAutoUpdate = false; group.matrix.copy(root.matrixWorld).invert();
  root.add(group);
  return {
    group, lights, groups,
    info: () => ({ groups: groups.length, lights: lights.length }),
    dispose() { group.removeFromParent(); for (const L of lights) L.dispose(); },
  };
}
