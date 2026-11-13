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
  AdditiveBlending, Box3, BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, DataTexture, DirectionalLight, DoubleSide, Group, LatheGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh,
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
    // X11: an inset panel (a dark groove ring with a lit lip, the inside a little darker) and bolts along each side
    const ins = p.insets ?? 0, ie = half * 0.16;
    if (ins > 0 && edge >= ie - sw && edge < ie + sw) c = seam.map((v, k) => base[k] + (v - base[k]) * ins);
    else if (ins > 0 && edge >= ie + sw && edge < ie + sw + 2) c = c.map((v) => v * (1 + 0.12 * ins));
    else if (ins > 0 && edge >= ie + sw) c = c.map((v) => v * (1 - 0.06 * ins));
    const nb = p.bolts ?? 0;
    if (nb > 0) {
      const along = (/** @type {number} */ t) => { const st = (half - 2 * N * 0.03) / (nb + 1); for (let q = 1; q <= nb; q++) if (Math.abs(t - N * 0.03 - q * st) < N * 0.008) return true; return false; };
      const nearEdge = Math.abs(bx - N * 0.03) < N * 0.008 || Math.abs(by - N * 0.03) < N * 0.008;
      if (nearEdge && ((Math.abs(by - N * 0.03) < N * 0.008 && along(lx)) || (Math.abs(bx - N * 0.03) < N * 0.008 && along(ly)))) c = c.map((v) => v * 0.68);
    }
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
    if (mk.kind === 'text' || mk.kind === 'marks') continue;   // X3: letters arrive as line strokes, X11: marks as poly (the preview expands them)
    const c = rgb(mk.color ?? '#c9a640'), c2 = rgb(mk.color2 ?? '#1b1c1e'), w = (mk.w ?? 0.12) / 2;
    const at = mk.at ?? [0, 0], sz = mk.size ?? [1, 1];
    // the texel box the marking touches
    let x0 = 0, x1 = N - 1, y0 = 0, y1 = N - 1;
    const box = (/** @type {number} */ ax, /** @type {number} */ az, /** @type {number} */ bx, /** @type {number} */ bz) => { x0 = Math.max(0, Math.floor((Math.min(ax, bx) + E) / m) - 2); x1 = Math.min(N - 1, Math.ceil((Math.max(ax, bx) + E) / m) + 2); y0 = Math.max(0, Math.floor((Math.min(az, bz) + E) / m) - 2); y1 = Math.min(N - 1, Math.ceil((Math.max(az, bz) + E) / m) + 2); };
    if (mk.kind === 'poly') { let a0 = Infinity, b0 = Infinity, a1 = -Infinity, b1 = -Infinity; for (const L of mk.loops) for (const q of L) { a0 = Math.min(a0, q[0]); b0 = Math.min(b0, q[1]); a1 = Math.max(a1, q[0]); b1 = Math.max(b1, q[1]); } box(a0, b0, a1, b1); }
    else if (mk.kind === 'line') box(Math.min(mk.from[0], mk.to[0]) - w, Math.min(mk.from[1], mk.to[1]) - w, Math.max(mk.from[0], mk.to[0]) + w, Math.max(mk.from[1], mk.to[1]) + w);
    else if (mk.kind === 'ring' || mk.r !== undefined) box(at[0] - mk.r - w, at[1] - mk.r - w, at[0] + mk.r + w, at[1] + mk.r + w);
    else box(at[0] - sz[0] / 2 - w, at[1] - sz[1] / 2 - w, at[0] + sz[0] / 2 + w, at[1] + sz[1] / 2 + w);
    // X11: stepped = each texel takes its cell centre's answer, hard edged (cells of mk.cell metres)
    const cell = mk.cell > 0 ? mk.cell : 0, soft = cell ? 0 : m, cut = mk.cut > 0 ? mk.cut : 0;
    const dashOn = (/** @type {number} */ t) => !(mk.dash > 0) || ((t % (mk.dash + mk.gap)) + (mk.dash + mk.gap)) % (mk.dash + mk.gap) < mk.dash;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      let p = [-E + (x + 0.5) * m, -E + (y + 0.5) * m];
      if (cell) p = [(Math.floor(p[0] / cell) + 0.5) * cell, (Math.floor(p[1] / cell) + 0.5) * cell];
      let cover = 0, col = c;
      if (mk.kind === 'poly') {
        const odd = (/** @type {number[][]} */ L, /** @type {number} */ px, /** @type {number} */ pz) => { let k = false; for (let i = 0, j = L.length - 1; i < L.length; j = i++) { const a = L[i], b = L[j]; if ((a[1] > pz) !== (b[1] > pz) && px < ((b[0] - a[0]) * (pz - a[1])) / (b[1] - a[1]) + a[0]) k = !k; } return k; };
        const ins = (/** @type {number} */ px, /** @type {number} */ pz) => (mk.union ? mk.loops.some((/** @type {number[][]} */ L) => odd(L, px, pz)) : mk.loops.reduce((/** @type {boolean} */ k, /** @type {number[][]} */ L) => k !== odd(L, px, pz), false));
        const q = cell ? [[0, 0]] : [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]];   // 2 x 2 samples: smooth edges
        let hit = 0;
        for (const [ox, oz] of q) if (ins(p[0] + ox * m, p[1] + oz * m)) hit++;
        const inside = hit > 0;
        cover = (hit / q.length) * m;
        if (inside && mk.color2) col = Math.floor((p[0] + p[1]) / mk.stripe) % 2 === 0 ? c : c2;
      }
      else if (mk.kind === 'line') { cover = w + soft / 2 - segDist(p, mk.from, mk.to); if (mk.dash > 0) { const ex = mk.to[0] - mk.from[0], ez = mk.to[1] - mk.from[1], l = Math.hypot(ex, ez) || 1; if (!dashOn(((p[0] - mk.from[0]) * ex + (p[1] - mk.from[1]) * ez) / l)) cover = 0; } }
      else if (mk.kind === 'ring') cover = w + m / 2 - Math.abs(Math.hypot(p[0] - at[0], p[1] - at[1]) - mk.r);
      else if (mk.kind === 'pad') {   // X3: filled; outlined in color2
        const ax = Math.abs(p[0] - at[0]), az = Math.abs(p[1] - at[1]);
        const e = mk.r !== undefined ? Math.hypot(p[0] - at[0], p[1] - at[1]) - mk.r : Math.max(ax - sz[0] / 2, az - sz[1] / 2, cut ? (ax + az - (sz[0] + sz[1]) / 2 + cut) / Math.SQRT2 : -Infinity);
        cover = soft / 2 - e; if (mk.color2 && e > -2 * w) col = c2;
      }
      else {
        const dx = Math.abs(p[0] - at[0]) - sz[0] / 2, dz = Math.abs(p[1] - at[1]) - sz[1] / 2;
        if (mk.kind === 'box' && cut) {   // X11: an outline with chamfered corners
          const e = Math.max(dx, dz, (dx + dz + cut) / Math.SQRT2);
          cover = w + soft / 2 - Math.abs(e);
          if (mk.dash > 0 && !dashOn(Math.abs(dx) < Math.abs(dz) ? p[1] - at[1] : p[0] - at[0])) cover = 0;
        }
        else if (mk.kind === 'box') { cover = w + soft / 2 - Math.abs(Math.max(dx, dz) > 0 ? Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) : Math.max(dx, dz)); if (mk.dash > 0 && !dashOn(Math.abs(dx) < Math.abs(dz) ? p[1] - at[1] : p[0] - at[0])) cover = 0; }
        else { cover = soft / 2 - Math.max(dx, dz); const s = Math.max(sz[1], 0.05) * 0.7; col = Math.floor((p[0] + p[1]) / s) % 2 === 0 ? c : c2; }
      }
      const a = cell ? (cover > 0 ? 1 : 0) : Math.max(0, Math.min(1, cover / m));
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
  const w = p.walls, D = Math.min(R * 0.95, w.distance || Math.max(6, rad * 3)), Hh = w.height || Math.max(4, rad * 1.8), cols = Math.max(2, Math.min(w.panel ? 64 : 12, Math.round((2 * D) / Math.max(w.panel ? w.panel : 2, w.panel ? 0.2 : (p.panel || 2) * 2))));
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
    if (typeof w.fixtures === 'number') for (let i = 0; i < w.fixtures; i++) put(lamp, [cw * 0.5, 0.1, 0.1], [-D + ((i + 0.5) * 2 * D) / w.fixtures, Hh * 0.8, -D + 0.6]);
    else for (const fx of w.fixtures) if (fx.wall === side) addFixture(g, own, fx, D, Hh, col);
    group.add(g);
  }
}

/** X11: an additive glow texture (alpha falls off from a bar along the middle). */
function spillTexture(N = 64) {
  const d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = Math.abs((x + 0.5) / N - 0.5) * 2, v = Math.abs((y + 0.5) / N - 0.5) * 2, a = Math.max(0, 1 - Math.max(0, u - 0.5) / 0.5) * Math.max(0, 1 - v) ** 1.8;
    d.set([255, 255, 255, Math.round(a * 255)], (y * N + x) * 4);
  }
  return texture(d, N, N, false);
}
/**
 * X11: one wall fixture as a few faceted boxes / prisms in the wall's frame (the wall face at z = -D, +z toward the
 * model, x along the wall, y up from the floor). Emissive parts glow; a light strip spills light onto the wall round it.
 * @param {Group} g @param {(o: any) => any} own @param {any} fx @param {number} D @param {number} Hh @param {Color} wallCol
 */
function addFixture(g, own, fx, D, Hh, wallCol) {
  const [u, y0] = fx.at, [W0, H0, d] = fx.size, H = fx.kind === 'pillar' && !(H0 > 0) ? Hh - y0 : H0, z0 = -D + 0.125;   // in front of the wall's raised panels
  const base = fx.color ? new Color(fx.color) : wallCol.clone().multiplyScalar(1.45);
  const mat = (/** @type {Color} */ cc, rough = 0.6, metal = 0.3) => own(new MeshStandardMaterial({ color: cc, roughness: rough, metalness: metal, flatShading: true }));
  const glowMat = (/** @type {string} */ hx, k = 1) => own(new MeshBasicMaterial({ color: new Color(hx).multiplyScalar(k), toneMapped: true }));
  const body = mat(base), dark = mat(base.clone().multiplyScalar(0.55), 0.7, 0.35), light = mat(base.clone().multiplyScalar(1.25), 0.5, 0.35);
  const box = own(new BoxGeometry(1, 1, 1)), prism = (/** @type {number} */ n) => own(new CylinderGeometry(0.5, 0.5, 1, n, 1));
  const put = (/** @type {any} */ geo, /** @type {any} */ m, /** @type {number[]} */ s, /** @type {number[]} */ at, rx = 0, rz = 0) => { const o = new Mesh(geo, m); o.scale.set(s[0], s[1], s[2]); o.position.set(u + at[0], y0 + at[1], z0 + at[2]); o.rotation.set(rx, 0, rz); o.castShadow = true; o.receiveShadow = true; o.name = `set_fixture_${fx.kind}`; g.add(o); return o; };
  if (fx.kind === 'console') {
    put(box, body, [W0, H * 0.55, d], [0, H * 0.275, d / 2]);
    put(box, light, [W0 * 0.98, 0.05, d * 0.75], [0, H * 0.58, d * 0.55], -0.45);
    put(box, dark, [W0, H * 0.45, 0.12], [0, H * 0.775, 0.06]);
    put(box, glowMat(fx.glow ?? '#3fbf8a', 0.9), [W0 * 0.7, H * 0.28, 0.01], [0, H * 0.78, 0.125]);
  } else if (fx.kind === 'pillar') {
    const o = put(prism(8), body, [W0, H, d * 2], [0, H / 2, 0]); o.rotation.y = Math.PI / 8;
    put(box, dark, [W0 * 1.15, 0.2, d * 1.1], [0, 0.1, d * 0.5]); put(box, dark, [W0 * 1.15, 0.2, d * 1.1], [0, H - 0.1, d * 0.5]);
  } else if (fx.kind === 'pipe_run') {
    const n = fx.n ?? 3, r = H / (n * 2) * 0.85;
    for (let k = 0; k < n; k++) put(prism(6), k % 2 ? light : body, [r * 2, W0, r * 2], [0, r + (k * H) / n, d / 2], 0, Math.PI / 2);
    for (let x = -W0 / 2 + 0.3; x <= W0 / 2 - 0.3 + 1e-6; x += Math.max(0.8, W0 / Math.max(1, Math.round(W0 / 1.6)))) put(box, dark, [0.08, H * 1.05, d], [x, H / 2, d / 2]);
  } else if (fx.kind === 'light_strip') {
    const k = fx.intensity ?? 1, hx = fx.glow ?? '#d6e6ff';
    put(box, dark, [W0, H, d], [0, H / 2, d / 2]);
    put(box, glowMat(hx, 0.6 + 0.6 * k), [W0 * 0.96, H * 0.5, 0.02], [0, H / 2, d + 0.005]);
    // the light it spills onto the wall round it (additive, deterministic, no extra light in the shader)
    const sp = Math.max(0.4, Math.min(3, (0.6 + W0 * 0.25) * Math.sqrt(k)));
    const spill = new Mesh(own(new PlaneGeometry(W0 + 2 * sp, 2 * sp)), own(new MeshBasicMaterial({ map: own(spillTexture()), color: new Color(hx).multiplyScalar(0.55 * k), transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: true })));
    spill.position.set(u, y0 + H / 2, z0 + 0.004); spill.name = 'set_fixture_spill'; spill.renderOrder = 1; g.add(spill);
  } else if (fx.kind === 'panel') {
    put(box, dark, [W0, H, d * 0.5], [0, H / 2, d * 0.25]);
    put(box, light, [W0 * 0.84, H * 0.84, d], [0, H / 2, d * 0.5]);
    put(box, dark, [W0 * 0.84, 0.03, 0.01], [0, H * 0.5, d + 0.005]);
  } else if (fx.kind === 'vent') {
    const n = fx.n ?? 6;
    put(box, dark, [W0, H, d * 0.4], [0, H / 2, d * 0.2]);
    put(box, body, [W0, 0.08, d], [0, 0.04, d / 2]); put(box, body, [W0, 0.08, d], [0, H - 0.04, d / 2]); put(box, body, [0.08, H, d], [-W0 / 2 + 0.04, H / 2, d / 2]); put(box, body, [0.08, H, d], [W0 / 2 - 0.04, H / 2, d / 2]);
    for (let k = 0; k < n; k++) put(box, light, [W0 - 0.16, 0.025, d * 0.8], [0, 0.08 + ((k + 0.5) * (H - 0.16)) / n, d * 0.5], 0.6);
  } else if (fx.kind === 'door') {
    const t = Math.min(0.3, W0 * 0.1);
    put(box, body, [t, H, d], [-W0 / 2 + t / 2, H / 2, d / 2]); put(box, body, [t, H, d], [W0 / 2 - t / 2, H / 2, d / 2]); put(box, body, [W0, t, d], [0, H - t / 2, d / 2]);
    const lw = (W0 - 2 * t) / 2 - 0.01;
    put(box, light, [lw, H - t, d * 0.3], [-lw / 2 - 0.01, (H - t) / 2, d * 0.15]); put(box, light, [lw, H - t, d * 0.3], [lw / 2 + 0.01, (H - t) / 2, d * 0.15]);
    put(box, glowMat(fx.glow ?? '#ffb347', 0.9), [W0 * 0.3, 0.06, 0.03], [0, H + 0.12, 0.05]);
  } else if (fx.kind === 'crate') {
    put(box, body, [W0, H, d], [0, H / 2, d / 2]);
    for (const yy of [0.04, H - 0.04]) put(box, dark, [W0 * 1.02, 0.08, d * 1.02], [0, yy, d / 2]);
    put(box, dark, [W0 * 1.02, 0.08, d * 1.02], [0, H / 2, d / 2], 0, Math.atan2(H, W0));
  }
}

/**
 * @typedef {object} PresentationSet
 * @property {Group} group Everything the set adds (userData.helper = true: not the model, not in its bounds).
 * @property {import('./stagepresets.js').SetParams} params
 * @property {(visible: boolean) => void} show Hide for orthographic shots (the set is a perspective backdrop).
 * @property {() => { kind: string, radius: number, markings: number, floor_y: number, walls?: number, fixtures?: number, cloth?: number }} info
 * @property {() => void} dispose
 */
/**
 * Build a set around bounds (the model's box, metres). The floor sits at the box's lowest point, or at set.floor (metres).
 * @param {string | Record<string, any> | import('./stagepresets.js').SetParams} spec A kind name or {kind, ...}.
 * @param {{ bounds?: Box3 }} [opts]
 * @returns {PresentationSet}
 */
export function createSet(spec, opts = {}) {
  const p = /** @type {import('./stagepresets.js').SetParams} */ (resolveSet(spec));
  if (!p) throw new Error('createSet needs a set kind (hangar_floor, studio, pad, void)');
  const box = opts.bounds && !opts.bounds.isEmpty() ? opts.bounds : new Box3(new Vector3(-0.5, 0, -0.5), new Vector3(0.5, 1, 0.5));
  const c = box.getCenter(new Vector3()), sz = box.getSize(new Vector3()), rad = Math.max(0.5, sz.length() / 2);
  // X10: floor = a height in metres (set.floor: "y0" = 0, a number), else the model's lowest point
  const fl = /** @type {any} */ (p).floor;
  const R = p.size > 0 ? p.size : Math.max(12, rad * 8), y = typeof fl === 'number' ? fl - 1e-4 : box.min.y - Math.max(1e-4, rad * 1e-4);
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
  // X11: a cloth ground (faceted sheet with folds, built by the caller into cloth.mesh: metres round the footprint centre)
  if (p.cloth && p.cloth.mesh) {
    const geo = own(new BufferGeometry());
    geo.setAttribute('position', new BufferAttribute(new Float32Array(p.cloth.mesh.pos), 3));
    if (p.cloth.mesh.col) geo.setAttribute('color', new BufferAttribute(new Float32Array(p.cloth.mesh.col), 3));
    geo.setIndex(p.cloth.mesh.idx);
    geo.computeVertexNormals();
    const cm = new Mesh(geo, own(new MeshStandardMaterial({ color: p.cloth.color, roughness: 0.92, metalness: 0, flatShading: true, vertexColors: !!p.cloth.mesh.col, side: DoubleSide })));
    // a unit sheet (no size given) is fitted to 2.4 x the footprint (at least 1 m a side)
    if (p.cloth.mesh.unit) { const sx = Math.max(1, sz.x * 2.4), sz2 = Math.max(1, sz.z * 2.4); cm.scale.set(sx, (sx + sz2) / 2, sz2); }
    cm.name = 'set_cloth'; cm.position.set(c.x, y + rad * 3e-4, c.z); cm.receiveShadow = true; cm.castShadow = false;
    group.add(cm);
  }
  // markings: their own plane just above the floor (alpha blended, no z fight)
  const marks = /** @type {any[]} */ (p.markings === null ? defaultMarkings(p.kind, [sz.x / 2, sz.z / 2]) : p.markings);
  if (marks.length && p.kind !== 'void') {
    let E = 1;
    for (const m of marks) for (const q of [m.from, m.to, m.at, ...(m.loops ? m.loops.flat() : [])].filter(Boolean)) E = Math.max(E, Math.abs(q[0]) + (m.r ?? 0) + (m.size ? Math.max(...m.size) / 2 : 0) + (m.w ?? 0), Math.abs(q[1]) + (m.r ?? 0) + (m.size ? Math.max(...m.size) / 2 : 0) + (m.w ?? 0));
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
    info: () => ({ kind: p.kind, radius: +R.toFixed(2), markings: marks.length, floor_y: +(typeof fl === 'number' ? fl : y).toFixed(4), ...(p.walls ? { walls: p.walls.sides.length } : {}), ...(p.walls && Array.isArray(p.walls.fixtures) ? { fixtures: p.walls.fixtures.length } : {}), ...(p.cloth ? { cloth: p.cloth.mesh ? p.cloth.mesh.idx.length / 3 : 0 } : {}) }),
    dispose() { group.removeFromParent(); for (const o of owned) o.dispose(); },
  };
}

/** X3: the brightest a rig point / spot light may make its nearest surface (irradiance at decay 2, under the looks' bloom threshold). */
export const PEAK = 3;
/** Y4: lights of a rig that get a shadow map (the look's sun has its own on top). */
export const MAX_SHADOW_LIGHTS = 2;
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
  /** Y4: which lights got a shadow map (and its size), and which asked but were over the cap. @type {{ name: string, kind: string, map: number }[]} */
  const shadowed = [];
  /** @type {string[]} */
  const unshadowed = [];
  // Y4: shadow cameras sized to the model itself (they were at least 1 m: texel steps on a small prop)
  const sdiag = Math.max(0.05, box.getSize(new Vector3()).length());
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
      const cam = L.shadow.camera, h = sdiag * 0.75;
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
    // Y4: level = the strength at the aim point (the model centre without one), like a directional light's intensity
    if (/** @type {any} */ (l).level > 0 && l.at) {
      const d = Math.max(0.05, new Vector3(...(/** @type {[number, number, number]} */ (l.at))).distanceTo(l.aim ? new Vector3(...(/** @type {[number, number, number]} */ (l.aim))) : c));
      const fo = /** @type {any} */ (L).decay ?? 2;
      L.intensity = /** @type {any} */ (l).level * d ** fo;
    }
    L.name = `light_${l.name}`;
    if (l.bulb && l.at) {   // X3: a visible bulb only when asked (a light alone draws nothing)
      const b = new Mesh(new SphereGeometry(Math.max(0.015, (l.range || diag * 0.2) * 0.025), 12, 8), new MeshBasicMaterial({ color: new Color(l.color).multiplyScalar(6) }));
      b.name = `bulb_${l.name}`; b.position.set(...(/** @type {[number, number, number]} */ (l.at))); group.add(b); bulbs.push(b);
    }
    if (l.shadow && shadows < MAX_SHADOW_LIGHTS) {
      shadows++;
      L.castShadow = true;
      // Y4: a point light renders six faces (1024 px each); every other kind one 2048 px map
      const local = l.kind !== 'directional', point = /** @type {any} */ (L).isPointLight, map = opts.shadowMapSize ?? (point ? 1024 : 2048);
      L.shadow.mapSize.set(map, map);
      L.shadow.radius = l.softness * (local ? 1 : Math.min(4, Math.max(1, 1 / sdiag))); L.shadow.bias = local ? -0.0005 : -0.0001; L.shadow.normalBias = sdiag * 2e-4;
      L.shadow.intensity = l.strength ?? 1;   // X9: shadow:{strength}
      if (local && l.at) {
        // Y4: a local light's shadow camera starts at 0.5 m and ends at 500 m in three: a prop nearer than 0.5 m cast no
        // shadow and the rest had no depth precision (a pale, leaking shadow). Fit it: from a fraction of the way to the
        // model up to its far side (or the light's range).
        const p = new Vector3(.../** @type {[number, number, number]} */ (l.at));
        let far = 0;
        for (let k = 0; k < 8; k++) far = Math.max(far, p.distanceTo(new Vector3(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z)));
        const near = Math.max(0.002, Math.min(0.5, box.distanceToPoint(p) * 0.5, far * 0.02) || far * 0.02);
        L.shadow.camera.near = near; L.shadow.camera.far = l.range > 0 ? l.range : far * 1.5 + 1;
        L.shadow.camera.updateProjectionMatrix();
      }
      shadowed.push({ name: l.name, kind: l.kind, map });
    } else if (l.shadow) unshadowed.push(l.name);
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
        if (l.kind === 'directional' || l.peak === false || !l.at || /** @type {any} */ (l).level > 0) return;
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
    info: () => ({ capped, bulbs: bulbs.length, ranged, shadowed, unshadowed }),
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
