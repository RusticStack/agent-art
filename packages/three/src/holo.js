// @ts-check
// Holograms and screens for Agent Art set dressing (package E5). A surface whose glTF material carries
// extras.hologram (art_model material {emissive:{holo:{content, seed, scroll, flicker, billboard}}}; three's
// GLTFLoader puts it in material.userData.hologram) is drawn with a shader: generated abstract content
// (glyph rows, bars, rings, a map, arrows, a ticker band), scanlines, flicker, scroll, a fresnel edge and a
// frame, tinted by the surface's own colour, brighter than the surface around it so it reads at noon and
// carries the scene at night (bloom picks it up). Content is laid out on the surface itself: planar on its
// two largest axes, or around it when it is a cylinder (an ad column, a ticker ring).
//
// Optional and separate: import it from '@rusticstack/agent-art-three/holo' (not in the package index).
//   const holo = applyHolograms(scene, { tier: 'medium' });   // 'low' = static, 'medium', 'high' = finer content
//   each frame: holo.update(clock.getElapsedTime(), camera);  // camera: billboards turn to it
//   holo.dispose();                                           // the original materials come back
// Node materials (WebGPU) are left as they are (counted in skipped).
import { ShaderMaterial, Color, Vector3, Box3, UniformsLib, UniformsUtils, DoubleSide, NormalBlending } from 'three';

/** @typedef {'low' | 'medium' | 'high'} HoloTier */
/**
 * @typedef {object} HoloControl
 * @property {(seconds: number, camera?: import('three').Camera) => void} update Set the clock; billboards face the camera.
 * @property {number} meshes Meshes with a hologram surface.
 * @property {number} materials Hologram materials made.
 * @property {number} skipped Node materials left as they are.
 * @property {() => void} dispose Put the original materials back and free what applyHolograms made.
 */

export const HOLO_CONTENT = ['glyphs', 'bars', 'rings', 'map', 'arrow', 'ticker'];
/**
 * The renderOrder of a hologram surface: after the opaque scene and after glass, water and the vista (renderOrder 0;
 * three sorts those back to front among themselves), so a hologram glows over what stands behind it.
 */
export const HOLO_RENDER_ORDER = 10;
const VERT = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
uniform vec3 uMin; uniform vec3 uSize; uniform float uCyl; uniform vec3 uAxU; uniform vec3 uAxV;
varying vec2 vC; varying vec3 vN; varying vec3 vV; varying vec2 vUv;
void main() {
  vUv = uv;
  vec3 q = (position - uMin) / max(uSize, vec3(1e-4));
  vC = uCyl > 0.5 ? vec2(atan(position.x - (uMin.x + 0.5 * uSize.x), position.z - (uMin.z + 0.5 * uSize.z)) / 6.2832 + 0.5, q.y) : vec2(dot(q, uAxU), dot(q, uAxV));
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal); vV = -mvPosition.xyz;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const FRAG = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform vec3 uTint; uniform float uTime; uniform float uSeed; uniform float uScroll; uniform float uFlicker; uniform float uStrength;
uniform float uOpacity; uniform int uContent; uniform float uDetail; uniform vec2 uAspect; uniform sampler2D uMap; uniform float uHasMap;
varying vec2 vC; varying vec3 vN; varying vec3 vV; varying vec2 vUv;
float h1(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + uSeed * 3.17) * 43758.5453); }
float box(vec2 p, vec2 a, vec2 b) { return step(a.x, p.x) * step(a.y, p.y) * step(p.x, b.x) * step(p.y, b.y); }
void main() {
  vec2 uv = vC; float t = uTime;
  vec2 g = uv * uAspect * uDetail;
  float c = 0.0;
  if (uContent == 0 || uContent == 5) { // glyph rows / ticker: blocks in rows, each row scrolling
    float row = floor(g.y * 1.6); vec2 p = vec2(g.x * 2.0 + t * uScroll * (1.0 + mod(row, 3.0)) * 0.6, g.y * 1.6);
    vec2 cell = floor(p * vec2(1.0, 1.0)); vec2 f = fract(p);
    float on = step(0.42, h1(cell)) * step(0.25, h1(vec2(row, 7.0)));
    c = on * box(f, vec2(0.12, 0.2), vec2(0.82, 0.8));
    if (uContent == 5) c *= box(uv, vec2(-1.0, 0.3), vec2(2.0, 0.7)) * 1.2;
  } else if (uContent == 1) { // bar chart
    float i = floor(uv.x * 7.0 * uDetail), f = fract(uv.x * 7.0 * uDetail);
    float hgt = 0.2 + 0.7 * fract(h1(vec2(i, 1.0)) + 0.08 * sin(t * 0.7 + i));
    c = step(0.18, f) * step(f, 0.82) * step(uv.y, hgt) * (0.55 + 0.45 * step(hgt - 0.05, uv.y));
  } else if (uContent == 2) { // rings with a sweep
    vec2 d = (uv - 0.5) * uAspect / max(uAspect.x, uAspect.y); float r = length(d) * 2.0, a = atan(d.y, d.x);
    c = step(0.7, fract(r * 3.0 * uDetail)) * step(r, 1.0) + 0.8 * step(0.97, fract((a - t * 1.3) / 6.2832)) * step(r, 1.0);
  } else if (uContent == 3) { // map: grid, blocks, a pulsing marker
    vec2 cell = floor(g * 2.0), f = fract(g * 2.0);
    c = 0.35 * (step(0.94, f.x) + step(0.94, f.y)) + 0.6 * step(0.7, h1(cell)) * box(f, vec2(0.15), vec2(0.8));
    c += step(length((uv - vec2(0.62, 0.4)) * uAspect), 0.04 + 0.02 * sin(t * 4.0)) * 1.5;
  } else { // arrow chevrons moving along u
    float x = fract(uv.x * 3.0 - t * max(uScroll, 0.4)), y = abs(uv.y - 0.5);
    c = step(abs(x - 0.5 - y * 0.8), 0.12) * step(y, 0.3);
  }
  float edge = max(step(uv.y, 0.04) + step(0.96, uv.y), (1.0 - CYL) * (step(uv.x, 0.03) + step(0.97, uv.x)));
  float scan = 0.72 + 0.28 * sin((uv.y * 90.0 + t * 6.0));
  float fl = 1.0 - uFlicker * step(0.93, h1(vec2(floor(t * 12.0), 3.0)));
  float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
  float lit = clamp(0.16 + 0.95 * c + 0.7 * edge + 0.6 * fres, 0.0, 1.6) * scan * fl;
  vec3 tint = uHasMap > 0.5 ? texture2D(uMap, vUv).rgb * uTint : uTint;
  gl_FragColor = vec4(tint * lit * uStrength, clamp(uOpacity * (0.35 + 0.75 * lit), 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

/**
 * Draw the hologram surfaces under root. Only materials with userData.hologram are touched.
 * @param {import('three').Object3D} root
 * @param {{ tier?: HoloTier, strength?: number }} [opts]
 * @returns {HoloControl}
 */
export function applyHolograms(root, opts = {}) {
  const tier = opts.tier ?? 'medium';
  /** @type {Map<any, { material: any }>} */
  const before = new Map();
  /** @type {any[]} */
  const made = [];
  /** @type {{ mesh: any, q: import('three').Quaternion }[]} */
  const boards = [];
  /** @type {Map<any, number>} */
  const renders = new Map();
  let skipped = 0;
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const mesh = /** @type {any} */ (o);
    if (!mesh.isMesh) return;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (!list.some((/** @type {any} */ m) => m?.userData?.hologram)) return;
    if (list.some((/** @type {any} */ m) => m.isNodeMaterial)) { skipped++; return; }
    before.set(mesh, { material: mesh.material });
    const g = mesh.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = /** @type {Box3} */ (g.boundingBox), size = bb.getSize(new Vector3());
    const ax = [size.x, size.y, size.z], order = [0, 1, 2].sort((a, b) => ax[b] - ax[a]);
    const cyl = Math.abs(size.x - size.z) < 0.25 * Math.max(size.x, size.z) && Math.min(size.x, size.z) > 0.3 * size.y;
    const unit = (/** @type {number} */ k) => new Vector3(k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0);
    // u along the larger horizontal-ish axis, v up when y is one of the two
    const [a, b] = order[1] === 1 ? [order[0], 1] : order[0] === 1 ? [order[1], 1] : [order[0], order[1]];
    const aspect = cyl ? [Math.PI * size.x, size.y] : [ax[a], ax[b]];
    const mats = list.map((/** @type {any} */ m) => {
      const hd = m.userData?.hologram;
      if (!hd) return m;
      const content = Math.max(0, HOLO_CONTENT.indexOf(hd.content ?? 'glyphs'));
      const map = m.map ?? m.emissiveMap ?? null, tint = (m.color ?? new Color(1, 1, 1)).clone();
      const s = Math.max(aspect[0], aspect[1]) || 1;
      const mat = new ShaderMaterial({
        uniforms: UniformsUtils.merge([UniformsLib.fog, {
          uTint: { value: tint }, uMap: { value: map }, uHasMap: { value: map ? 1 : 0 }, uTime: { value: 0 }, uSeed: { value: hd.seed ?? 1 },
          uScroll: { value: tier === 'low' ? 0 : (hd.scroll ?? 0) + (content === 5 ? 0.4 : 0) }, uFlicker: { value: tier === 'low' ? 0 : hd.flicker ?? 0.08 },
          uStrength: { value: (opts.strength ?? 1) * Math.max(1.4, m.emissiveIntensity ?? 1) }, uOpacity: { value: m.opacity ?? 0.7 },
          uContent: { value: content }, uDetail: { value: tier === 'high' ? 1.5 : 1 }, uAspect: { value: [aspect[0] / s * 4, aspect[1] / s * 4] },
          uMin: { value: bb.min.clone() }, uSize: { value: size.clone() }, uCyl: { value: cyl ? 1 : 0 }, uAxU: { value: unit(a) }, uAxV: { value: unit(b) },
        }]),
        vertexShader: VERT, fragmentShader: `#define CYL ${cyl ? '1.0' : '0.0'}
${FRAG}`,
        transparent: true, depthWrite: false, side: DoubleSide, blending: NormalBlending, fog: true,
      });
      mat.name = `${m.name}_holo`;
      mat.userData = { ...m.userData };
      made.push(mat);
      return mat;
    });
    mesh.material = Array.isArray(mesh.material) ? mats : mats[0];
    // drawn after the opaque scene and after other see-through surfaces (glass, water, the vista's haze cards): a
    // hologram glows over what is behind it; restored on dispose
    renders.set(mesh, mesh.renderOrder);
    mesh.renderOrder = Math.max(mesh.renderOrder, HOLO_RENDER_ORDER);
    if (list.length === 1 && list[0].userData.hologram.billboard) boards.push({ mesh, q: mesh.quaternion.clone() });
  });
  const w = new Vector3(), c = new Vector3();
  return {
    update(seconds, camera) {
      // (a clock that is not a finite number keeps the last frame: NaN would blank every shader)
      if (Number.isFinite(seconds)) for (const m of made) m.uniforms.uTime.value = tier === 'low' ? 0 : seconds;
      if (!camera) return;
      camera.getWorldPosition(w);
      if (!(Number.isFinite(w.x) && Number.isFinite(w.y) && Number.isFinite(w.z))) return;
      for (const { mesh } of boards) {
        // the camera in the board's parent frame: the yaw is a local rotation, so a rotated parent is undone first
        c.copy(w);
        if (mesh.parent) { mesh.parent.updateWorldMatrix(true, false); mesh.parent.worldToLocal(c); }
        const dx = c.x - mesh.position.x, dz = c.z - mesh.position.z;
        if (dx * dx + dz * dz > 1e-12 && Number.isFinite(dx) && Number.isFinite(dz)) mesh.rotation.set(0, Math.atan2(dx, dz), 0);
      }
    },
    meshes: before.size,
    materials: made.length,
    skipped,
    dispose() {
      for (const [mesh, b] of before) mesh.material = b.material;
      for (const { mesh, q } of boards) mesh.quaternion.copy(q);
      for (const [mesh, ro] of renders) mesh.renderOrder = ro;
      renders.clear();
      for (const m of made) m.dispose();
      before.clear(); made.length = 0; boards.length = 0;
    },
  };
}
