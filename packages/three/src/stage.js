// @ts-check
// Presentation stages (RL1): the set a model stands on or in front of, and extra named lights, the same ones Agent
// Art's preview draws for preview {set, light} and look:"showroom" | "bay". Separate from the package index (import
// '@rusticstack/agent-art-three/stage'); nothing of it is in the viewers.
//
//   const set = createSet('hangar_floor', { bounds: new Box3().setFromObject(ship) });   // or resolveSet({kind, ..})
//   scene.add(set.group);                       // floor, markings, contact pool; never part of the model's bounds
//   const rig = createLightRig([{ name: 'kicker', azimuth: 110, elevation: 12, intensity: 0.9 }], { bounds });
//   scene.add(rig.group); ... set.dispose(); rig.dispose();
//
// A set is built from plain data (stagepresets.js): every texture is generated here (DataTexture, no canvas, no
// network), deterministic, sized in metres. The floor's panel texture tiles; markings sit on a second plane above it.
import {
  Box3, BoxGeometry, BufferAttribute, Color, DataTexture, DirectionalLight, DoubleSide, Group, LatheGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh,
  MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, PlaneGeometry, PointLight, Raycaster, RepeatWrapping, RGBAFormat, SphereGeometry, SpotLight, SRGBColorSpace, Triangle, Vector2, Vector3,
} from 'three';
import { resolveSet, resolveLights, defaultMarkings, dirOf, SET_KINDS, LOOK_STAGES, resolvePresentation } from './stagepresets.js';
import { createStudio } from './studio.js';

export { resolveSet, resolveLights, SET_KINDS, LOOK_STAGES, resolvePresentation };

/** @param {string} h @returns {number[]} */
const rgb = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
/** Integer hash -> 0..1. @param {number} a @param {number} b @param {number} c */
const hash = (a, b, c) => { let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

/** @param {Uint8Array} data @param {number} W @param {number} H @param {boolean} [srgb] */
function texture(data, W, H, srgb = true) {
  const t = new DataTexture(data, W, H, RGBAFormat);
  if (srgb) t.colorSpace = SRGBColorSpace;
  t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/**
 * The tiling floor texture: 2 x 2 panels with slightly different tones, dark seams, corner bolts and faint grime.
 * @param {import('./stagepresets.js').SetParams} p @param {number} N texels per tile side
 */
function panelTexture(p, N = 256) {
  const base = rgb(p.color), s0 = rgb(p.seam), sk = p.seams ?? 1, seam = s0.map((v, k) => base[k] + (v - base[k]) * sk), d = new Uint8Array(N * N * 4), half = N / 2, sw = Math.max(1, Math.round(N / 160));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const px = Math.floor(x / half), py = Math.floor(y / half), lx = x % half, ly = y % half;
    let k = 1 + (hash(px, py, 7) - 0.5) * 0.12;
    k *= 1 + (hash(x >> 3, y >> 3, 3) - 0.5) * 0.05 + (hash(x, y, 5) - 0.5) * 0.03;   // grime and grain
    const edge = Math.min(lx, ly, half - 1 - lx, half - 1 - ly);
    let c = base.map((v) => v * k);
    if (edge < sw) c = seam;
    else if (edge < sw + 2) c = c.map((v) => v * (1 - 0.1 * sk));
    const bx = Math.min(lx, half - 1 - lx), by = Math.min(ly, half - 1 - ly);
    if (Math.hypot(bx - N * 0.03, by - N * 0.03) < N * 0.008) c = c.map((v) => v * 0.7);
    d.set([...c.map((v) => Math.max(0, Math.min(255, Math.round(v)))), 255], (y * N + x) * 4);
  }
  return texture(d, N, N);
}

/** Distance from point p to segment a-b (2D). @param {number[]} p @param {number[]} a @param {number[]} b */
const segDist = (p, a, b) => { const ex = b[0] - a[0], ez = b[1] - a[1], l = ex * ex + ez * ez, t = l > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / l)) : 0; return Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ez * t); };

/**
 * Markings painted into one RGBA texture over the square [-E, E]^2 (metres, around the footprint centre).
 * @param {any[]} marks Resolved markings (stagepresets.js Marking). @param {number} E @param {number} N
 */
function markingTexture(marks, E, N = 1024) {
  const d = new Uint8Array(N * N * 4), m = (2 * E) / N;
  for (const mk of marks) {
    if (mk.kind === 'text') continue;   // X3: letters arrive as line strokes (the preview expands them)
    const c = rgb(mk.color ?? '#c9a640'), c2 = rgb(mk.color2 ?? '#1b1c1e'), w = (mk.w ?? 0.12) / 2;
    const at = mk.at ?? [0, 0], sz = mk.size ?? [1, 1];
    // the texel box the marking touches
    let x0 = 0, x1 = N - 1, y0 = 0, y1 = N - 1;
    const box = (/** @type {number} */ ax, /** @type {number} */ az, /** @type {number} */ bx, /** @type {number} */ bz) => { x0 = Math.max(0, Math.floor((Math.min(ax, bx) + E) / m) - 2); x1 = Math.min(N - 1, Math.ceil((Math.max(ax, bx) + E) / m) + 2); y0 = Math.max(0, Math.floor((Math.min(az, bz) + E) / m) - 2); y1 = Math.min(N - 1, Math.ceil((Math.max(az, bz) + E) / m) + 2); };
    if (mk.kind === 'line') box(mk.from[0] - w, mk.from[1] - w, mk.to[0] + w, mk.to[1] + w);
    else if (mk.kind === 'ring' || mk.r !== undefined) box(at[0] - mk.r - w, at[1] - mk.r - w, at[0] + mk.r + w, at[1] + mk.r + w);
    else box(at[0] - sz[0] / 2 - w, at[1] - sz[1] / 2 - w, at[0] + sz[0] / 2 + w, at[1] + sz[1] / 2 + w);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const p = [-E + (x + 0.5) * m, -E + (y + 0.5) * m];
      let cover = 0, col = c;
      if (mk.kind === 'line') cover = w + m / 2 - segDist(p, mk.from, mk.to);
      else if (mk.kind === 'ring') cover = w + m / 2 - Math.abs(Math.hypot(p[0] - at[0], p[1] - at[1]) - mk.r);
      else if (mk.kind === 'pad') {   // X3: filled; outlined in color2
        const e = mk.r !== undefined ? Math.hypot(p[0] - at[0], p[1] - at[1]) - mk.r : Math.max(Math.abs(p[0] - at[0]) - sz[0] / 2, Math.abs(p[1] - at[1]) - sz[1] / 2);
        cover = m / 2 - e; if (mk.color2 && e > -2 * w) col = c2;
      }
      else {
        const dx = Math.abs(p[0] - at[0]) - sz[0] / 2, dz = Math.abs(p[1] - at[1]) - sz[1] / 2;
        if (mk.kind === 'box') cover = w + m / 2 - Math.abs(Math.max(dx, dz) > 0 ? Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) : Math.max(dx, dz));
        else { cover = m / 2 - Math.max(dx, dz); const s = Math.max(sz[1], 0.05) * 0.7; col = Math.floor((p[0] + p[1]) / s) % 2 === 0 ? c : c2; }
      }
      const a = Math.max(0, Math.min(1, cover / m));
      if (!(a > 0)) continue;
      const wear = 0.82 + 0.18 * hash(x >> 2, y >> 2, 11);   // painted, a little worn
      const i = (y * N + x) * 4, A = a * wear, prev = d[i + 3] / 255, out = A + prev * (1 - A);
      for (let k = 0; k < 3; k++) d[i + k] = Math.round((col[k] * A + d[i + k] * prev * (1 - A)) / (out || 1));
      d[i + 3] = Math.round(out * 255);
    }
  }
  return texture(d, N, N);
}

/** A soft dark pool (the contact shadow / ground AO): alpha falls off from the centre. */
function poolTexture(N = 64) {
  const d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const r = Math.hypot((x + 0.5) / N - 0.5, (y + 0.5) / N - 0.5) * 2, a = Math.max(0, 1 - r) ** 1.6;
    d.set([0, 0, 0, Math.round(a * 255)], (y * N + x) * 4);
  }
  return texture(d, N, N, false);
}

/**
 * Direct light specular on a floor is a glare spot from every low light (a rim light behind the model lights up half the
 * floor): none of it; the environment's reflections (the softbox panels) stay. @param {MeshStandardMaterial} m
 */
function floorSpecular(m) {
  m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <aomap_fragment>', 'reflectedLight.directSpecular *= 0.0;\n#include <aomap_fragment>'); };
  m.customProgramCacheKey = () => 'agent-art-set-floor';
}

/**
 * X3: hangar walls around the floor (dark, low detail): a panelled wall per side with a row of raised panels, pillars,
 * a top beam and a few dim strip fixtures. Part of the set group (never the model's bounds, framing or compare).
 * @param {Group} group @param {(o: any) => any} own @param {any} p @param {Vector3} c @param {number} y @param {number} rad @param {number} R
 */
function addWalls(group, own, p, c, y, rad, R) {
  const w = p.walls, D = Math.min(R * 0.95, w.distance || Math.max(6, rad * 3)), Hh = w.height || Math.max(4, rad * 1.8), cols = Math.max(2, Math.min(12, Math.round((2 * D) / Math.max(2, (p.panel || 2) * 2))));
  const tex = own(panelTexture({ ...p, color: w.color, seams: 1 }, 128)); tex.wrapS = tex.wrapT = RepeatWrapping; tex.repeat.set(cols, Math.max(1, Math.round((Hh / (2 * D)) * cols)));
  const col = new Color(w.color), mat = own(new MeshStandardMaterial({ map: tex, roughness: 0.8, metalness: 0.2 }));
  const relief = own(new MeshStandardMaterial({ color: col.clone().multiplyScalar(1.12), roughness: 0.7, metalness: 0.25 }));
  const beam = own(new MeshStandardMaterial({ color: col.clone().multiplyScalar(0.55), roughness: 0.6, metalness: 0.4 }));
  const lamp = own(new MeshBasicMaterial({ color: new Color('#b9c6d6').multiplyScalar(0.9) })), box = own(new BoxGeometry(1, 1, 1)), cw = (2 * D) / cols;
  for (const side of w.sides) {
    const g = new Group(); g.name = `set_wall_${side}`; g.position.set(c.x, y, c.z); g.rotation.y = { back: 0, left: Math.PI / 2, right: -Math.PI / 2, front: Math.PI }[/** @type {'back'} */ (side)];
    const put = (/** @type {any} */ m, /** @type {number[]} */ s, /** @type {number[]} */ at) => { const o = new Mesh(box, m); o.scale.set(s[0], s[1], s[2]); o.position.set(at[0], at[1], at[2]); o.receiveShadow = true; g.add(o); };
    put(mat, [2 * D, Hh, 0.3], [0, Hh / 2, -D - 0.15]);
    for (let i = 0; i < cols; i++) put(relief, [cw * 0.8, Hh * 0.5, 0.12], [-D + (i + 0.5) * cw, Hh * 0.42, -D + 0.06]);
    for (let i = 0; i <= cols; i += 2) put(beam, [Math.max(0.25, rad * 0.06), Hh, 0.5], [-D + i * cw, Hh / 2, -D + 0.2]);
    put(beam, [2 * D, Math.max(0.3, Hh * 0.06), 0.7], [0, Hh * 0.93, -D + 0.3]);
    for (let i = 0; i < w.fixtures; i++) put(lamp, [cw * 0.5, 0.1, 0.1], [-D + ((i + 0.5) * 2 * D) / w.fixtures, Hh * 0.8, -D + 0.6]);
    group.add(g);
  }
}

/**
 * @typedef {object} PresentationSet
 * @property {Group} group Everything the set adds (userData.helper = true: not the model, not in its bounds).
 * @property {import('./stagepresets.js').SetParams} params
 * @property {(visible: boolean) => void} show Hide for orthographic shots (the set is a perspective backdrop).
 * @property {() => { kind: string, radius: number, markings: number, floor_y: number, walls?: number }} info
 * @property {() => void} dispose
 */
/**
 * Build a set around bounds (the model's box, metres). The floor sits at the box's lowest point.
 * @param {string | Record<string, any> | import('./stagepresets.js').SetParams} spec A kind name or {kind, ...}.
 * @param {{ bounds?: Box3 }} [opts]
 * @returns {PresentationSet}
 */
export function createSet(spec, opts = {}) {
  const p = /** @type {import('./stagepresets.js').SetParams} */ (resolveSet(spec));
  if (!p) throw new Error('createSet needs a set kind (hangar_floor, studio, pad, void)');
  const box = opts.bounds && !opts.bounds.isEmpty() ? opts.bounds : new Box3(new Vector3(-0.5, 0, -0.5), new Vector3(0.5, 1, 0.5));
  const c = box.getCenter(new Vector3()), sz = box.getSize(new Vector3()), rad = Math.max(0.5, sz.length() / 2);
  const R = p.size > 0 ? p.size : Math.max(12, rad * 8), y = box.min.y - Math.max(1e-4, rad * 1e-4);
  const group = new Group();
  group.name = `set_${p.kind}`;
  group.userData.helper = true;
  /** @type {{ dispose: () => void }[]} */
  const owned = [];
  const own = (/** @type {any} */ o) => { owned.push(o); return o; };
  if (p.kind === 'hangar_floor' || p.kind === 'pad') {
    const tile = Math.max(0.1, p.panel) * 2;
    const tex = own(panelTexture(p));
    tex.wrapS = tex.wrapT = RepeatWrapping;
    const floorR = p.kind === 'pad' ? Math.max(rad * 1.9, 2) : R;
    const geo = own(p.kind === 'pad' ? new LatheGeometry([new Vector2(0, 0), new Vector2(floorR, 0)], 96) : new PlaneGeometry(2 * floorR, 2 * floorR));
    if (p.kind !== 'pad') geo.rotateX(-Math.PI / 2);
    // world-scaled UVs: one tile = 2 panels
    const pos = geo.getAttribute('position'), uv = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) { uv[i * 2] = pos.getX(i) / tile; uv[i * 2 + 1] = pos.getZ(i) / tile; }
    geo.setAttribute('uv', new BufferAttribute(uv, 2));
    // a sealed floor reflects softly: a weak specular (no big glare from a low rim light behind the model), the
    // environment's panels still show as soft streaks
    const mat = own(new MeshPhysicalMaterial({ map: tex, roughness: p.rough, metalness: p.metal, side: DoubleSide, envMapIntensity: 0.45 }));
    floorSpecular(mat);
    const floor = new Mesh(geo, mat);
    floor.name = 'set_floor'; floor.position.set(c.x, y, c.z); floor.receiveShadow = p.shadow;
    group.add(floor);
  } else if (p.kind === 'studio') {
    // a seamless cove: the floor turns up into a wall all round (no floor edge from any side), lit like the model
    const r0 = R * 0.55, cove = R - r0, H = R * 0.9, prof = [new Vector2(0, 0), new Vector2(r0 * 0.5, 0), new Vector2(r0, 0)];
    for (let k = 1; k <= 10; k++) { const a = (k / 10) * (Math.PI / 2); prof.push(new Vector2(r0 + Math.sin(a) * cove, (1 - Math.cos(a)) * cove)); }
    prof.push(new Vector2(R, H));
    const geo = own(new LatheGeometry(prof, 96));
    const pos = geo.getAttribute('position'), col = new Float32Array(pos.count * 3), a = new Color(p.color), b = new Color(p.seam);
    for (let i = 0; i < pos.count; i++) {
      const t = Math.min(1, (Math.hypot(pos.getX(i), pos.getZ(i)) / R) ** 1.4 * 0.7 + (pos.getY(i) / H) * 0.6);
      const k = new Color().copy(a).lerp(b, t);
      col.set([k.r, k.g, k.b], i * 3);
    }
    geo.setAttribute('color', new BufferAttribute(col, 3));
    const mat = own(new MeshStandardMaterial({ vertexColors: true, roughness: p.rough, metalness: p.metal, side: DoubleSide }));
    const bowl = new Mesh(geo, mat);
    bowl.name = 'set_backdrop'; bowl.position.set(c.x, y, c.z); bowl.receiveShadow = p.shadow;
    group.add(bowl);
  }
  if (p.walls && p.kind !== 'void') addWalls(group, own, p, c, y, rad, R);
  // markings: their own plane just above the floor (alpha blended, no z fight)
  const marks = /** @type {any[]} */ (p.markings === null ? defaultMarkings(p.kind, [sz.x / 2, sz.z / 2]) : p.markings);
  if (marks.length && p.kind !== 'void') {
    let E = 1;
    for (const m of marks) for (const q of [m.from, m.to, m.at].filter(Boolean)) E = Math.max(E, Math.abs(q[0]) + (m.r ?? 0) + (m.size ? Math.max(...m.size) / 2 : 0) + (m.w ?? 0), Math.abs(q[1]) + (m.r ?? 0) + (m.size ? Math.max(...m.size) / 2 : 0) + (m.w ?? 0));
    E *= 1.05;
    const geo = own(new PlaneGeometry(2 * E, 2 * E));
    geo.rotateX(-Math.PI / 2);
    // texture row 0 = z -E (the plane's v runs from +z to -z after the rotation): flip v
    const uv = geo.getAttribute('uv'); for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    const mat = own(new MeshStandardMaterial({ map: own(markingTexture(marks, E)), transparent: true, roughness: Math.min(1, p.rough + 0.15), metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    floorSpecular(mat);
    const mesh = new Mesh(geo, mat);
    mesh.name = 'set_markings'; mesh.position.set(c.x, y + rad * 2e-4, c.z); mesh.receiveShadow = p.shadow; mesh.renderOrder = 1;
    group.add(mesh);
  }
  if (p.contact > 0 && p.kind !== 'void') {
    const geo = own(new PlaneGeometry(1, 1));
    geo.rotateX(-Math.PI / 2);
    const mat = own(new MeshBasicMaterial({ map: own(poolTexture()), color: 0x000000, transparent: true, opacity: p.contact, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    const pool = new Mesh(geo, mat);
    pool.name = 'set_contact'; pool.scale.set(Math.max(sz.x, 0.2) * 1.5, 1, Math.max(sz.z, 0.2) * 1.5); pool.position.set(c.x, y + rad * 4e-4, c.z); pool.renderOrder = 2;
    group.add(pool);
  }
  group.traverse((o) => { o.userData.helper = true; });
  return {
    group, params: p,
    show(v) { group.visible = v; },
    info: () => ({ kind: p.kind, radius: +R.toFixed(2), markings: marks.length, floor_y: +y.toFixed(4), ...(p.walls ? { walls: p.walls.sides.length } : {}) }),
    dispose() { group.removeFromParent(); for (const o of owned) o.dispose(); },
  };
}

/** X3: the brightest a rig point / spot light may make its nearest surface (irradiance at decay 2, under the looks' bloom threshold). */
export const PEAK = 3;
/** Distance (m) from p to the nearest triangle of the casters' meshes (world space). @param {import('three').Object3D[]} casters @param {Vector3} p */
function nearestSurface(casters, p) {
  let best = Infinity;
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), q = new Vector3(), tri = new Triangle();
  for (const o of casters) o.traverse((m) => {
    const g = /** @type {any} */ (m).geometry; if (!(/** @type {any} */ (m).isMesh) || m.userData.helper || !g) return;
    m.updateWorldMatrix(true, false);
    const pos = g.getAttribute('position'), idx = g.index, n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i += 3) {
      const at = (/** @type {number} */ k, /** @type {Vector3} */ v) => v.fromBufferAttribute(pos, idx ? idx.getX(k) : k).applyMatrix4(m.matrixWorld);
      tri.set(at(i, a), at(i + 1, b), at(i + 2, c)); tri.closestPointToPoint(p, q); best = Math.min(best, q.distanceTo(p));
    }
  });
  return best;
}

/**
 * @typedef {object} LightRig
 * @property {Group} group @property {import('three').Light[]} lights
 * @property {import('./stagepresets.js').LightParams[]} params
 * @property {(casters?: import('three').Object3D[]) => void} castFrom Turn shadow casting on for these objects (and cap hot spots).
 * @property {() => { capped: { name: string, from: number, to: number, near: number }[], bulbs: number, ranged: { name: string, range: number }[] }} info
 * @property {() => void} dispose
 */
/**
 * Extra named lights around bounds: directional lights aim at the box centre from azimuth / elevation; point and spot
 * lights sit at their own `at` (metres, model space) and fall off over `range`. At most two lights cast shadows.
 * @param {unknown} spec One light or a list (resolveLights). @param {{ bounds?: Box3, shadowMapSize?: number }} [opts]
 * @returns {LightRig}
 */
export function createLightRig(spec, opts = {}) {
  const params = resolveLights(spec);
  const box = opts.bounds && !opts.bounds.isEmpty() ? opts.bounds : new Box3(new Vector3(-0.5, 0, -0.5), new Vector3(0.5, 1, 0.5));
  const c = box.getCenter(new Vector3()), diag = Math.max(1, box.getSize(new Vector3()).length());
  const group = new Group();
  group.name = 'light_rig'; group.userData.helper = true;
  let shadows = 0;
  /** @type {Mesh[]} */
  const bulbs = [];
  /** @type {{ name: string, from: number, to: number, near: number }[]} */
  const capped = [];
  /** @type {{ name: string, range: number }[]} */
  const ranged = [];
  const lights = params.map((l) => {
    /** @type {DirectionalLight | PointLight | SpotLight} */
    let L;
    if (l.kind === 'directional') {
      const d = dirOf(l.azimuth, l.elevation);
      L = new DirectionalLight(l.color, l.intensity);
      L.position.set(c.x + d[0] * diag * 2, c.y + d[1] * diag * 2, c.z + d[2] * diag * 2);
      L.target.position.copy(c);
      group.add(L.target);
      const cam = L.shadow.camera, h = diag * 0.75;
      cam.left = -h; cam.right = h; cam.top = h; cam.bottom = -h; cam.near = 0.01; cam.far = diag * 4;
    } else if (l.kind === 'point' || (l.kind === 'pool' && !(Number(l.falloff) > 0))) {
      // X4: a pool with falloff 0 has no inverse-square falloff (decay 0): an even fill inside its range (the old pool)
      L = new PointLight(l.color, l.intensity, l.range, l.kind === 'pool' ? 0 : l.falloff ?? 2);
      L.position.set(.../** @type {[number, number, number]} */ (l.at));
    } else if (l.kind === 'pool') {
      // X13: a pool shines down (or at aim) as a wide soft cone with falloff: a bright pool on what is under it, the
      // cavity's far corners left dark; castFrom scales it so the nearest surface gets the asked intensity
      const s = new SpotLight(l.color, l.intensity, l.range, (Math.min(l.cone, 170) * Math.PI) / 360, 0.85, l.falloff);
      s.position.set(.../** @type {[number, number, number]} */ (l.at));
      const at = /** @type {number[]} */ (l.at);
      s.target.position.set(...(/** @type {[number, number, number]} */ (l.aim ?? [at[0], at[1] - 1, at[2]])));
      group.add(s.target);
      L = s;
    } else {
      const s = new SpotLight(l.color, l.intensity, l.range, (l.cone * Math.PI) / 360, 0.6, l.falloff ?? 2);
      s.position.set(.../** @type {[number, number, number]} */ (l.at));
      s.target.position.set(...(/** @type {[number, number, number]} */ (l.aim ?? [c.x, c.y, c.z])));
      group.add(s.target);
      L = s;
    }
    L.name = `light_${l.name}`;
    if (l.bulb && l.at) {   // X3: a visible bulb only when asked (a light alone draws nothing)
      const b = new Mesh(new SphereGeometry(Math.max(0.015, (l.range || diag * 0.2) * 0.025), 12, 8), new MeshBasicMaterial({ color: new Color(l.color).multiplyScalar(6) }));
      b.name = `bulb_${l.name}`; b.position.set(...(/** @type {[number, number, number]} */ (l.at))); group.add(b); bulbs.push(b);
    }
    if (l.shadow && shadows < 2) {
      shadows++;
      L.castShadow = true;
      L.shadow.mapSize.set(opts.shadowMapSize ?? 2048, opts.shadowMapSize ?? 2048);
      L.shadow.radius = l.softness; L.shadow.bias = -0.0001; L.shadow.normalBias = diag * 2e-4;
      L.shadow.intensity = l.strength ?? 1;   // X9: shadow:{strength}
    }
    group.add(L);
    return L;
  });
  return {
    group, lights, params,
    castFrom(casters = []) {
      for (const o of casters) o.traverse((m) => { if (/** @type {any} */ (m).isMesh && !m.userData.helper) { m.castShadow = true; m.receiveShadow = true; } });
      // X3: a point / spot light very close to a surface makes a hot spot far over the bloom threshold, which blooms into
      // a glow blob around it: its intensity is capped so the nearest surface gets at most PEAK (peak:false keeps it)
      // X4: a pool with no range reaches 3 x its nearest surface (it fills the cavity, not the room); an uncapped point /
      // spot light (peak:false) with no range reaches twice the model's farthest corner, so it lights the model and what
      // stands next to it, never the far set or backdrop
      const box = new Box3();
      for (const o of casters) box.expandByObject(o);
      params.forEach((l, i) => {
        if (l.kind === 'directional' || !l.at || l.range > 0) return;
        const p = new Vector3(...l.at), L = /** @type {PointLight} */ (lights[i]);
        if (l.kind === 'pool') { const d = nearestSurface(casters, p); L.distance = +Math.max(0.3, 3 * (Number.isFinite(d) ? d : 1)).toFixed(3); ranged.push({ name: l.name, range: L.distance }); }
        else if (l.peak === false && !box.isEmpty()) { let far = 0; for (let k = 0; k < 8; k++) far = Math.max(far, p.distanceTo(new Vector3(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z))); L.distance = +(2 * far).toFixed(3); ranged.push({ name: l.name, range: L.distance }); }
      });
      params.forEach((l, i) => {
        if (l.kind === 'directional' || l.peak === false || !l.at) return;
        if (l.kind === 'pool') {
          if (lights[i].intensity > PEAK) { capped.push({ name: l.name, from: lights[i].intensity, to: PEAK, near: 0 }); lights[i].intensity = PEAK; }
          // X13: a pool with falloff: the surface it points at (a seat) gets 6 x the asked level, at most 3.5 x PEAK (as bright as a key-lit face); nearer walls
          // more, far corners much less (intensity x d^falloff, d = distance along its axis to the first surface)
          if (Number(l.falloff) > 0) {
            const p = new Vector3(...l.at), dir = new Vector3(...(l.aim ?? [l.at[0], l.at[1] - 1, l.at[2]])).sub(p).normalize();
            const hit = new Raycaster(p, dir).intersectObjects(casters, true).find((h) => !h.object.userData.helper);
            const d = hit ? hit.distance : nearestSurface(casters, p);
            lights[i].intensity = Math.min(l.intensity * 6, 3.5 * PEAK) * Math.max(0.05, Number.isFinite(d) ? d : 1) ** Number(l.falloff);
            const L = /** @type {any} */ (lights[i]);
            if (!(l.range > 0) && Number.isFinite(d) && L.distance < 2.5 * d) { L.distance = +(2.5 * d).toFixed(3); const rr = ranged.find((x) => x.name === l.name); if (rr) rr.range = L.distance; }
          }
          return;
        }
        const d = nearestSurface(casters, new Vector3(...l.at)), max = PEAK * Math.max(d, 0.02) ** 2, L = lights[i];
        if (L.intensity > max) { capped.push({ name: l.name, from: l.intensity, to: +max.toFixed(3), near: +d.toFixed(3) }); L.intensity = max; }
      });
    },
    info: () => ({ capped, bulbs: bulbs.length, ranged }),
    dispose() { group.removeFromParent(); for (const L of lights) /** @type {any} */ (L).shadow?.map?.dispose(); for (const L of lights) L.dispose(); for (const b of bulbs) { b.geometry.dispose(); /** @type {any} */ (b.material).dispose(); } },
  };
}

/**
 * @typedef {object} Presentation
 * @property {import('./studio.js').Studio} studio @property {PresentationSet | null} set @property {LightRig | null} rig
 * @property {(fx: import('./postfx.js').PostFX) => Promise<void>} attach Bloom and AO (the studio's).
 * @property {(dt?: number, camera?: import('three').Camera) => void} update
 * @property {() => void} dispose
 */
/**
 * The presentation an exported model carries (asset.extras.presentation: {look, env?, set?, light?}) on a scene: the
 * look's environment (createStudio), its set and its lights, as Agent Art's preview {look, set, light} draws them. A
 * look with a default stage (showroom: studio backdrop + kicker; bay: hangar floor + bounce) brings it unless the
 * block names set / light itself (false = none).
 *   const pres = stagePresentation(json.asset.extras.presentation, { scene, renderer, models: asset.scene, camera });
 *   await pres.attach(fx); each frame pres.update(dt, camera); fx.render(); pres.dispose();
 * @param {Record<string, any>} block
 * @param {{ scene: import('three').Scene, renderer: import('three').WebGLRenderer, models: import('three').Object3D | import('three').Object3D[], camera?: import('three').Camera, tier?: import('./envpresets.js').EnvTier }} opts
 * @returns {Presentation}
 */
export function stagePresentation(block, opts) {
  const look = block.look ?? 'studio', defaults = LOOK_STAGES[look] ?? {};
  const studio = createStudio({ preset: look, ...(block.env && typeof block.env === 'object' ? block.env : {}) }, { tier: opts.tier ?? 'medium' });
  const models = /** @type {import('three').Object3D[]} */ ([]).concat(opts.models);
  const bounds = models.reduce((b, m) => b.expandByObject(m), new Box3());
  const setSpec = block.set !== undefined ? block.set : defaults.set, lightSpec = block.light !== undefined ? block.light : defaults.light;
  const set = setSpec ? createSet(setSpec, { bounds }) : null;
  const rig = lightSpec && resolveLights(lightSpec).length ? createLightRig(lightSpec, { bounds }) : null;
  studio.stage(opts.scene, opts.renderer, { models, camera: opts.camera });
  if (set) { opts.scene.add(set.group); studio.catcher.visible = false; }
  if (rig) { opts.scene.add(rig.group); rig.castFrom(models); }
  return {
    studio, set, rig,
    attach: (fx) => studio.attach(fx),
    update: (dt, camera) => studio.update(dt, camera),
    dispose() { set?.dispose(); rig?.dispose(); studio.dispose(); },
  };
}
