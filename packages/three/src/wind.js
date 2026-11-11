// @ts-check
// Gentle wind for Agent Art plants (package E4): sway in the vertex stage, driven by the _WIND attribute
// the exporter writes (art_model export {wind:true}): x = sway weight (0 at the base of the plant, 1 at
// its top; the shader squares it, so trunks stay stiff), y = flutter (0 trunk, 1 foliage).
//
// Optional and separate: import it from '@rusticstack/agent-art-three/wind' (it is not re-exported from the
// package index, so a viewer that never asks for wind never bundles it). No data cost when not used: a
// mesh without _WIND is skipped, and nothing changes on a material until applyWind patches it.
//
// Per instance: every InstancedMesh gets an instanced vec4 attribute _winddir (xyz = the world wind
// direction in that instance's local space, so trees turned by a scatter still bend the same way; w = a
// phase from the instance's world position, so neighbours do not move in step). A plain Mesh gets the
// same vec4 as a per-vertex constant (plain meshes sharing one geometry share one value: instance them).
//
// Two material paths, one look:
// Every swaying mesh gets a clone of its material (one clone per original, shared by the meshes that shared it),
// so a material also used by a mesh without _wind is left as it was, and the clone compiles fresh:
//  - standard materials (MeshStandardMaterial and friends, WebGLRenderer): onBeforeCompile patches the
//    vertex shader after <begin_vertex>; customProgramCacheKey keeps patched and plain programs apart;
//  - node materials (WebGLRenderer + WebGLNodesHandler, or WebGPURenderer): pass the TSL module,
//    applyWind(root, { tsl: await import('three/tsl') }); the clone's positionNode is set.
// Shadows sway too: each swaying mesh gets a customDepthMaterial / customDistanceMaterial with the same patch
// (node materials: castShadowPositionNode). Bounding spheres and boxes grow by the largest sway, so a plant at the
// edge of the screen is not culled while its top swings into view.
// Idempotent: applyWind on meshes that already sway takes them over from the earlier call (its options win; the
// earlier control lets go of them), so the shader is never patched twice.
// dispose() puts the original materials, shadow materials and geometries back.
// Falling petals / leaves are a later package (X1). Emit points for it: the vertices of the plant_blossom_*
// and plant_leaf_* materials, weighted by _WIND.x.
import { Matrix3, Matrix4, Vector3, Quaternion, InstancedBufferAttribute, BufferAttribute, BufferGeometry, MeshDepthMaterial, MeshDistanceMaterial } from 'three';

/**
 * @typedef {object} WindOptions
 * @property {number} [strength] Sway at the top of a plant, metres. Default 0.12.
 * @property {number} [flutter] Leaf flutter along the normal, metres. Default 0.025.
 * @property {number} [speed] Sway speed, radians per second. Default 1.3.
 * @property {[number, number, number]} [direction] World wind direction (normalised). Default [1, 0, 0.35].
 * @property {any} [tsl] The 'three/tsl' module: needed only when a patched material is a node material.
 */

/**
 * @typedef {object} WindControl
 * @property {(seconds: number) => void} update Set the wind clock (call once per frame with your clock time).
 * @property {(o: { strength?: number, flutter?: number, speed?: number }) => void} set Change strength / flutter / speed live (the bounds follow).
 * @property {(dir: [number, number, number]) => void} setDirection Change the world direction (rewrites _winddir).
 * @property {() => void} refresh Recompute _winddir and the bounds after instances moved (meshes added later need a new applyWind).
 * @property {number} meshes Meshes that sway (they have _WIND).
 * @property {number} materials Swaying material clones made.
 * @property {() => void} dispose Put the original materials and geometries back and free what applyWind made.
 */

const DEFAULTS = { strength: 0.12, flutter: 0.025, speed: 1.3, direction: /** @type {[number, number, number]} */ ([1, 0, 0.35]) };
const KEY = 'aa-wind-1';
/** The largest sway factor of WIND_GLSL (0.55 + 0.3 + 0.15). */
const SWAY_MAX = 1;

/** The GLSL injected after <begin_vertex> (uses the attribute normal, declared by three for every mesh material). */
export const WIND_GLSL = /* glsl */ `
{
  float aaW = _wind.x * _wind.x;
  float aaT = uAAWindTime * uAAWindSpeed + _winddir.w;
  float aaS = 0.55 + 0.3 * sin(aaT) + 0.15 * sin(aaT * 2.37 + 1.3);
  transformed += _winddir.xyz * (uAAWindStrength * aaW * aaS);
  transformed += normal * (uAAWindFlutter * _wind.y * _wind.x * sin(aaT * 6.1 + dot(position, vec3(2.1, 1.7, 2.9))));
}`;
const DECL = /* glsl */ `
attribute vec2 _wind;
attribute vec4 _winddir;
uniform float uAAWindTime;
uniform float uAAWindStrength;
uniform float uAAWindFlutter;
uniform float uAAWindSpeed;`;

/** A hash of a world position -> a phase 0..2 pi. */
const phaseOf = (/** @type {number} */ x, /** @type {number} */ z) => { const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return (s - Math.floor(s)) * Math.PI * 2; };

/** Meshes swaying now -> {release(mesh)} of the applyWind call that owns them (one owner per mesh). @type {WeakMap<any, { release: (mesh: any) => void }>} */
const OWNER = new WeakMap();

/**
 * Patch a standard material (or a depth / distance material) in place: wind after <begin_vertex>, the uniforms u, a
 * program cache key of its own. A material that is already patched is left as it is.
 * @param {any} mat @param {any} u
 */
function patch(mat, u) {
  if (mat.userData.aaWind) return mat;
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (/** @type {any} */ shader, /** @type {any} */ renderer) => {
    prev?.call(mat, shader, renderer);
    Object.assign(shader.uniforms, u);
    if (!shader.vertexShader.includes('uAAWindTime')) shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${DECL}`).replace('#include <begin_vertex>', `#include <begin_vertex>${WIND_GLSL}`);
  };
  mat.customProgramCacheKey = () => `${prevKey ? prevKey.call(mat) : ''}|${KEY}`;
  mat.userData.aaWind = true;
  return mat;
}

/**
 * Make the plants under root sway. Only meshes whose geometry has a `_wind` attribute are touched.
 * @param {import('three').Object3D} root
 * @param {WindOptions} [opts]
 * @returns {WindControl}
 */
export function applyWind(root, opts = {}) {
  const u = {
    uAAWindTime: { value: 0 }, uAAWindStrength: { value: opts.strength ?? DEFAULTS.strength },
    uAAWindFlutter: { value: opts.flutter ?? DEFAULTS.flutter }, uAAWindSpeed: { value: opts.speed ?? DEFAULTS.speed },
  };
  const dir = new Vector3(...(opts.direction ?? DEFAULTS.direction)).normalize();
  /** @type {import('three').Mesh[]} */
  const meshes = [];
  root.traverse((o) => { const m = /** @type {any} */ (o); if (m.isMesh && m.geometry?.attributes?._wind) meshes.push(m); });
  // a node material needs the TSL module: say so before anything changes
  if (!opts.tsl && meshes.some((m) => (Array.isArray(m.material) ? m.material : [m.material]).some((x) => /** @type {any} */ (x).isNodeMaterial))) throw new Error('applyWind: a node material needs the TSL module: applyWind(root, { tsl: await import("three/tsl") })');
  // meshes another applyWind owns: it lets go of them first (their original materials and geometry come back)
  for (const mesh of meshes) OWNER.get(mesh)?.release(mesh);
  /** original material -> its swaying clone (a clone: a fresh program, and a material shared with a mesh that has no _wind stays as it was) @type {Map<any, any>} */
  const clones = new Map();
  /** mesh -> {material, depth, distance} before applyWind @type {Map<any, any>} */
  const before = new Map();
  /** @type {any} */
  let tslNodes = null;
  const nodeWind = () => {
    if (tslNodes) return tslNodes;
    const t = opts.tsl;
    if (!t) throw new Error('applyWind: a node material needs the TSL module: applyWind(root, { tsl: await import("three/tsl") })');
    const n = { time: t.uniform(0), strength: t.uniform(u.uAAWindStrength.value), flutter: t.uniform(u.uAAWindFlutter.value), speed: t.uniform(u.uAAWindSpeed.value) };
    const w = t.attribute('_wind', 'vec2'), d = t.attribute('_winddir', 'vec4');
    const tt = n.time.mul(n.speed).add(d.w);
    const ww = w.x.mul(w.x);
    const s = t.sin(tt).mul(0.3).add(0.55).add(t.sin(tt.mul(2.37).add(1.3)).mul(0.15));
    const sway = d.xyz.mul(n.strength.mul(ww).mul(s));
    const flut = t.normalLocal.mul(n.flutter.mul(w.y).mul(w.x).mul(t.sin(tt.mul(6.1).add(t.dot(t.positionLocal, t.vec3(2.1, 1.7, 2.9))))));
    tslNodes = { ...n, position: t.positionLocal.add(sway).add(flut) };
    return tslNodes;
  };
  const swaying = (/** @type {any} */ mat) => {
    if (clones.has(mat)) return clones.get(mat);
    const c = mat.clone();
    c.name = mat.name;
    c.userData = { ...mat.userData };
    delete c.userData.aaWind;
    if (mat.isNodeMaterial) { const p = nodeWind().position; c.positionNode = p; if ('castShadowPositionNode' in c) c.castShadowPositionNode = p; }
    else { c.onBeforeCompile = mat.onBeforeCompile; c.customProgramCacheKey = mat.customProgramCacheKey; patch(c, u); }
    clones.set(mat, c);
    return c;
  };
  /** Shadow materials of the swaying standard meshes (one pair per applyWind; node materials sway shadows through castShadowPositionNode). */
  /** @type {any} */
  let depthMat = null;
  /** @type {any} */
  let distMat = null;
  const shadowMats = () => {
    if (!depthMat) { depthMat = patch(new MeshDepthMaterial(), u); distMat = patch(new MeshDistanceMaterial(), u); }
    return { depth: depthMat, distance: distMat };
  };
  const m4 = new Matrix4(), m3 = new Matrix3(), w4 = new Matrix4(), v = new Vector3(), pos = new Vector3(), q = new Quaternion(), sc = new Vector3();
  /** _winddir for one world matrix: the world direction in local space (unnormalised: its world image is dir) + phase. */
  const dirFor = (/** @type {Matrix4} */ W, /** @type {Float32Array} */ out, /** @type {number} */ i) => {
    m3.setFromMatrix4(W).invert();
    v.copy(dir).applyMatrix3(m3);
    pos.setFromMatrixPosition(W);
    out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z; out[i + 3] = phaseOf(pos.x, pos.z);
  };
  /** Smallest world scale of a matrix (a local sway of s metres in the world is s / scale in local units). */
  const minScale = (/** @type {Matrix4} */ W) => { W.decompose(pos, q, sc); return Math.max(1e-6, Math.min(Math.abs(sc.x), Math.abs(sc.y), Math.abs(sc.z))); };
  /** geometry -> its own bounds before growth {box, sphere} @type {Map<any, any>} */
  const bounds0 = new Map();
  // the bounds grow by the largest sway (in local units), so frustum culling keeps a plant whose top swings into view
  const grow = (/** @type {any} */ mesh) => {
    const g = mesh.geometry, im = mesh.isInstancedMesh;
    let s = Infinity;
    if (im) for (let k = 0; k < mesh.count; k++) { mesh.getMatrixAt(k, m4); w4.multiplyMatrices(mesh.matrixWorld, m4); s = Math.min(s, minScale(w4)); }
    else s = minScale(mesh.matrixWorld);
    if (!Number.isFinite(s)) s = 1;
    const margin = (u.uAAWindStrength.value * SWAY_MAX + Math.abs(u.uAAWindFlutter.value)) / s;
    const b = bounds0.get(g);
    g.boundingSphere = b.sphere.clone(); g.boundingSphere.radius += margin;
    g.boundingBox = b.box.clone().expandByScalar(margin);
    if (im) { mesh.boundingSphere = null; mesh.boundingBox = null; }
  };
  const refresh = () => {
    root.updateMatrixWorld(true);
    for (const mesh of meshes) {
      const g = mesh.geometry, im = /** @type {any} */ (mesh);
      if (im.isInstancedMesh) {
        const n = im.count, data = new Float32Array(n * 4);
        for (let k = 0; k < n; k++) { im.getMatrixAt(k, m4); w4.multiplyMatrices(mesh.matrixWorld, m4); dirFor(w4, data, k * 4); }
        g.setAttribute('_winddir', new InstancedBufferAttribute(data, 4));
      } else {
        const vc = g.attributes.position.count, one = new Float32Array(4), data = new Float32Array(vc * 4);
        dirFor(mesh.matrixWorld, one, 0);
        for (let k = 0; k < vc; k++) data.set(one, k * 4);
        g.setAttribute('_winddir', new BufferAttribute(data, 4));
      }
      grow(mesh);
    }
  };
  // each swaying mesh draws a geometry of its own that shares the original's attributes and index (no copy):
  // _winddir and the grown bounds go there, the original geometry is never changed, and the new draw state starts clean
  /** @type {Map<any, any>} */
  const geoms = new Map();
  for (const mesh of meshes) {
    const g = mesh.geometry, g2 = new BufferGeometry();
    g2.setIndex(g.index);
    for (const [name, attr] of Object.entries(g.attributes)) g2.setAttribute(name, attr);
    for (const gr of g.groups) g2.addGroup(gr.start, gr.count, gr.materialIndex);
    g2.setDrawRange(g.drawRange.start, g.drawRange.count);
    if (!g.boundingSphere) g.computeBoundingSphere();
    if (!g.boundingBox) g.computeBoundingBox();
    bounds0.set(g2, { sphere: /** @type {any} */ (g.boundingSphere).clone(), box: /** @type {any} */ (g.boundingBox).clone() });
    g2.name = g.name;
    geoms.set(mesh, g); mesh.geometry = g2;
  }
  refresh();
  /** Give one mesh back: material, shadow materials, geometry (its _winddir freed). */
  const release = (/** @type {any} */ mesh) => {
    const b = before.get(mesh);
    if (!b) return;
    mesh.material = b.material; mesh.customDepthMaterial = b.depth; mesh.customDistanceMaterial = b.distance;
    const g = geoms.get(mesh), g2 = mesh.geometry;
    mesh.geometry = g; g2.deleteAttribute('_winddir'); g2.dispose();
    if (mesh.isInstancedMesh) { mesh.boundingSphere = null; mesh.boundingBox = null; }
    before.delete(mesh); geoms.delete(mesh); bounds0.delete(g2);
    if (OWNER.get(mesh)?.release === release) OWNER.delete(mesh);
    const i = meshes.indexOf(mesh);
    if (i >= 0) meshes.splice(i, 1);
  };
  for (const mesh of meshes) {
    const mm = /** @type {any} */ (mesh);
    before.set(mesh, { material: mesh.material, depth: mm.customDepthMaterial, distance: mm.customDistanceMaterial });
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swaying) : swaying(mesh.material);
    // shadows: three draws a mesh's shadow with customDepthMaterial (customDistanceMaterial for point lights)
    if (!list.some((/** @type {any} */ x) => x.isNodeMaterial) && mm.customDepthMaterial === undefined && mm.customDistanceMaterial === undefined) {
      const s = shadowMats();
      mm.customDepthMaterial = s.depth; mm.customDistanceMaterial = s.distance;
    }
    OWNER.set(mesh, { release });
  }
  const sync = () => { if (tslNodes) { tslNodes.strength.value = u.uAAWindStrength.value; tslNodes.flutter.value = u.uAAWindFlutter.value; tslNodes.speed.value = u.uAAWindSpeed.value; } };
  const count = meshes.length;
  return {
    update(seconds) { u.uAAWindTime.value = seconds; if (tslNodes) tslNodes.time.value = seconds; },
    set(o) {
      if (o.strength !== undefined) u.uAAWindStrength.value = o.strength; if (o.flutter !== undefined) u.uAAWindFlutter.value = o.flutter; if (o.speed !== undefined) u.uAAWindSpeed.value = o.speed;
      sync();
      if (o.strength !== undefined || o.flutter !== undefined) for (const mesh of meshes) grow(mesh);
    },
    setDirection(d) { dir.set(d[0], d[1], d[2]).normalize(); refresh(); },
    refresh,
    meshes: count,
    materials: clones.size,
    dispose() {
      for (const mesh of [...meshes]) release(mesh);
      for (const c of clones.values()) c.dispose();
      depthMat?.dispose(); distMat?.dispose();
      clones.clear(); before.clear(); geoms.clear(); bounds0.clear();
    },
  };
}
