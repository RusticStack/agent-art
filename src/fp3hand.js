// fp3 hands + arms: a jointed hand (19 angles) with a real PALM side and BACK side (own materials,
// creases on the palm, knuckles / tendons / straps on the back), correct chirality (the left hand is
// the mirror of the right: thumb on the -s side), a contact-march grip solver against the gun's
// triangles, and a two-bone arm. Hand-local axes (right hand): a = thumb side (s), b = toward the
// fingers (f), c = palm normal, out of the palm toward the held object (n); s = cross(f, n).
// Gun space / eye space are cm (see fp3gun.js / fp3raster.js).
import { posedWorld } from './modelrig.js';
import { SHOULDER, twoBone } from './fparms.js';
import { mat3 } from './fp3style.js';

const D2R = Math.PI / 180;
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const rotAx = (v, ax, deg) => { const c = Math.cos(deg * D2R), s = Math.sin(deg * D2R), k = norm(ax), d = dot(k, v), x = cross(k, v); return [v[0] * c + x[0] * s + k[0] * d * (1 - c), v[1] * c + x[1] * s + k[1] * d * (1 - c), v[2] * c + x[2] * s + k[2] * d * (1 - c)]; };
const r2 = (v) => Math.round(v * 100) / 100;

/** Hand dimensions (cm, arms.scale 1). */
export const HAND3 = {
  palm: { len: 10, wKnuckle: 8.6, wWrist: 7.2, th: 2.8, thGlove: 3.2, wrist: 5.0 },
  mcp: { index: [3.0, 4.7, 0], middle: [1.0, 5.0, 0], ring: [-1.0, 4.6, 0], pinky: [-2.9, 3.9, 0] },
  len: { index: [4.6, 2.6, 2.2], middle: [5.0, 3.0, 2.3], ring: [4.6, 2.8, 2.3], pinky: [3.6, 2.0, 2.0], thumb: [4.6, 3.4, 2.8] },
  rad: { index: [0.95, 0.75], middle: [1.0, 0.78], ring: [0.92, 0.72], pinky: [0.8, 0.62], thumb: [1.08, 0.86] },
  cmc: [2.9, -3.6, 0.9],
  limits: { mcp: [-20, 90], spread: [-12, 12], pip: [0, 105], dip: [0, 75], abd: [0, 60], opp: [-10, 50], tmcp: [0, 55], ip: [-10, 80] },
};
export const FINGER_NAMES = ['index', 'middle', 'ring', 'pinky'];
/** Palm cup: the heel (b < 1 cm, unscaled) curls toward the held object, c += cup * (1 - b)^2; a flat
 * plate cannot wrap a grip's back strap. j.cup (cm^-1) is part of the hand pose (default CUP0). */
export const CUP0 = 0.02;
export const cupC = (b, cup = CUP0) => (b < 1 ? cup * (1 - b) ** 2 : 0);
const cupOf = (j) => (j && typeof j.cup === 'number' ? j.cup : CUP0);
/** Segment ids (G.seg low 6 bits); +64 = palm side, +128 = left hand. */
export const SEG = { palm: 1, index1: 2, index2: 3, index3: 4, middle1: 5, middle2: 6, middle3: 7, ring1: 8, ring2: 9, ring3: 10, pinky1: 11, pinky2: 12, pinky3: 13, thumb1: 14, thumb2: 15, thumb3: 16, fore: 17, upper: 18 };
export const SEG_NAME = Object.fromEntries(Object.entries(SEG).map(([k, v]) => [v, k]));
export const PALM_SIDE = 64, LEFT = 128;

export const openJoints = () => ({ index: [0, 0, 0, 0], middle: [0, 0, 0, 0], ring: [0, 0, 0, 0], pinky: [0, 0, 0, 0], thumb: [20, 0, 0, 0] });
/** FINGERS preset -> 19 joints (5.4.10). */
export function presetJoints(p) {
  const I = p.index, Gp = p.group, T = p.thumb;
  return { index: [I[0], 0, I[1], 0.67 * I[1]], middle: [Gp[0], 0, Gp[1], 0.67 * Gp[1]], ring: [Gp[0] + 3, 0, Gp[1] + 3, 0.67 * (Gp[1] + 3)], pinky: [Gp[0] + 6, 0, Gp[1] + 6, 0.67 * (Gp[1] + 6)], thumb: [T[0], 0.5 * T[1], 0.5 * T[1], T[2]] };
}
export function clampJoints(j) {
  const L = HAND3.limits, c = (v, [a, b]) => Math.min(b, Math.max(a, v)), o = {};
  for (const f of FINGER_NAMES) o[f] = [c(j[f][0], L.mcp), c(j[f][1], L.spread), c(j[f][2], L.pip), c(j[f][3], L.dip)];
  o.thumb = [c(j.thumb[0], L.abd), c(j.thumb[1], L.opp), c(j.thumb[2], L.tmcp), c(j.thumb[3], L.ip)];
  if (typeof j.cup === 'number') o.cup = Math.min(0.1, Math.max(0, j.cup));
  return o;
}

/**
 * Bones of a hand in hand-local coordinates (right-hand values; left = mirror a).
 * -> [{name, seg, p0, p1, r0, r1, lat, along, palmar, bone}] (lat/along/palmar = the bone frame).
 */
export function handPose(j, side = 'R', scale = 1) {
  const m = side === 'L' ? -1 : 1, M = (v) => [v[0] * m, v[1], v[2]];
  const out = [];
  let bi = 1;
  for (const f of FINGER_NAMES) {
    const [mcp, sp, pip, dip] = j[f], L = HAND3.len[f], [ra, rb] = HAND3.rad[f];
    const base = [Math.sin(sp * D2R), Math.cos(sp * D2R), 0], lat = [Math.cos(sp * D2R), -Math.sin(sp * D2R), 0];
    let p = mul(HAND3.mcp[f], scale), th = 0;
    const angs = [mcp, mcp + pip, mcp + pip + dip];
    for (let k = 0; k < 3; k++) {
      th = angs[k] * D2R;
      const along = add(mul(base, Math.cos(th)), [0, 0, Math.sin(th)]), palmar = add(mul(base, -Math.sin(th)), [0, 0, Math.cos(th)]);
      const q = add(p, mul(along, L[k] * scale));
      const r0 = (ra + ((rb - ra) * k) / 3) * scale, r1 = (ra + ((rb - ra) * (k + 1)) / 3) * scale;
      out.push({ name: `${f}${k + 1}`, seg: SEG[`${f}${k + 1}`], p0: M(p), p1: M(q), r0, r1, lat: M(lat).map((v) => v * m), along: M(along), palmar: M(palmar), bone: bi++, len: L[k] * scale });
      p = q;
    }
  }
  // thumb
  const [abd, opp, tm, ip] = j.thumb, L = HAND3.len.thumb, [ra, rb] = HAND3.rad.thumb;
  const phi = (45 + 0.8 * opp) * D2R;
  let t = norm(add(mul([Math.cos(phi), Math.sin(phi), 0], Math.cos(abd * D2R)), [0, 0, Math.sin(abd * D2R)]));
  // thumb pad direction: opposition pronates the thumb, so the pad turns from the held object (+c, thumb
  // alongside the palm) toward the fingers (-a) and back across (-c, thumb wrapped round the far side)
  const w = Math.min(1, Math.max(0, (opp + 10) / 60));
  const q0 = norm([-0.3 - 0.3 * w, 0, 1 - 1.8 * w]);
  let qq = norm(sub(q0, mul(t, dot(q0, t))));
  const lat = norm(cross(t, qq));
  let p = mul([HAND3.cmc[0], HAND3.cmc[1], HAND3.cmc[2] + cupC(HAND3.cmc[1], cupOf(j))], scale);
  const flex = [0, tm, tm + ip];
  for (let k = 0; k < 3; k++) {
    const along = rotAx(t, lat, flex[k]), palmar = rotAx(qq, lat, flex[k]);
    const q = add(p, mul(along, L[k] * scale));
    const r0 = (ra + ((rb - ra) * k) / 3) * scale, r1 = (ra + ((rb - ra) * (k + 1)) / 3) * scale;
    out.push({ name: `thumb${k + 1}`, seg: SEG[`thumb${k + 1}`], p0: M(p), p1: M(q), r0, r1, lat: M(lat).map((v) => v * m), along: M(along), palmar: M(palmar), bone: bi++, len: L[k] * scale });
    p = q;
  }
  return out;
}

// ---------- hand frame matrices ----------
/** Hand frame {O, s, f, n} -> point mapper (local a,b,c -> space). */
export const frameMap = (H) => (v) => [H.O[0] + v[0] * H.s[0] + v[1] * H.f[0] + v[2] * H.n[0], H.O[1] + v[0] * H.s[1] + v[1] * H.f[1] + v[2] * H.n[1], H.O[2] + v[0] * H.s[2] + v[1] * H.f[2] + v[2] * H.n[2]];
export const frameDir = (H) => (v) => [v[0] * H.s[0] + v[1] * H.f[0] + v[2] * H.n[0], v[0] * H.s[1] + v[1] * H.f[1] + v[2] * H.n[1], v[0] * H.s[2] + v[1] * H.f[2] + v[2] * H.n[2]];
/** Orthonormal hand frame from fingers dir f and palm normal n; s = cross(f, n). */
export function handFrame3(O, f, n) { const F = norm(f), N = norm(sub(n, mul(F, dot(n, F)))); return { O, f: F, n: N, s: norm(cross(F, N)) }; }
/** 3x4 (row-major) of a frame (columns s, f, n). */
export const frameM = (H) => [H.s[0], H.f[0], H.n[0], H.O[0], H.s[1], H.f[1], H.n[1], H.O[1], H.s[2], H.f[2], H.n[2], H.O[2]];
export const mFrame = (M) => ({ s: [M[0], M[4], M[8]], f: [M[1], M[5], M[9]], n: [M[2], M[6], M[10]], O: [M[3], M[7], M[11]] });
export function mmul(A, B) { const o = new Array(12); for (let r = 0; r < 3; r++) { for (let c = 0; c < 4; c++) o[r * 4 + c] = A[r * 4] * B[c] + A[r * 4 + 1] * B[4 + c] + A[r * 4 + 2] * B[8 + c] + (c === 3 ? A[r * 4 + 3] : 0); } return o; }
export function minv(M) { const R = [M[0], M[4], M[8], M[1], M[5], M[9], M[2], M[6], M[10]]; const t = [M[3], M[7], M[11]]; return [R[0], R[1], R[2], -(R[0] * t[0] + R[1] * t[1] + R[2] * t[2]), R[3], R[4], R[5], -(R[3] * t[0] + R[4] * t[1] + R[5] * t[2]), R[6], R[7], R[8], -(R[6] * t[0] + R[7] * t[1] + R[8] * t[2])]; }

// ---------- collision ----------
/** Squared distance from (px,py,pz) to triangle o of T (9 floats per triangle); scalar, no allocation. */
function triDist2(T, o, px, py, pz) {
  const ax = T[o], ay = T[o + 1], az = T[o + 2];
  const abx = T[o + 3] - ax, aby = T[o + 4] - ay, abz = T[o + 5] - az, acx = T[o + 6] - ax, acy = T[o + 7] - ay, acz = T[o + 8] - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  let qx, qy, qz;
  if (d1 <= 0 && d2 <= 0) { qx = ax; qy = ay; qz = az; } else {
    const bpx = px - T[o + 3], bpy = py - T[o + 4], bpz = pz - T[o + 5];
    const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) { qx = T[o + 3]; qy = T[o + 4]; qz = T[o + 5]; } else {
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); qx = ax + abx * v; qy = ay + aby * v; qz = az + abz * v; } else {
        const cpx = px - T[o + 6], cpy = py - T[o + 7], cpz = pz - T[o + 8];
        const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
        if (d6 >= 0 && d5 <= d6) { qx = T[o + 6]; qy = T[o + 7]; qz = T[o + 8]; } else {
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); qx = ax + acx * w; qy = ay + acy * w; qz = az + acz * w; } else {
            const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); qx = T[o + 3] + (T[o + 6] - T[o + 3]) * w; qy = T[o + 4] + (T[o + 7] - T[o + 4]) * w; qz = T[o + 5] + (T[o + 8] - T[o + 5]) * w; } else {
              const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
              qx = ax + abx * v + acx * w; qy = ay + aby * v + acy * w; qz = az + abz * v + acz * w;
            }
          }
        }
      }
    }
  }
  return (px - qx) ** 2 + (py - qy) ** 2 + (pz - qz) ** 2;
}
const KEY = (x, y, z) => ((x + 1024) * 2048 + (y + 1024)) * 2048 + (z + 1024);
/** Uniform-grid triangle index (cell 1 cm): {dist(p, rmax) -> unsigned distance | Infinity}. tris: Float64Array of 9 per triangle. */
export function triGrid(tris, cell = 1) {
  const n = tris.length / 9, cells = new Map(), box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const mnx = Math.min(tris[o], tris[o + 3], tris[o + 6]), mxx = Math.max(tris[o], tris[o + 3], tris[o + 6]);
    const mny = Math.min(tris[o + 1], tris[o + 4], tris[o + 7]), mxy = Math.max(tris[o + 1], tris[o + 4], tris[o + 7]);
    const mnz = Math.min(tris[o + 2], tris[o + 5], tris[o + 8]), mxz = Math.max(tris[o + 2], tris[o + 5], tris[o + 8]);
    box[0] = Math.min(box[0], mnx); box[1] = Math.min(box[1], mny); box[2] = Math.min(box[2], mnz); box[3] = Math.max(box[3], mxx); box[4] = Math.max(box[4], mxy); box[5] = Math.max(box[5], mxz);
    for (let x = Math.floor(mnx / cell); x <= Math.floor(mxx / cell); x++) for (let y = Math.floor(mny / cell); y <= Math.floor(mxy / cell); y++) for (let z = Math.floor(mnz / cell); z <= Math.floor(mxz / cell); z++) { const k = KEY(x, y, z); let l = cells.get(k); if (!l) cells.set(k, (l = [])); l.push(t); }
  }
  const stamp = new Int32Array(n); let gen = 0;
  return {
    n, box,
    dist(p, rmax = 2) {
      const px = p[0], py = p[1], pz = p[2];
      if (px < box[0] - rmax || py < box[1] - rmax || pz < box[2] - rmax || px > box[3] + rmax || py > box[4] + rmax || pz > box[5] + rmax) return Infinity;
      gen++;
      const R = Math.ceil(rmax / cell), cx = Math.floor(px / cell), cy = Math.floor(py / cell), cz = Math.floor(pz / cell);
      let best = rmax * rmax + 1e-9;
      for (let x = cx - R; x <= cx + R; x++) {
        const dx = Math.max(x * cell - px, 0, px - (x + 1) * cell), dx2 = dx * dx;
        if (dx2 >= best) continue;
        for (let y = cy - R; y <= cy + R; y++) {
          const dy = Math.max(y * cell - py, 0, py - (y + 1) * cell), dxy = dx2 + dy * dy;
          if (dxy >= best) continue;
          for (let z = cz - R; z <= cz + R; z++) {
            const dz = Math.max(z * cell - pz, 0, pz - (z + 1) * cell);
            if (dxy + dz * dz >= best) continue;
            const l = cells.get(KEY(x, y, z)); if (!l) continue;
            for (let i = 0; i < l.length; i++) {
              const t = l[i];
              if (stamp[t] === gen) continue; stamp[t] = gen;
              const d = triDist2(tris, t * 9, px, py, pz);
              if (d < best) best = d;
            }
          }
        }
      }
      return best <= rmax * rmax ? Math.sqrt(best) : Infinity;
    },
  };
}
/** Gun collider for a pose (Map node -> offsets): per-node grids in gun space. dist(p, rmax, exclude?) */
export function gunCollider(info, pose = new Map()) {
  const { world } = posedWorld(info, pose, { mesh: false });
  const grids = [];
  for (const n of info.nodes) {
    const M = world.get(n.name), list = [];
    for (const g of n.mesh.groups?.values?.() || []) {
      if (!g.idx.length || g.overlay) continue;
      if (g.tex.width * g.tex.height > 1) continue; // decal planes do not collide
      for (const i of g.idx) { const x = g.pos[i * 3], y = g.pos[i * 3 + 1], z = g.pos[i * 3 + 2]; list.push(M[0] * x + M[1] * y + M[2] * z + M[3], M[4] * x + M[5] * y + M[6] * z + M[7], M[8] * x + M[9] * y + M[10] * z + M[11]); }
    }
    if (list.length) grids.push({ node: n.name, grid: triGrid(Float64Array.from(list)) });
  }
  return {
    world,
    dist(p, rmax = 2, exclude = null) { let b = Infinity; for (const g of grids) { if (exclude && exclude.has(g.node)) continue; const d = g.grid.dist(p, rmax); if (d < b) b = d; } return b; },
  };
}

// ---------- grasps ----------
/** Grasp frames in gun space (values for the hand that normally uses them; seeded from fpkit GRASP). */
export const GRASP3 = {
  grip: { side: 'R', f: [0, -0.32, -1], n: [-1, -0.12, 0], lean: 0, cup: 0.07, palm: [2.0, 1.8, 1.0], node: 'root', thumb: 'wrap', index: 'trigger', curl_default: [70, 80, 50], expect: { frontAny: [['thumb2', 'thumb3'], 1], visibleAny: [['middle3', 'ring3', 'pinky3'], 2], palm_occluded: [0.25, 1] } },
  support: { side: 'L', f: [0.72, 0.05, -0.7], n: [0.15, 1, 0], palm: [0, -0.9, 0], node: 'root', thumb: 'forward', index: 'wrap', curl_default: [55, 50, 30], expect: { visibleAny: [['thumb2', 'thumb3'], 1], palm_occluded: [0.1, 1] } },
  pump: { side: 'L', f: [0.72, 0.05, -0.7], n: [0.15, 1, 0], palm: [0, -1.2, 0], node: 'pump', thumb: 'forward', index: 'wrap', curl_default: [55, 50, 30], expect: { visibleAny: [['thumb2', 'thumb3'], 1], palm_occluded: [0.1, 1] } },
  support_pistol: { side: 'L', f: [0.55, -0.35, -0.75], n: [0.85, 0.35, -0.2], palm: [-0.6, -0.4, 0.2], node: 'root', thumb: 'forward', index: 'wrap', curl_default: [40, 40, 20], expect: { palm_occluded: [0, 1] } },
  mag: { side: 'L', f: [0.35, -0.25, -0.9], n: [1, -0.1, 0.35], palm: [-2.1, -2.5, 0.2], node: 'mag', thumb: 'forward', index: 'wrap', curl_default: [50, 50, 30], expect: { palm_occluded: [0, 1] } },
  cradle: { side: 'L', f: [0.9, 0, -0.4], n: [0, 1, 0], palm: [0, -1.4, 0], node: 'root', thumb: 'forward', index: 'wrap', curl_default: [20, 20, 10], expect: { palm_occluded: [0, 1] } },
  charging: { side: 'L', f: [0.85, -0.3, 0.45], n: [0.2, -0.9, -0.4], palm: [-1.6, 1.6, 1.2], node: 'charging_handle', thumb: 'pinch', index: 'wrap', curl_default: [60, 70, 40], expect: { palm_occluded: [0, 1] } },
  bolt_handle: { side: 'R', f: [0.8, -0.2, 0.5], n: [0, -1, -0.3], palm: [0.6, 1.2, 1.2], node: 'bolt_handle', thumb: 'pinch', index: 'wrap', curl_default: [60, 70, 40], expect: { palm_occluded: [0, 1] } },
  vgrip: { side: 'L', f: [0.15, 0, -1], n: [1, 0, 0.15], palm: [-1.8, 0, 0.3], node: 'root', thumb: 'wrap', index: 'wrap', curl_default: [70, 80, 50], expect: { palm_occluded: [0.2, 1] } },
  over_top: { side: 'L', f: [0.9, 0, -0.3], n: [0, -1, 0], palm: [0, 1.6, 0], node: 'root', thumb: 'forward', index: 'wrap', curl_default: [30, 30, 20], expect: { palm_occluded: [0, 1] } },
};

/** Collision samples of a posed hand in its frame space: [{p, r, seg, bone, k}] (palm + phalanges). */
export function handSamples(H, j, side, scale = 1, only = null) {
  const P = frameMap(H), out = [];
  if (!only || only.includes('palm')) {
    const th = HAND3.palm.th * scale / 2;
    for (let i = 0; i < 5; i++) for (let k = 0; k < 6; k++) out.push({ p: P([(-2.9 + i * 1.45) * scale * (side === 'L' ? -1 : 1), (-3.6 + k * 1.45) * scale, cupC(-3.6 + k * 1.45, cupOf(j)) * scale]), r: th, seg: 'palm' });
  }
  for (const b of handPose(j, side, scale)) {
    const f = b.name.replace(/\d$/, '');
    if (only && !only.includes(f) && !only.includes(b.name)) continue;
    const n = 6;
    for (let k = 0; k < n; k++) { const t = (k + 0.5) / n; out.push({ p: P(add(b.p0, mul(sub(b.p1, b.p0), t))), r: b.r0 + (b.r1 - b.r0) * t, seg: b.name, k }); }
  }
  return out;
}
const minGap = (S, col, exclude) => { let g = Infinity; for (const s of S) { const d = col.dist(s.p, s.r + 1.2, exclude); g = Math.min(g, d - s.r); } return g; };

/**
 * Solve a grasp: palm seat (march along n), seat refine, fingers close to contact, trigger finger,
 * thumb. col: gunCollider (gun space, the state's pose). anchor: socket world position (gun space).
 * grip: {grasp, off, roll, lean, curl, joints, trigger}. -> {H (palm frame, gun space), joints, trigger_on, report}
 */
export function solveGrasp(col, anchor, grip = {}, side = 'R', scale = 1) {
  const G = GRASP3[grip.grasp || 'grip'];
  let f = norm(G.f), n = norm(G.n);
  const twist = grip.twist ?? G.twist ?? 0; // in the palm plane, + turns the fingers toward the thumb side
  if (twist) f = rotAx(f, n, -twist);
  if (grip.roll) n = rotAx(n, f, grip.roll);
  const lean = (G.lean ?? 0) + (grip.lean ?? 0); // about s; - turns the back of the hand toward the wrist side (wraps the back strap)
  if (lean) { const s0 = cross(f, n); f = rotAx(f, s0, lean); n = rotAx(n, s0, lean); }
  const off = grip.off ? [grip.off[2] ?? 0, grip.off[1] ?? 0, -(grip.off[0] ?? 0)] : [0, 0, 0];
  const A = add(add(anchor, G.palm), off);
  const th = (grip.gloved ? HAND3.palm.thGlove : HAND3.palm.th) * scale;
  const cup = grip.cup ?? G.cup ?? CUP0;
  const pad = (H) => { const P = frameMap(H), m = side === 'L' ? -1 : 1, o = []; for (const a of [-2.75, 0, 2.75]) for (const b of [-3.25, 0, 3.25]) o.push(P([a * m * scale, b * scale, th / 2 + cupC(b, cup) * scale])); return o; };
  // palm volume samples (5 x 6 over the palm, radius = half its thickness): the seat may not sink them
  const palmVol = (Hc) => { const P = frameMap(Hc), m = side === 'L' ? -1 : 1, o = []; for (let i = 0; i < 5; i++) for (let k = 0; k < 6; k++) o.push(P([(-2.9 + i * 1.45) * m * scale, (-3.6 + k * 1.45) * scale, cupC(-3.6 + k * 1.45, cup) * scale])); return o; };
  const hits = (Hc) => pad(Hc).some((p) => col.dist(p, 0.6) <= 0.15) || palmVol(Hc).some((p) => col.dist(p, th / 2 + 0.2) < th / 2 - 0.05);
  const seat = (fv, nv, back = 0) => {
    // coarse 0.5 cm steps to the first contact, then 0.1 cm steps from the last free coarse position
    const at = (d) => handFrame3(sub(A, mul(nv, d)), fv, nv), d0 = 6 + back;
    let d = d0, hit = false;
    for (; d >= -1.5; d -= 0.5) if (hits(at(d))) { hit = true; break; }
    let last = at(Math.max(-1.5, d)), air = !hit;
    if (hit) { for (let e = Math.min(d0, d + 0.5); e >= d - 1e-9; e -= 0.1) { if (hits(at(e))) break; last = at(e); } }
    const near = pad(last).map((p) => col.dist(p, 2)).filter((x) => x <= 0.4).length;
    return { H: last, air, near };
  };
  // 2-3: seat + refine (separable search about f, then about s)
  let best = seat(f, n);
  for (const axis of ['f', 's']) {
    let pick = best, pickRot = 0;
    for (let d = -10; d <= 10; d += 2) {
      if (!d) continue;
      const ax = axis === 'f' ? f : cross(f, n), fv = axis === 'f' ? f : rotAx(f, ax, d), nv = rotAx(n, ax, d);
      const r = seat(fv, nv);
      if (r.near > pick.near || (r.near === pick.near && Math.abs(d) < Math.abs(pickRot) && pickRot)) { pick = r; pickRot = d; }
    }
    best = pick; f = best.H.f; n = best.H.n;
  }
  let H = best.H;
  const report = { palm_air: best.air, blocked: [], air: [], contacts: [] };
  const j = openJoints();
  j.thumb = [20, 0, 0, 0];
  j.cup = cup;
  const L = HAND3.limits, fingers = G.index === 'trigger' ? ['pinky', 'ring', 'middle'] : ['pinky', 'ring', 'middle', 'index'];
  const fs = (name, jj, ex) => handSamples(H, jj, side, scale, [name]).map((s) => ({ ...s, d: col.dist(s.p, s.r + 1.2, ex) }));
  const seg3 = (S, k) => S.filter((s) => s.seg.endsWith(String(k)));
  const touch = (S) => S.some((s) => s.d <= s.r + 0.05);
  const pen = (S) => S.some((s) => s.d < s.r - 0.1);
  // 4. fingers
  for (const name of fingers) {
    if (grip.joints?.[name]) { j[name] = grip.joints[name].slice(); continue; }
    j[name] = [-5, 0, 5, 3];
    let start = fs(name, j);
    if (pen(start)) {
      let free = false;
      for (let sp = -12; sp <= 12 && !free; sp += 4) for (let m = -20; m <= -5 && !free; m += 5) { j[name] = [m, sp, 5, 3]; if (!pen(fs(name, j))) free = true; }
      if (!free) { report.blocked.push(name); j[name] = [G.curl_default[0], 0, G.curl_default[1], G.curl_default[2]]; continue; }
    }
    let touched = false;
    const close = (k, max) => {
      for (let a = j[name][k]; a <= max; a += 2) {
        const nj = { ...j, [name]: j[name].slice() }; nj[name][k] = a;
        if (k === 2) nj[name][3] = Math.min(L.dip[1], 0.67 * a);
        const S = fs(name, nj);
        const segk = k === 0 ? 1 : k === 2 ? 2 : 3;
        if (pen(S)) return true; // keep the last free pose
        j[name] = nj[name];
        if (touch(seg3(S, segk))) return true;
      }
      return false;
    };
    touched = close(0, 90) | 0;
    const t2 = close(2, 105);
    const t3 = close(3, 70);
    touched = touched || t2 || t3;
    if (!touched) { report.air.push(name); }
    // keep away from the previous finger
    const prev = fingers[fingers.indexOf(name) - 1];
    if (prev) {
      for (let k = 0; k < 6; k++) {
        const a = handPose(j, side, scale).find((b) => b.name === `${name}3`), b = handPose(j, side, scale).find((x) => x.name === `${prev}3`);
        if (segDist(a.p0, a.p1, b.p0, b.p1) >= 0.7 * (a.r0 + b.r0)) break;
        j[name][1] = Math.min(L.spread[1], j[name][1] + (name === 'index' || name === 'middle' ? 2 : -2));
      }
    }
  }
  // 5. trigger finger (two variants)
  let trigger_on = null;
  if (G.index === 'trigger') {
    if (grip.joints?.index) j.index = grip.joints.index.slice();
    else {
      j.index = [10, 6, 12, 6];
      for (let k = 0; k < 20 && pen(fs('index', j)); k++) { j.index[0] = Math.max(-20, j.index[0] - 2); j.index[2] = Math.max(0, j.index[2] - 2); if (j.index[0] <= -20) j.index[1] = Math.min(12, j.index[1] + 2); }
    }
    const trig = col.trigger;
    if (trig) {
      const ex = new Set(['trigger']);
      let bestT = null;
      for (let m = -10; m <= 70; m += 2) for (let p = 0; p <= 100; p += 4) for (const sp of [-8, -4, 0, 4, 8]) {
        const nj = { ...j, index: [m, sp, p, 0.5 * p] };
        const b = handPose(nj, side, scale).find((x) => x.name === 'index3'), P = frameMap(H);
        const padPt = P(add(add(b.p0, mul(sub(b.p1, b.p0), 0.6)), mul(b.palmar, b.r0)));
        const d = len(sub(padPt, trig));
        if (bestT && d >= bestT.d) continue;
        if (pen(fs('index', nj, ex))) continue;
        bestT = { d, joints: nj.index };
      }
      if (bestT) { trigger_on = bestT.joints; report.trigger = r2(bestT.d); if (bestT.d > 0.8) report.trigger_miss = true; }
    }
  }
  // 6. thumb
  if (grip.joints?.thumb) j.thumb = grip.joints.thumb.slice();
  else {
    // grid search over the 4 thumb angles: no penetration, most segments in contact, tip toward the
    // grasp's thumb direction (anatomical a = thumb side, b = fingers, c = palm normal), then a local refine
    const mode = G.thumb, m = side === 'L' ? -1 : 1;
    const want = norm(G.thumb_dir || (mode === 'wrap' ? [-0.3, 0.6, 0.7] : mode === 'forward' ? [0.55, 0.8, 0.1] : mode === 'over' ? [0, 0.3, 1] : [-0.3, 0.7, 0.6]));
    const cmc = [HAND3.cmc[0] * m, HAND3.cmc[1], HAND3.cmc[2] + cupC(HAND3.cmc[1], cup)];
    const evalT = (t) => {
      const nj = { ...j, thumb: t }, S = fs('thumb', nj);
      // the thenar (thumb1) is soft and may press 0.2 cm into the part; thumb2 / thumb3 0.1 cm
      let pn = 0; const seg = [9, 9, 9];
      for (const q of S) { const k = +q.seg.slice(-1) - 1; pn = Math.max(pn, q.r - q.d - (k === 0 ? 0.1 : 0)); seg[k] = Math.min(seg[k], q.d - q.r); }
      if (pn > 0.1) { if (!least || pn < least.pn) least = { t, pn }; return null; }
      const bones = handPose(nj, side, scale), tip = bones.find((x) => x.name === 'thumb3').p1, v = norm(sub(tip, mul(cmc, scale)));
      const dir = v[0] * m * want[0] + v[1] * want[1] + v[2] * want[2];
      const con = seg.filter((d) => d <= 0.15).length;
      // pad toward the held part: the pad side of thumb2 / thumb3 nearer the gun than the nail side
      let face = 0; const PF = frameMap(H);
      for (const b of bones) {
        if (b.name !== 'thumb2' && b.name !== 'thumb3') continue;
        const mid = mul(add(b.p0, b.p1), 0.5), dp = col.dist(PF(add(mid, mul(b.palmar, b.r0))), 3), dn = col.dist(PF(sub(mid, mul(b.palmar, b.r0))), 3);
        face += Math.max(-1, Math.min(1, ((Math.min(dn, 3) - Math.min(dp, 3)) / (2 * b.r0)))) / 2;
      }
      return con + 1.2 * dir + 0.8 * face + (seg[2] <= 0.15 ? 1 : 0) - 0.05 * Math.max(0, Math.min(...seg) - 0.15);
    };
    let best = null, least = null;
    for (let abd = 0; abd <= 60; abd += 10) for (let opp = -10; opp <= 50; opp += 10) for (let tm = 0; tm <= 55; tm += 11) for (let ip = 0; ip <= 80; ip += 16) {
      const t = [abd, opp, tm, ip], sc = evalT(t);
      if (sc !== null && (!best || sc > best.sc + 1e-9)) best = { t, sc };
    }
    if (best) {
      for (let pass = 0; pass < 2; pass++) {
        const st = pass ? 2 : 5, b0 = best.t;
        for (const d0 of [-st, 0, st]) for (const d1 of [-st, 0, st]) for (const d2 of [-st, 0, st]) for (const d3 of [-st, 0, st]) {
          const t = clampJoints({ ...j, thumb: [b0[0] + d0, b0[1] + d1, b0[2] + d2, b0[3] + d3] }).thumb, sc = evalT(t);
          if (sc !== null && sc > best.sc + 1e-9) best = { t, sc };
        }
      }
      j.thumb = best.t;
    } else { j.thumb = least ? least.t : [20, 0, 0, 0]; report.blocked.push('thumb'); } // no free pose: the least penetrating one
  }
  if (grip.curl !== undefined) for (const fn of FINGER_NAMES) { if (fn === 'index' && G.index === 'trigger') continue; j[fn] = [j[fn][0] * grip.curl, j[fn][1], j[fn][2] * grip.curl, j[fn][3] * grip.curl]; }
  const joints = clampJoints(j);
  // 7. report
  const S = handSamples(H, joints, side, scale).map((s) => ({ ...s, d: col.dist(s.p, s.r + 1.2) }));
  const perSeg = new Map();
  for (const s of S) perSeg.set(s.seg, Math.min(perSeg.get(s.seg) ?? Infinity, s.d - s.r));
  report.contacts = [...perSeg].filter(([k, v]) => k !== 'palm' && v <= 0.15).map(([k]) => k);
  report.penetration = r2(Math.max(0, ...S.filter((s) => !(G.index === 'trigger' && s.seg.startsWith('index'))).map((s) => s.r - s.d)));
  const padD = pad(H).map((p) => col.dist(p, 3)).sort((a, b) => a - b);
  report.palm_gap = r2(Math.min(9, padD[2])); // the seated third of the pad: narrow grips leave the outer pads in the air
  report.finger_contacts = new Set(report.contacts.map((c) => c.replace(/\d$/, '')).filter((c) => c !== 'thumb')).size;
  return { H, joints, trigger_on, report, grasp: grip.grasp || 'grip', node: G.node };
}
function segDist(p1, q1, p2, q2) {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2), a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s, t; const c = dot(d1, r), b = dot(d1, d2), den = a * e - b * b;
  s = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
  t = (b * s + f) / e;
  if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); } else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
  return len(sub(add(p1, mul(d1, s)), add(p2, mul(d2, t))));
}

/** Solve with the plan's fallback (one retry: palm back 0.4 along -n, roll +-6). Never throws. */
export function solveGraspSafe(col, anchor, grip, side, scale) {
  let r;
  try { r = solveGrasp(col, anchor, grip, side, scale); } catch (e) { r = null; }
  const bad = (x) => !x || x.report.penetration > 0.35 || x.report.finger_contacts < 2;
  if (bad(r)) {
    // retries: a flatter palm (the cupped heel / thumb base can sink into a tang), then the plan's roll +-6
    const G0 = GRASP3[grip.grasp || 'grip'], cup0 = grip.cup ?? G0.cup ?? CUP0;
    const down = (d) => [(grip.off?.[0] ?? 0), (grip.off?.[1] ?? 0) - d, grip.off?.[2] ?? 0];
    const tries = [...(cup0 > 0.03 ? [['cup', { cup: cup0 / 2 }]] : []), ...(cup0 > 0 ? [['cup', { cup: 0 }]] : []), ...[6, -6].map((roll) => [`roll ${roll}`, { off: down(0.4), roll: (grip.roll ?? 0) + roll }]), ['down 0.8', { off: down(0.8), cup: 0 }], ['up 1', { off: down(-1) }], ['fwd 1', { off: [(grip.off?.[0] ?? 0) + 1, grip.off?.[1] ?? 0, grip.off?.[2] ?? 0] }]];
    for (const [name, o] of tries) {
      let q; try { q = solveGrasp(col, anchor, { ...grip, ...o }, side, scale); } catch { q = null; }
      if (q && (!r || bad(r) && !bad(q) || (q.report.penetration < r.report.penetration && q.report.finger_contacts >= r.report.finger_contacts))) { r = q; r.report.retry = name === 'cup' ? `cup ${o.cup}` : name; }
      if (!bad(r)) break;
    }
  }
  if (!r) {
    const G = GRASP3[grip.grasp || 'grip'];
    const H = handFrame3(add(anchor, G.palm), G.f, G.n), j = openJoints();
    for (const f of FINGER_NAMES) j[f] = [G.curl_default[0], 0, G.curl_default[1], G.curl_default[2]];
    r = { H, joints: j, trigger_on: null, report: { fallback: true, contacts: [], air: FINGER_NAMES, penetration: 0, palm_gap: 9, finger_contacts: 0 }, grasp: grip.grasp || 'grip', node: G.node };
  }
  return r;
}

// ---------- looks ----------
const SKIN_TONES = { light: 'skin_light', mid: 'skin_mid', dark: 'skin_dark' };
/** arms look -> material ids per region. */
export function armsLook(arms = {}) {
  const tone = SKIN_TONES[arms.skin] || (typeof arms.skin === 'string' && arms.skin.startsWith('#') ? arms.skin : 'skin_mid');
  const skin = mat3(tone);
  const palmSkin = mat3(SKIN_TONES[arms.skin] ? `${SKIN_TONES[arms.skin]}_palm` : typeof arms.skin === 'string' && arms.skin.startsWith('#') ? arms.skin : 'skin_mid_palm');
  const glove = arms.glove ?? 'fingerless_leather';
  const gloveBack = mat3(arms.glove_color ?? (glove === 'fingerless_knit' ? 'glove_knit' : glove === 'wraps' ? 'bandage' : 'glove_leather'));
  const glovePalm = mat3(glove === 'fingerless_knit' ? 'glove_knit' : glove === 'wraps' ? 'bandage' : 'glove_palm');
  const sleeve = arms.sleeve ?? 'canvas_jacket';
  const sleeveM = mat3(arms.sleeve_color ?? (sleeve === 'wool' ? 'sleeve_wool' : sleeve === 'hoodie' ? 'sleeve_wool' : 'sleeve_canvas'));
  return { skin, palmSkin, glove, gloveBack, glovePalm, strap: mat3('glove_strap'), seam: mat3('glove_seam'), nail: mat3('nail'), sleeve, sleeveM, cuff: mat3('cuff'), bandage: mat3('bandage'), wraps: !!arms.wraps, scale: arms.scale ?? 1, watch: !!arms.watch, clavicle: { ...CLAVICLE3, ...(arms.clavicle || {}) } };
}
/** fp3 shoulder offsets (eye cm) over fparms SHOULDER: the support shoulder drops 6 cm so a
 * long gun's support elbow leaves the frame (G6) instead of floating above its bottom edge. */
export const CLAVICLE3 = { R: [0, 0, 0], L: [0, -6, 0] };

// ---------- meshes ----------
function Builder() {
  const pos = [], nrm = [], rest = [], idx = [], mat = [], seg = [], part = [], parts = [];
  return {
    pos, nrm, rest, idx, mat, seg, part, parts,
    v(p, n, r) { pos.push(...p); nrm.push(...n); rest.push(...r); return pos.length / 3 - 1; },
    // winding from the vertex normals (front = CCW about the outward normal): mirrored bones stay correct
    t(a, b, c, m, s, pid) {
      const A = a * 3, Bv = b * 3, C = c * 3, ux = pos[Bv] - pos[A], uy = pos[Bv + 1] - pos[A + 1], uz = pos[Bv + 2] - pos[A + 2], vx = pos[C] - pos[A], vy = pos[C + 1] - pos[A + 1], vz = pos[C + 2] - pos[A + 2];
      const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
      const nx = nrm[A] + nrm[Bv] + nrm[C], ny = nrm[A + 1] + nrm[Bv + 1] + nrm[C + 1], nz = nrm[A + 2] + nrm[Bv + 2] + nrm[C + 2];
      if (gx * nx + gy * ny + gz * nz < 0) idx.push(a, c, b); else idx.push(a, b, c);
      mat.push(m); seg.push(s); part.push(pid);
    },
    newPart(minor) { parts.push({ minor, thin: minor < 0.45 }); return parts.length - 1; },
  };
}
/**
 * Tube along a path of rings: rings = [{c (centre), x, y (section axes), rx, ry, rest:{c, x, y, z}}];
 * matOf(localNormal, ringIndex, sideIndex) -> material, segOf -> seg. Caps optional.
 */
function ringTube(B, rings, sides, matOf, segOf, pid, bone, flip, caps = [true, true]) {
  const base = [];
  for (let i = 0; i < rings.length; i++) {
    const R = rings[i], ids = [];
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * 2 * Math.PI, ca = Math.cos(a), sa = Math.sin(a);
      const sx = Math.sign(ca) * Math.abs(ca) ** (2 / (R.e || 2)), sy = Math.sign(sa) * Math.abs(sa) ** (2 / (R.e || 2));
      const p = add(R.c, add(mul(R.x, sx * R.rx), mul(R.y, sy * R.ry)));
      const n = norm(add(mul(R.x, ca / R.rx), mul(R.y, sa / R.ry)));
      const lr = [bone * 1000 + sx * R.rx, R.along, sy * R.ry];
      ids.push(B.v(p, n, lr));
    }
    base.push(ids);
  }
  for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < sides; k++) {
    const a = base[i][k], b = base[i][(k + 1) % sides], c = base[i + 1][(k + 1) % sides], d = base[i + 1][k];
    // material / side by the section's outward normal at the face centre (not its angle): a flattened
    // superellipse (the palm) turns its normal toward the flat faces much sooner than its angle
    const ang = ((k + 0.5) / sides) * 2 * Math.PI, R0 = rings[i], nx0 = Math.cos(ang) / R0.rx, ny0 = Math.sin(ang) / R0.ry, nl = Math.hypot(nx0, ny0) || 1, ln = [nx0 / nl, ny0 / nl];
    const m = matOf(ln, i, k), s = segOf(ln, i);
    if (flip) { B.t(a, c, b, m, s, pid); B.t(a, d, c, m, s, pid); } else { B.t(a, b, c, m, s, pid); B.t(a, c, d, m, s, pid); }
  }
  const cap = (i, dir) => {
    const R = rings[i], ctr = B.v(R.c, mul(R.z, dir), [bone * 1000, R.along, 0]);
    for (let k = 0; k < sides; k++) {
      // cap fan: material / side of its rim segment (the rim's interpolated normals carry that side)
      const a = base[i][k], b = base[i][(k + 1) % sides], ang = ((k + 0.5) / sides) * 2 * Math.PI, nx = Math.cos(ang) / R.rx, ny = Math.sin(ang) / R.ry, nl = Math.hypot(nx, ny) || 1;
      const m = matOf([nx / nl, ny / nl], i, k), s = segOf([nx / nl, ny / nl], i); if ((dir < 0) !== flip) B.t(ctr, b, a, m, s, pid); else B.t(ctr, a, b, m, s, pid); }
  };
  if (caps[0]) cap(0, -1);
  if (caps[1]) cap(rings.length - 1, 1);
}
/** Sphere (low poly) at c, radius r. */
function sphere(B, c, r, m, s, pid, bone, flip, sq = [1, 1, 1], axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], palmarM = null) {
  const rings = [], N = 5, S = 8;
  for (let i = 1; i < N; i++) {
    const th = (i / N) * Math.PI, z = Math.cos(th), rr = Math.sin(th);
    rings.push({ c: add(c, mul(axes[2], z * r * sq[2])), x: axes[0], y: axes[1], z: axes[2], rx: Math.max(0.01, rr * r * sq[0]), ry: Math.max(0.01, rr * r * sq[1]), along: z * r });
  }
  rings.reverse();
  // palmarM: the ring y axis is the bone's palmar direction -> palm-side material + seg bit there
  ringTube(B, rings, S, (ln) => (palmarM !== null && ln[1] > 0.25 ? palmarM : m), (ln) => (palmarM !== null && ln[1] > 0.25 ? s | PALM_SIDE : s), pid, bone, flip);
}

/**
 * Hand mesh in hand-local space (a, b, c): a drawable-ready object (local positions; transform with
 * the hand frame). look = armsLook(). Palm side and back side get their own materials; seg carries
 * the palm-side bit (64) and the left bit (128).
 */
export function handMesh(j, look, side = 'R') {
  const B = Builder(), m = side === 'L' ? -1 : 1, flip = side === 'L', LB = side === 'L' ? LEFT : 0, sc = look.scale;
  const gl = look.glove, gloved = gl !== 'none';
  const th = (gloved ? HAND3.palm.thGlove : HAND3.palm.th) * sc;
  const bones = handPose(j, side, sc);
  const isFull = gl === 'full_leather', wraps = gl === 'wraps';
  for (const b of bones) {
    const dir = sub(b.p1, b.p0), L = len(dir), z = norm(dir), y = b.palmar, x = norm(cross(y, z));
    const f = b.name.replace(/\d$/, ''), k = +b.name.slice(-1), thumb = f === 'thumb';
    const gloveTo = isFull ? 9 : thumb ? (k === 1 ? 2 : k === 2 ? 0.5 : 0) : k === 1 ? 0.55 : 0; // fraction of this bone covered by the glove
    const rings = [], nR = 5;
    const g = gloved ? 0.12 : 0;
    for (let i = 0; i < nR; i++) {
      const t = i / (nR - 1), r = b.r0 + (b.r1 - b.r0) * t + (gloved && t < gloveTo ? g : 0);
      rings.push({ c: add(b.p0, mul(dir, t)), x, y, z, rx: r, ry: r * (k === 3 && t > 0.3 ? 0.88 : 1), along: t * L, e: 2.2 });
    }
    // fingertip cap: two shrinking rings
    rings.push({ c: add(b.p1, mul(z, b.r1 * 0.55)), x, y, z, rx: b.r1 * 0.8, ry: b.r1 * 0.7, along: L + b.r1 * 0.55, e: 2 });
    if (k === 3) rings.push({ c: add(b.p1, mul(z, b.r1 * 0.9)), x, y, z, rx: b.r1 * 0.4, ry: b.r1 * 0.35, along: L + b.r1 * 0.9, e: 2 });
    const pid = B.newPart(2 * b.r0);
    const matOf = (ln, i) => {
      const t = Math.min(1, i / (nR - 1)), palmar = ln[1] > 0.25, dorsal = ln[1] < -0.55;
      if (wraps && t < 0.8) return look.bandage;
      if (gloved && t < gloveTo) {
        if (Math.abs(t - gloveTo) < 0.18 && gloveTo < 1) return look.seam;
        return palmar ? look.glovePalm : look.gloveBack;
      }
      if (k === 3 && dorsal && t > 0.55) return look.nail;
      return palmar ? look.palmSkin : look.skin;
    };
    const segOf = (ln) => b.seg | (ln[1] > 0.25 ? PALM_SIDE : 0) | LB;
    ringTube(B, rings, 8, matOf, segOf, pid, b.bone, flip, [true, false]);
    // joint sphere at the proximal joint (hides gaps)
    const jr = 1.06 * Math.max(b.r0, (bones[bones.indexOf(b) - 1]?.r1 ?? 0)) + (gloved && gloveTo > 0 ? g : 0);
    const gj = gloved && (gloveTo > 0 || k === 1), jm = gj ? look.gloveBack : look.skin, jp = gj ? look.glovePalm : look.palmSkin;
    sphere(B, b.p0, jr * (k === 1 ? 0.95 : 1), jm, b.seg | LB, B.newPart(2 * jr), b.bone, flip, [1, 1, 1], [x, y, z], jp);
  }
  // palm: loft of superellipse sections from the wrist to the knuckle line
  const P = HAND3.palm, pid = B.newPart(th), rings = [], cupJ = cupOf(j);
  for (let i = 0; i < 6; i++) {
    const t = i / 5, b = (-P.wrist + t * 9.6) * sc, w = (P.wWrist + (P.wKnuckle - P.wWrist) * t) * sc;
    const bu = b / sc, dc = bu < 1 ? -2 * cupJ * (1 - bu) : 0, zl = Math.hypot(1, dc);
    rings.push({ c: [m * 0.3 * sc, b, cupC(bu, cupJ) * sc], x: [m, 0, 0], y: [0, -dc / zl, 1 / zl], z: [0, 1 / zl, dc / zl], rx: w / 2, ry: th / 2 * (1 - 0.15 * Math.abs(t - 0.5)), along: b, e: 2.3 });
  }
  const palmMat = (ln, i) => {
    const palmar = ln[1] > 0.2;
    if (wraps) return look.bandage;
    if (gloved) { if (!palmar && i <= 1) return look.strap; return palmar ? look.glovePalm : look.gloveBack; }
    return palmar ? look.palmSkin : look.skin;
  };
  ringTube(B, rings, 16, palmMat, (ln) => SEG.palm | (ln[1] > 0.2 ? PALM_SIDE : 0) | LB, pid, 0, flip);
  // thenar + hypothenar pads (palm side), knuckle bumps (back side)
  const padM = gloved ? look.glovePalm : look.palmSkin, backM = gloved ? look.gloveBack : look.skin;
  // pads / knuckles: ring y axis = the palm normal, so the side bit follows each face's normal
  const AX = [[1, 0, 0], [0, 0, 1], [0, -1, 0]];
  const AXc = (b) => { const dc = b < 1 ? -2 * cupJ * (1 - b) : 0, zl = Math.hypot(1, dc); return [[1, 0, 0], [0, -dc / zl, 1 / zl], [0, -1 / zl, -dc / zl]]; }; // tilted with the cup
  sphere(B, [m * 2.2 * sc, -2.2 * sc, th * 0.32 + cupC(-2.2, cupJ) * sc], 2.1 * sc, backM, SEG.palm | LB, B.newPart(1.6 * sc), 0, flip, [1, 0.55, 1.3], AXc(-2.2), padM);
  sphere(B, [m * -2.4 * sc, -1.6 * sc, th * 0.32 + cupC(-1.6, cupJ) * sc], 1.8 * sc, backM, SEG.palm | LB, B.newPart(1.4 * sc), 0, flip, [0.8, 0.5, 1.6], AXc(-1.6), padM);
  for (const f of FINGER_NAMES) { const q = HAND3.mcp[f], ix = f === 'index'; sphere(B, [m * (q[0] + (ix ? 0.35 : 0)) * sc, (q[1] - 0.6) * sc, -th * (ix ? 0.2 : 0.28)], (ix ? 1.15 : 0.95) * sc, backM, SEG.palm | LB, B.newPart(1.8 * sc), 0, flip, [1, 0.75, 1], AX, padM); }
  // thumb web: a flattened loft from the thumb metacarpal to the palm's radial edge, so the thumb grows
  // out of the hand instead of out of a box corner; palm / back side by the ring normal vs the palm normal
  const t1 = bones.find((x) => x.name === 'thumb1'), web = [];
  for (let i = 0; i <= 4; i++) {
    const u = i / 4, T = add(t1.p0, mul(sub(t1.p1, t1.p0), 0.15 + 0.7 * u)), E = [m * 3.3 * sc, (-3.4 + u * 6.2) * sc, cupC(-3.4 + u * 6.2, cupJ) * sc];
    const xa = norm(sub(T, E)), za0 = norm(sub(t1.p1, t1.p0)), yv = sub([0, 0, 1], mul(xa, dot([0, 0, 1], xa)));
    const ya = norm(len(yv) > 0.2 ? yv : cross(za0, xa)), za = cross(xa, ya);
    web.push({ c: mul(add(T, E), 0.5), x: xa, y: ya, z: za, rx: len(sub(T, E)) / 2 + 0.5 * sc, ry: (1.05 - 0.25 * u) * sc, along: u * 6, e: 2.2 });
  }
  const webPalm = gloved ? look.glovePalm : look.palmSkin, webBack = gloved ? look.gloveBack : look.skin;
  ringTube(B, web, 10, (ln) => (ln[1] > 0.25 ? webPalm : webBack), (ln) => SEG.palm | (ln[1] > 0.25 ? PALM_SIDE : 0) | LB, B.newPart(1.6 * sc), 0, flip);
  return finish(B, 2);
}
function finish(B, cls) {
  return { pos: Float32Array.from(B.pos), nrm: Float32Array.from(B.nrm), rest: Float32Array.from(B.rest), rn: Float32Array.from(B.nrm), idx: Uint32Array.from(B.idx), mat: Int16Array.from(B.mat), seg: Uint8Array.from(B.seg), part: Uint16Array.from(B.part), flat: new Uint8Array(B.mat.length), parts: B.parts, cls };
}
/** Transform a local drawable by a 3x4 (positions + normals); rest stays. */
export function xform(d, M) {
  const n = d.pos.length / 3, pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = d.pos[i * 3], y = d.pos[i * 3 + 1], z = d.pos[i * 3 + 2];
    pos[i * 3] = M[0] * x + M[1] * y + M[2] * z + M[3]; pos[i * 3 + 1] = M[4] * x + M[5] * y + M[6] * z + M[7]; pos[i * 3 + 2] = M[8] * x + M[9] * y + M[10] * z + M[11];
    const a = d.nrm[i * 3], b = d.nrm[i * 3 + 1], c = d.nrm[i * 3 + 2];
    pos; nrm[i * 3] = M[0] * a + M[1] * b + M[2] * c; nrm[i * 3 + 1] = M[4] * a + M[5] * b + M[6] * c; nrm[i * 3 + 2] = M[8] * a + M[9] * b + M[10] * c;
  }
  return { ...d, pos, nrm };
}

// ---------- arms ----------
const POLE = { R: [0.35, -1, 0.45], L: [-0.6, -1, 0.2] };
/** Arm solve in eye space: wrist from the hand frame (eye), shoulder + pole -> {S, E, W, reach, flexion, deviation}. */
/** offFrame(E) (optional): true when the elbow E (eye space) is off-frame; an elbow in frame costs 0.6 (G6). */
export function solveArm3(He, side, scale = 1, clavicle = [0, 0, 0], cup = 0, offFrame = null) {
  let S = add(SHOULDER[side === 'L' ? 'l' : 'r'], clavicle);
  // the wrist follows the cupped heel (the cup is partly wrist flexion)
  const W = add(sub(He.O, mul(He.f, HAND3.palm.wrist * scale)), mul(He.n, cupC(-HAND3.palm.wrist, cup) * scale));
  const L1 = 30 * scale, L2 = 29 * scale;
  if (len(sub(W, S)) / (L1 + L2) > 0.97) S = add(S, mul(norm(sub(W, S)), Math.min(6, len(sub(W, S)) - 0.97 * (L1 + L2))));
  let best = null;
  for (let rot = -180; rot < 180; rot += 10) {
    const pole = rotAx(POLE[side], sub(W, S), rot);
    const ik = twoBone(S, W, L1, L2, pole);
    const fa = norm(sub(ik.W, ik.E));
    const flex = Math.abs(Math.asin(Math.max(-1, Math.min(1, dot(fa, He.n))))) / D2R, dev = Math.abs(Math.asin(Math.max(-1, Math.min(1, dot(fa, He.s))))) / D2R;
    // wrist strain, plus a mild preference for the anatomical pole (small rot) and an elbow below the shoulder
    const score = Math.max(flex / 45, dev / 25) + 0.15 * Math.abs(rot) / 180 + (ik.E[1] > S[1] + 4 ? 0.5 : 0) + (offFrame && !offFrame(ik.E) ? 0.6 : 0);
    if (!best || score < best.score - 1e-6) best = { S, ...ik, flexion: r2(flex), deviation: r2(dev), score, rot };
  }
  return best;
}
/** Forearm + upper arm + sleeve mesh in eye space. */
export function armMesh(arm, He, look, side) {
  const B = Builder(), LB = side === 'L' ? LEFT : 0, sc = look.scale;
  const z = norm(sub(arm.W, arm.E)), ref = He.n, y = norm(sub(ref, mul(z, dot(ref, z)))), x = cross(y, z);
  const L = len(sub(arm.W, arm.E)), rings = [], sleeveEnd = look.sleeve === 'bare' ? -1 : look.sleeve === 'rolled' ? 12 : 4.5;
  const glovedCuff = look.glove !== 'none' ? 2.6 : 0; // a fingerless glove closes round the wrist (strap)
  const ds = [0, 1.3, 2.6, 3.4, 4.5, 5.6, 7.5, 10, 13, 16, 19.5, 23, 26.5, L].filter((d) => d <= L);
  for (const d of ds.reverse()) {
    const t = 1 - d / L;
    let rx = (3.1 + (4.4 - 3.1) * (1 - t)) * sc, ry = (2.4 + (4.0 - 2.4) * (1 - t)) * sc;
    const sleeve = d >= sleeveEnd && sleeveEnd >= 0;
    if (sleeve) { const fold = 0.5 + 0.25 * Math.sin((d / 2.4) * Math.PI * 2); rx += fold * sc; ry += fold * sc; }
    else if (d < glovedCuff) { rx += 0.15 * sc; ry += 0.15 * sc; }
    rings.push({ c: add(arm.E, mul(z, L * t)), x, y, z, rx, ry, along: L * t, e: 2.2, sleeve, d });
  }
  const pid = B.newPart(5);
  const foreMat = (ln, i) => {
    const R = rings[i], R2 = rings[Math.min(rings.length - 1, i + 1)], d = (R.d + R2.d) / 2;
    if (R.sleeve && R2.sleeve) return d - sleeveEnd < 1.2 ? look.cuff : look.sleeveM;
    if (d < glovedCuff) return d < 1.2 ? look.strap : look.gloveBack;
    if (look.wraps && side === 'L') return look.bandage;
    return look.skin;
  };
  ringTube(B, rings, 12, foreMat, () => SEG.fore | LB, pid, 20, false, [false, true]);
  // upper arm capsule
  const u = norm(sub(arm.E, arm.S)), uy = norm(sub([0, 1, 0], mul(u, dot([0, 1, 0], u)))), ux = cross(uy, u), UL = len(sub(arm.E, arm.S));
  const ur = [];
  for (let i = 0; i <= 4; i++) { const t = i / 4; ur.push({ c: add(arm.S, mul(u, UL * t)), x: ux, y: uy, z: u, rx: (5.4 - 0.8 * t) * sc + 0.5, ry: (5.4 - 0.8 * t) * sc + 0.5, along: UL * t, e: 2 }); }
  ringTube(B, ur, 12, () => (look.sleeve === 'bare' ? look.skin : look.sleeveM), () => SEG.upper | LB, B.newPart(9), 21, false);
  return finish(B, 1);
}
