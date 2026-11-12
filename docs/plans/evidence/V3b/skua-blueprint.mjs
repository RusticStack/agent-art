// V3b proof asset "Skua": an original 16.8 m twin-boom interceptor, drawn as a blueprint first.
// Big idea: a long sculpted fuselage whose section changes from a round needle nose to a chined lens at the
// cockpit to a wide flat-bottomed tail, two engine booms (hexagonal intakes in front, round nozzles behind) on
// swept arms that blend into both, a bubble canopy, swept fins on the booms. Layers: stepped armour plates on the
// top and the flanks, recess windows with ribs on the booms, intakes and nozzles with glowing cores, panel seams,
// vent rows, markings and glow strips. Every path is a blueprint path (metres; the shared format); the helper
// functions below only write paths (what stamps will do once they exist).
// Run: node docs/plans/evidence/V3b/skua-blueprint.mjs  -> skua.blueprint.json + path counts

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const r3 = (x) => Math.round(x * 1000) / 1000;
const P = (pts) => pts.map(([u, v]) => [r3(u), r3(v)]);
/** A closed outline from a half outline [[z, x>=0], ..] nose to tail, mirrored to -x (top view). */
const sym = (half) => P([...half, ...half.slice().reverse().map(([z, x]) => [z, -x])].filter((p, i, a) => i === 0 || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]));
const flipV = (pts) => pts.map(([u, v]) => [u, -v]).reverse();
const rect = (u0, u1, v0, v1) => P([[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
/** Panel with chamfered corners. */
const panel = (u0, u1, v0, v1, c = 0.06) => P([[u0 + c, v0], [u1 - c, v0], [u1, v0 + c], [u1, v1 - c], [u1 - c, v1], [u0 + c, v1], [u0, v1 - c], [u0, v0 + c]]);
/** Quad from four corners (u,v). */
const quad = (a, b, c, d) => P([a, b, c, d]);
const lerp = (a, b, t) => a + (b - a) * t;

export function skuaBlueprint() {
  const top = [], side = [], front = [];
  const add = (list, p) => { list.push(p); return p; };

  // ---------- masses (hull paths: the same id in top and side) ----------
  const BODY_TOP = [[8.4, 0], [7.4, 0.2], [6.2, 0.42], [4.8, 0.66], [3.2, 0.86], [1.6, 0.98], [0, 1.12], [-1.6, 1.32], [-2.8, 1.46], [-4.4, 1.38], [-5.9, 1.16], [-7.2, 0.98], [-7.6, 0.9]];
  add(top, { id: 'body', pts: sym(BODY_TOP), material: 'shell' });
  add(side, { id: 'body', pts: P([[8.4, 1.32], [7.4, 1.56], [6.2, 1.82], [4.8, 2.1], [3.4, 2.32], [1.6, 2.44], [-0.6, 2.5], [-3, 2.48], [-5.2, 2.4], [-6.8, 2.28], [-7.6, 2.2], [-7.6, 1.2], [-6.6, 1.02], [-4.6, 0.82], [-2.4, 0.66], [0, 0.6], [2.2, 0.64], [4.2, 0.76], [6, 0.94], [7.4, 1.14]]), material: 'shell' });
  // booms: x 3.9..5.4, intake face at z 2.6, nozzle at z -6.9
  const BOOM_HALF = (s) => P([[2.9, s * 3.98], [2.2, s * 3.84], [1.0, s * 3.76], [-1.2, s * 3.72], [-3.4, s * 3.76], [-5.0, s * 3.9], [-6.2, s * 4.0], [-6.9, s * 4.06], [-6.9, s * 5.16], [-6.2, s * 5.22], [-5.0, s * 5.34], [-3.4, s * 5.5], [-1.2, s * 5.52], [1.0, s * 5.44], [2.2, s * 5.36], [2.9, s * 5.26]]);
  const BOOM_SIDE = P([[2.9, 1.02], [2.9, 2.12], [1.6, 2.3], [-0.6, 2.4], [-3.4, 2.38], [-5.2, 2.26], [-6.4, 2.14], [-6.9, 2.1], [-6.9, 1.02], [-6.4, 0.98], [-5.2, 0.9], [-3.4, 0.82], [-0.6, 0.8], [1.6, 0.88], [2.6, 0.98]]);
  for (const [id, s] of [['boom_r', 1], ['boom_l', -1]]) { add(top, { id, pts: s > 0 ? BOOM_HALF(1) : flipV(BOOM_HALF(1)), material: 'shell' }); add(side, { id, pts: BOOM_SIDE, material: 'shell' }); }
  // arms: swept, from the body shoulder to the inner boom flank; a thin lens in the side view
  const ARM = P([[-0.4, 0.7], [-2.4, 4.3], [-4.9, 4.3], [-4.7, 0.7]]);
  for (const [id, s] of [['arm_r', 1], ['arm_l', -1]]) { add(top, { id, pts: s > 0 ? ARM : flipV(ARM), material: 'shell' }); add(side, { id, pts: P([[-0.4, 1.78], [-2.6, 2.02], [-4.9, 1.92], [-4.9, 1.6], [-2.6, 1.5], [-0.4, 1.6]]), material: 'shell' }); }
  // canopy bubble (glass), dorsal spine fairing
  add(top, { id: 'canopy', pts: sym([[4.9, 0], [4.3, 0.3], [3.2, 0.5], [1.8, 0.56], [0.6, 0.5], [0, 0.36], [-0.3, 0]].map(([z, x]) => [z, x])).filter((p, i, a) => i === 0 || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]), material: 'glass' });
  add(side, { id: 'canopy', pts: P([[4.9, 2.08], [4.0, 2.56], [2.8, 2.86], [1.4, 2.96], [0.2, 2.84], [-0.3, 2.42], [-0.3, 2.2], [4.9, 1.96]]), material: 'glass' });
  add(top, { id: 'spine', pts: sym([[-0.2, 0], [-0.6, 0.36], [-5.6, 0.42], [-7.2, 0.3], [-7.6, 0]]), material: 'core' });
  add(side, { id: 'spine', pts: P([[-0.2, 2.3], [-0.9, 2.72], [-5.2, 2.74], [-7.0, 2.56], [-7.6, 2.3], [-7.6, 2.0], [-0.2, 2.0]]), material: 'core' });
  // fins on the booms (faceted), ventral strakes
  for (const [id, s] of [['fin_r', 1], ['fin_l', -1]]) {
    add(top, { id, pts: rect(-6.75, -3.9, s > 0 ? 4.54 : -4.66, s > 0 ? 4.66 : -4.54), material: 'shell' });
    add(side, { id, pts: P([[-6.75, 2.0], [-3.9, 2.1], [-4.9, 2.7], [-6.0, 3.52], [-6.75, 3.56]]), material: 'shell' });
    add(front, { id, pts: rect(s > 0 ? 4.54 : -4.66, s > 0 ? 4.66 : -4.54, 2.0, 3.56), material: 'shell' });
  }

  // ---------- landing gear (faceted from side + front) ----------
  const GEAR = [['gear_n', 5.4, 0, 0.84, 0.26], ['gear_r', -1.6, 4.6, 0.84, 0.34], ['gear_l', -1.6, -4.6, 0.84, 0.34]];
  for (const [id, z, x, yTop, r] of GEAR) {
    add(side, { id: `${id}_leg`, pts: quad([z - 0.09, r], [z + 0.09, r], [z + 0.12, yTop + 0.05], [z - 0.12, yTop + 0.05]), material: 'core' });
    add(front, { id: `${id}_leg`, pts: rect(x - 0.08, x + 0.08, r, yTop + 0.05), material: 'core' });
    add(side, { id: `${id}_wheel`, pts: [{ c: [z, r], r, a0: 0, a1: 360, n: 16 }], material: 'rubber' });
    add(front, { id: `${id}_wheel`, pts: rect(x - (id === 'gear_n' ? 0.12 : 0.2), x + (id === 'gear_n' ? 0.12 : 0.2), 0, 2 * r), material: 'rubber' });
    add(side, { id: `${id}_strut`, pts: quad([z - 0.26, yTop - 0.05], [z - 0.2, yTop - 0.05], [z + 0.05, r + 0.18], [z - 0.02, r + 0.2]), material: 'mid' });
    add(front, { id: `${id}_strut`, pts: rect(x - 0.05, x + 0.05, r + 0.18, yTop - 0.05), material: 'mid' });
  }

  // ---------- top view layers on the body: stepped plates along the spine and shoulders ----------
  const D_TOP = [1.2, 3.4];
  // spine plates either side of the spine fairing, two steps: a base plate and a raised inner plate
  const zs = [6.6, 5.4, 4.2];
  for (let i = 0; i + 1 < zs.length; i++) {
    for (const s of [1, -1]) {
      const a = zs[i] - 0.06, b = zs[i + 1] + 0.06, w0 = lerp(0.18, 0.5, i / 2), w1 = lerp(0.3, 0.62, i / 2);
      add(top, { id: `nose_plate_${i}_${s > 0 ? 'r' : 'l'}`, pts: s > 0 ? quad([a, 0.06], [b, 0.06], [b, w1], [a, w0]) : flipV(quad([a, 0.06], [b, 0.06], [b, w1], [a, w0])), depth: D_TOP, t: 0.035, material: 'shell2', layer: 1 });
    }
  }
  // shoulder plates behind the canopy: three rows of stepped plates on each side
  const SH = [[-0.5, -1.7], [-1.8, -3.0], [-3.1, -4.3], [-4.4, -5.5], [-5.6, -6.6]];
  SH.forEach(([a, b], i) => {
    for (const s of [1, -1]) {
      const inner = 0.5, outer = lerp(1.22, 0.96, i / 4);
      const base = panel(b, a, inner, outer, 0.08), raised = panel(b + 0.12, a - 0.12, inner + 0.1, outer - 0.16, 0.06);
      add(top, { id: `shoulder_${i}_${s > 0 ? 'r' : 'l'}`, pts: s > 0 ? base : flipV(base), depth: D_TOP, t: 0.03, material: 'shell2', layer: 1 });
      add(top, { id: `shoulder_${i}_${s > 0 ? 'r' : 'l'}_step`, pts: s > 0 ? raised : flipV(raised), depth: D_TOP, t: 0.03, material: 'shell', layer: 2 });
      // a vent row on every other plate
      if (i % 2 === 0) for (let q = 0; q < 5; q++) { const z0 = b + 0.25 + q * ((a - b - 0.5) / 5); const v = rect(z0, z0 + 0.08, inner + 0.22, outer - 0.3); add(top, { id: `shoulder_${i}_${s > 0 ? 'r' : 'l'}_vent_${q}`, op: 'line', pts: s > 0 ? v : flipV(v), depth: D_TOP, material: 'dark', layer: 3 }); }
    }
  });
  // dorsal machinery: recess windows in the spine fairing with ribs inside
  for (let i = 0; i < 4; i++) {
    const a = -1.2 - i * 1.3, b = a - 0.95;
    add(top, { id: `spine_bay_${i}`, op: 'cut', pts: panel(b, a, -0.26, 0.26, 0.05), depth: [2.2, 3.4], material: 'dark', layer: 1 });
    for (let q = 0; q < 4; q++) { const z0 = b + 0.14 + q * 0.2; add(top, { id: `spine_bay_${i}_rib_${q}`, pts: rect(z0, z0 + 0.06, -0.22, 0.22), depth: [2.2, 3.4], t: 0.02, material: 'mid', layer: 2 }); }
    add(top, { id: `spine_bay_${i}_core`, op: 'line', pts: rect(b + 0.1, a - 0.1, -0.03, 0.03), depth: [2.2, 3.4], material: 'emissive', layer: 3 });
  }
  // arms: two plates each and a leading-edge strip
  for (const s of [1, -1]) {
    const L = (pts) => (s > 0 ? P(pts) : flipV(P(pts)));
    add(top, { id: `arm_${s > 0 ? 'r' : 'l'}_plate_0`, pts: L([[-0.9, 1.4], [-1.9, 3.1], [-3.0, 3.1], [-2.2, 1.4]]), depth: [1.6, 3], t: 0.03, material: 'shell2', layer: 1 });
    add(top, { id: `arm_${s > 0 ? 'r' : 'l'}_plate_1`, pts: L([[-2.4, 1.4], [-3.2, 3.1], [-4.4, 3.1], [-4.3, 1.4]]), depth: [1.6, 3], t: 0.03, material: 'shell2', layer: 1 });
    add(top, { id: `arm_${s > 0 ? 'r' : 'l'}_edge`, op: 'line', pts: L([[-0.55, 1.0], [-2.35, 4.15], [-2.5, 4.15], [-0.75, 1.0]]), depth: [1.6, 3], material: 'accent', layer: 1 });
    for (let q = 0; q < 6; q++) { const z0 = -1.4 - q * 0.42; add(top, { id: `arm_${s > 0 ? 'r' : 'l'}_seam_${q}`, op: 'line', pts: L([[z0, 1.3], [z0 - 0.02, 1.3], [z0 - 0.9, 3.2], [z0 - 0.88, 3.2]]), depth: [1.6, 3], material: 'dark', layer: 2 }); }
  }
  // booms, top: armour plates, intake lip, exhaust shroud, glow strip
  for (const s of [1, -1]) {
    const L = (pts) => (s > 0 ? P(pts) : flipV(P(pts)));
    const n = s > 0 ? 'r' : 'l';
    const cuts = [[2.3, 0.6], [0.4, -1.4], [-1.6, -3.2], [-3.4, -4.9]];
    cuts.forEach(([a, b], i) => {
      add(top, { id: `boom_${n}_plate_${i}`, pts: L(panel(b, a, 4.08, 5.12, 0.08)), depth: [1.5, 3], t: 0.035, material: i % 2 ? 'shell2' : 'shell', layer: 1 });
      add(top, { id: `boom_${n}_plate_${i}_step`, pts: L(panel(b + 0.2, a - 0.2, 4.3, 4.9, 0.06)), depth: [1.5, 3], t: 0.03, material: 'shell', layer: 2 });
      for (let q = 0; q < 3; q++) add(top, { id: `boom_${n}_plate_${i}_bolt_${q}`, op: 'line', pts: L(rect(a - 0.12 - q * 0.04, a - 0.1 - q * 0.04, 4.16 + q * 0.38, 4.2 + q * 0.38)), depth: [1.5, 3], material: 'dark', layer: 3 });
    });
    add(top, { id: `boom_${n}_shroud`, pts: L(panel(-6.85, -5.1, 4.02, 5.18, 0.1)), depth: [1.5, 3], t: 0.05, material: 'core', layer: 1 });
    for (let q = 0; q < 7; q++) add(top, { id: `boom_${n}_shroud_fin_${q}`, op: 'line', pts: L(rect(-6.7 + q * 0.22, -6.62 + q * 0.22, 4.18, 5.02)), depth: [1.5, 3], material: 'dark', layer: 2 });
    add(top, { id: `boom_${n}_glow`, op: 'line', pts: L(rect(-4.9, 0.4, 4.6, 4.66)), depth: [1.5, 3], material: 'emissive', layer: 3 });
  }
  // ---------- underside (top view paths seen from below: depth [-1, 0.95] = a ray from below) ----------
  const D_UNDER = [-1, 0.95];
  for (let i = 0; i < 6; i++) { const a = 5.8 - i * 2.1, b = a - 1.85; add(top, { id: `keel_plate_${i}`, pts: panel(b, a, -0.55, 0.55, 0.08), depth: D_UNDER, t: 0.012, lift: 0.003, material: i % 2 ? 'shell2' : 'mid', layer: 1 }); add(top, { id: `keel_plate_${i}_seam`, op: 'line', pts: rect(b + 0.1, a - 0.1, -0.015, 0.015), depth: D_UNDER, material: 'dark', layer: 2 }); }
  add(top, { id: 'nose_bay', op: 'cut', pts: panel(4.7, 6.1, -0.22, 0.22, 0.04), depth: D_UNDER, material: 'dark', layer: 2 });
  add(top, { id: 'weapon_bay', op: 'cut', pts: panel(-3.6, 0.4, -0.42, 0.42, 0.08), depth: D_UNDER, material: 'dark', layer: 2 });
  for (let q = 0; q < 2; q++) add(top, { id: `weapon_store_${q}`, pts: rect(-3.4, 0.1, -0.3 + q * 0.38, -0.08 + q * 0.38), depth: D_UNDER, t: 0.02, lift: 0.003, material: q ? 'steel' : 'accent', layer: 3 });
  for (const s of [1, -1]) {
    const L = (pts) => (s > 0 ? P(pts) : flipV(P(pts))), n = s > 0 ? 'r' : 'l';
    for (let i = 0; i < 4; i++) { const a = 2.4 - i * 2.2, b = a - 2.0; add(top, { id: `boom_${n}_belly_${i}`, pts: L(panel(b, a, 4.18, 5.06, 0.08)), depth: [-1, 0.95], t: 0.03, material: i % 2 ? 'mid' : 'shell2', layer: 1 }); }
    add(top, { id: `boom_${n}_gear_door`, op: 'cut', pts: L(panel(-2.3, -0.9, 4.38, 4.86, 0.04)), depth: [-1, 0.95], material: 'dark', layer: 2 });
    for (let q = 0; q < 6; q++) add(top, { id: `boom_${n}_belly_vent_${q}`, op: 'line', pts: L(rect(-4.4 - q * 0.18, -4.32 - q * 0.18, 4.3, 4.94)), depth: [-1, 0.95], material: 'dark', layer: 2 });
    add(top, { id: `arm_${n}_under`, pts: L([[-1.0, 1.4], [-2.4, 3.6], [-4.2, 3.6], [-4.0, 1.4]]), depth: [0.6, 1.62], t: 0.025, material: 'mid', layer: 1 });
  }
  // body panel seams across the top (lines), a nose marking and the accent stripe
  for (let q = 0; q < 9; q++) { const z0 = 7.6 - q * 0.33; const w = 0.1 + q * 0.08; add(top, { id: `nose_seam_${q}`, op: 'line', pts: rect(z0, z0 + 0.02, -w, w), depth: D_TOP, material: 'dark', layer: 2 }); }
  add(top, { id: 'nose_stripe', op: 'line', pts: P([[8.0, -0.04], [6.0, -0.04], [6.0, 0.04], [8.0, 0.04]]), depth: D_TOP, material: 'accent', layer: 2 });
  for (const s of [1, -1]) for (let q = 0; q < 6; q++) { const z0 = -0.7 - q * 1.05; add(top, { id: `body_seam_${s > 0 ? 'r' : 'l'}_${q}`, op: 'line', pts: s > 0 ? rect(z0, z0 + 0.025, 0.46, 1.28 - q * 0.04) : flipV(rect(z0, z0 + 0.025, 0.46, 1.28 - q * 0.04)), depth: D_TOP, material: 'dark', layer: 3 }); }

  // ---------- side view layers: flanks of the body and the booms (mirror: both sides) ----------
  const D_SIDE = [0.3, 1.9]; // the body flank only (a ray from x 2.4: the booms start at 3.7)
  // canopy frame: bars over the glass
  const CAN = [[4.9, 2.08], [4.0, 2.56], [2.8, 2.86], [1.4, 2.96], [0.2, 2.84], [-0.3, 2.42]];
  const canTop = (z) => { for (let i = 0; i + 1 < CAN.length; i++) { const [z0, y0] = CAN[i], [z1, y1] = CAN[i + 1]; if (z <= z0 && z >= z1) return y0 + ((y1 - y0) * (z - z0)) / (z1 - z0); } return 2.1; };
  for (const [q, [a, b]] of [[4.2, 4.3], [2.9, 3.0], [1.5, 1.6], [0.1, 0.2]].entries()) add(side, { id: `canopy_bar_${q}`, pts: P([[a, 2.0], [b, 2.0], [b, canTop(b) + 0.03], [a, canTop(a) + 0.03]]), depth: [0.05, 0.8], t: 0.025, mirror: true, material: 'core', layer: 3, on: 'canopy' });
  add(side, { id: 'canopy_sill', pts: P([[4.7, 2.04], [-0.3, 2.22], [-0.3, 2.3], [4.6, 2.12]]), depth: [0.05, 0.9], t: 0.03, mirror: true, material: 'core', layer: 3, on: 'canopy' });
  // body flank: chine strip, stepped plates, an access hatch, a vent bank, stencils
  add(side, { id: 'chine_strip', pts: P([[7.6, 1.36], [-7.4, 1.5], [-7.4, 1.56], [7.6, 1.42]]), depth: D_SIDE, t: 0.025, mirror: true, material: 'accent', layer: 1 });
  const FL = [[6.4, 4.8], [4.6, 3.0], [2.8, 1.0], [0.8, -1.2], [-1.4, -3.2], [-3.4, -5.0], [-5.2, -7.2]];
  // the body's side outline: plates stay inside it (lowest top / highest bottom over the plate's length)
  const BS = side.find((p) => p.id === 'body').pts;
  const spanZ = (z) => { let lo = Infinity, hi = -Infinity; for (let i = 0, j = BS.length - 1; i < BS.length; j = i++) { const A = BS[j], B = BS[i]; if ((A[0] - z) * (B[0] - z) > 0 || A[0] === B[0]) continue; const y = A[1] + ((B[1] - A[1]) * (z - A[0])) / (B[0] - A[0]); lo = Math.min(lo, y); hi = Math.max(hi, y); } return [lo, hi]; };
  const inBody = (a, b) => { let lo = -Infinity, hi = Infinity; for (let q = 0; q <= 8; q++) { const s = spanZ(lerp(a, b, q / 8)); lo = Math.max(lo, s[0]); hi = Math.min(hi, s[1]); } return [lo, hi]; };
  FL.forEach(([a, b], i) => {
    const [blo, bhi] = inBody(b, a);
    const yt = Math.min(lerp(1.98, 2.28, Math.min(1, i / 3)) - (i > 4 ? 0.06 : 0), bhi - 0.08), yb = Math.max(lerp(1.0, 0.78, Math.min(1, i / 3)), blo + 0.04);
    add(side, { id: `flank_${i}_upper`, pts: panel(b, a, Math.min(1.6, yt - 0.22), Math.min(yt, i === 2 || i === 3 ? 2.02 : yt), 0.07), depth: D_SIDE, t: 0.03, mirror: true, material: i % 2 ? 'shell2' : 'shell', layer: 1 });
    add(side, { id: `flank_${i}_lower`, pts: panel(b, a, Math.min(yb + 0.06, 1.1), 1.3, 0.07), depth: D_SIDE, t: 0.03, mirror: true, material: 'shell2', layer: 1 });
    if (i >= 1 && i <= 5) add(side, { id: `flank_${i}_step`, pts: panel(b + 0.25, a - 0.25, 1.66, 1.92, 0.05), depth: D_SIDE, t: 0.025, mirror: true, material: 'shell', layer: 2 });
  });
  for (let q = 0; q < 8; q++) { const z0 = -3.3 - q * 0.2; add(side, { id: `flank_vent_${q}`, op: 'line', pts: rect(z0, z0 + 0.09, 0.98, 1.22), depth: D_SIDE, mirror: true, material: 'dark', layer: 3 }); }
  add(side, { id: 'hatch', op: 'cut', pts: panel(-0.9, 0.5, 0.86, 1.26, 0.06), depth: D_SIDE, mirror: true, material: 'dark', layer: 2 });
  add(side, { id: 'hatch_handle', pts: rect(-0.4, 0.0, 1.0, 1.06), depth: D_SIDE, t: 0.02, mirror: true, material: 'warning', layer: 3 });
  add(side, { id: 'stencil_0', op: 'line', pts: rect(3.4, 4.3, 1.08, 1.16), depth: D_SIDE, mirror: true, material: 'label', layer: 3 });
  add(side, { id: 'stencil_1', op: 'line', pts: rect(3.4, 3.9, 0.98, 1.02), depth: D_SIDE, mirror: true, material: 'label', layer: 3 });
  add(side, { id: 'number_block', op: 'line', pts: rect(-6.9, -5.9, 1.7, 2.0), depth: D_SIDE, mirror: true, material: 'accent', layer: 3 });
  for (let q = 0; q < 6; q++) add(side, { id: `nav_strip_${q}`, op: 'line', pts: rect(-6.0 + q * 0.16, -5.92 + q * 0.16, 2.1, 2.14), depth: D_SIDE, mirror: true, material: q % 2 ? 'dark' : 'emissive', layer: 3 });
  // booms, outer flank: two recess windows with ribs (structure inside), a long plate run, an intake grille, exhaust ribs
  const BD = [4.5, 8];
  for (let w = 0; w < 2; w++) {
    const a = -0.8 - w * 2.1, b = a - 1.6;
    add(side, { id: `boom_window_${w}`, op: 'cut', pts: panel(b, a, 1.25, 1.9, 0.08), depth: BD, mirror: true, material: 'dark', layer: 1 });
    for (let q = 0; q < 6; q++) { const z0 = b + 0.14 + q * 0.24; add(side, { id: `boom_window_${w}_rib_${q}`, pts: rect(z0, z0 + 0.07, 1.3, 1.85), depth: BD, t: 0.02, mirror: true, material: 'mid', layer: 2 }); }
    add(side, { id: `boom_window_${w}_pipe`, pts: rect(b + 0.1, a - 0.1, 1.5, 1.57), depth: BD, t: 0.035, mirror: true, material: 'steel', layer: 3 });
    add(side, { id: `boom_window_${w}_glow`, op: 'line', pts: rect(b + 0.1, a - 0.1, 1.34, 1.37), depth: BD, mirror: true, material: 'emissive', layer: 3 });
  }
  [[2.4, 0.9], [0.7, -0.6], [-4.4, -6.0]].forEach(([a, b], i) => {
    add(side, { id: `boom_side_plate_${i}`, pts: panel(b, a, 1.12, 2.06, 0.08), depth: BD, t: 0.035, mirror: true, material: 'shell2', layer: 1 });
    add(side, { id: `boom_side_plate_${i}_step`, pts: panel(b + 0.2, a - 0.2, 1.3, 1.86, 0.06), depth: BD, t: 0.03, mirror: true, material: 'shell', layer: 2 });
  });
  for (let q = 0; q < 10; q++) add(side, { id: `boom_grille_${q}`, op: 'line', pts: rect(1.6 - q * 0.1, 1.64 - q * 0.1, 1.0, 1.08), depth: BD, mirror: true, material: 'dark', layer: 3 });
  for (let q = 0; q < 5; q++) add(side, { id: `boom_exhaust_rib_${q}`, pts: rect(-6.82 + q * 0.16, -6.76 + q * 0.16, 1.12, 2.0), depth: BD, t: 0.03, mirror: true, material: 'core', layer: 3 });
  add(side, { id: 'boom_stripe', op: 'line', pts: P([[2.5, 2.0], [-6.2, 2.06], [-6.2, 2.1], [2.5, 2.04]]), depth: BD, mirror: true, material: 'accent', layer: 3 });

  // ---------- front view: intakes on the boom faces, the nose sensor, nozzles behind (back) ----------
  for (const s of [1, -1]) {
    const x = s * 4.62, n = s > 0 ? 'r' : 'l';
    const hex = (r, k = 0.95) => Array.from({ length: 6 }, (_, i) => { const a = (Math.PI / 3) * i; return [r3(x + r * Math.cos(a)), r3(1.57 + r * k * Math.sin(a))]; });
    add(front, { id: `intake_${n}`, op: 'cut', pts: hex(0.54), depth: [2.0, 3.2], material: 'dark', layer: 1 });
    add(front, { id: `intake_${n}_rim`, pts: hex(0.6), holes: [hex(0.52)], depth: [2.0, 3.2], t: 0.04, material: 'core', layer: 2 });
    add(front, { id: `intake_${n}_fan`, pts: [{ c: [x, 1.57], r: 0.36, a0: 0, a1: 360, n: 18 }], depth: [2.0, 3.2], t: 0.015, material: 'mid', layer: 2 });
    for (let q = 0; q < 8; q++) { const a = (Math.PI / 4) * q; add(front, { id: `intake_${n}_blade_${q}`, op: 'line', pts: P([[x + 0.08 * Math.cos(a), 1.57 + 0.08 * Math.sin(a)], [x + 0.38 * Math.cos(a + 0.2), 1.57 + 0.38 * Math.sin(a + 0.2)], [x + 0.38 * Math.cos(a + 0.32), 1.57 + 0.38 * Math.sin(a + 0.32)], [x + 0.08 * Math.cos(a + 0.25), 1.57 + 0.08 * Math.sin(a + 0.25)]]), depth: [2.0, 3.2], material: 'steel', layer: 3 }); }
    add(front, { id: `intake_${n}_hub`, pts: [{ c: [x, 1.57], r: 0.09, a0: 0, a1: 360, n: 10 }], depth: [2.0, 3.2], t: 0.05, material: 'steel', layer: 4 });
    // nozzles at the rear face (back:true)
    add(front, { id: `nozzle_${n}`, op: 'cut', pts: [{ c: [x, 1.56], r: 0.38, a0: 0, a1: 360, n: 20 }], depth: [-7.4, -6.4], material: 'dark', layer: 1 });
    add(front, { id: `nozzle_${n}_core`, op: 'line', pts: [{ c: [x, 1.56], r: 0.25, a0: 0, a1: 360, n: 18 }], depth: [-7.4, -6.4], material: 'emissive', layer: 2 });
    add(front, { id: `nozzle_${n}_ring`, pts: [{ c: [x, 1.56], r: 0.47, a0: 0, a1: 360, n: 24 }], holes: [[{ c: [x, 1.56], r: 0.39, a0: 360, a1: 0, n: 24 }]], depth: [-7.4, -6.4], t: 0.05, material: 'steel', layer: 2 });
    for (let q = 0; q < 12; q++) { const a = (Math.PI / 6) * q; add(front, { id: `nozzle_${n}_petal_${q}`, op: 'line', pts: P([[x + 0.28 * Math.cos(a), 1.56 + 0.28 * Math.sin(a)], [x + 0.37 * Math.cos(a), 1.56 + 0.37 * Math.sin(a)], [x + 0.37 * Math.cos(a + 0.15), 1.56 + 0.37 * Math.sin(a + 0.15)], [x + 0.28 * Math.cos(a + 0.15), 1.56 + 0.28 * Math.sin(a + 0.15)]]), depth: [-7.4, -6.4], material: 'dark', layer: 3 }); }
  }
  // front outlines of the masses (what the ship looks like head on)
  const FB = [[0, 2.54], [-0.72, 2.52], [-1.2, 2.3], [-1.46, 1.9], [-1.5, 1.66], [-1.46, 1.0], [-1.12, 0.68], [-0.4, 0.6], [0.4, 0.6], [1.12, 0.68], [1.46, 1.0], [1.5, 1.66], [1.46, 1.9], [1.2, 2.3], [0.72, 2.52]];
  front.unshift({ id: 'body', pts: P(FB), material: 'shell' });
  for (const s of [1, -1]) {
    const n = s > 0 ? 'r' : 'l', cx = s * 4.62;
    front.unshift({ id: `boom_${n}`, pts: P(Array.from({ length: 16 }, (_, i) => { const a = (2 * Math.PI * i) / 16, c = Math.cos(a), sn = Math.sin(a); return [cx + 0.96 * Math.sign(c) * Math.pow(Math.abs(c), 0.8), 1.6 + 0.8 * Math.sign(sn) * Math.pow(Math.abs(sn), 0.8)]; })), material: 'shell' });
    const ARMF = [[0.9, 2.5], [1.3, 2.34], [1.85, 2.1], [3.5, 2.04], [3.9, 2.16], [4.1, 2.28], [4.1, 1.2], [3.8, 1.4], [3.2, 1.5], [2.0, 1.5], [1.3, 1.36], [0.95, 1.0]];
    front.unshift({ id: `arm_${n}`, pts: P(ARMF.map(([u, v]) => [s * u, v])), material: 'shell' });
  }
  front.unshift({ id: 'canopy', pts: P(Array.from({ length: 14 }, (_, i) => { const a = (2 * Math.PI * i) / 14; return [0.56 * Math.cos(a), 2.48 + 0.48 * Math.sin(a)]; })), material: 'glass' });
  front.unshift({ id: 'spine', pts: P([[-0.42, 2.0], [0.42, 2.0], [0.3, 2.74], [-0.3, 2.74]]), material: 'core' });
  add(front, { id: 'nose_sensor', pts: [{ c: [0, 1.32], r: 0.07, a0: 0, a1: 360, n: 10 }], depth: [7.5, 9], t: 0.05, material: 'glass', layer: 1 });
  add(front, { id: 'tail_light', op: 'line', pts: rect(-0.5, 0.5, 2.05, 2.12), depth: [-8.5, -7], material: 'emissive', layer: 1 });

  // a path drawn in several views: its depth in one view is its extent in the others (the format wants a depth)
  const AX = { side: { u: 2, v: 1, d: 0 }, top: { u: 2, v: 0, d: 1 }, front: { u: 0, v: 1, d: 2 } };
  const V = { top, side, front };
  const pts2 = (p) => p.pts.flatMap((q) => (Array.isArray(q) ? [q] : [[q.c[0] - q.r, q.c[1] - q.r], [q.c[0] + q.r, q.c[1] + q.r]]));
  for (const [v, list] of Object.entries(V)) for (const p of list) {
    if (p.depth !== undefined) continue;
    const lo = [], hi = [];
    for (const [w, l2] of Object.entries(V)) {
      if (w === v) continue;
      const q = l2.find((x) => x.id === p.id);
      if (!q) continue;
      const axis = AX[v].d, P2 = pts2(q);
      const k = AX[w].u === axis ? 0 : AX[w].v === axis ? 1 : -1;
      if (k < 0) continue;
      lo.push(Math.min(...P2.map((x) => x[k]))); hi.push(Math.max(...P2.map((x) => x[k])));
    }
    if (lo.length) p.depth = [r3(Math.min(...lo)), r3(Math.max(...hi))];
  }
  return {
    units: 'm',
    materials: { shell: '#d9dcdf', shell2: '#aeb5bd', core: '#2b3038', mid: '#4b525c', dark: '#181b20', accent: '#d4512a', emissive: { color: '#62d6ff', emissive: 5 } },
    views: { top: { paths: top }, side: { paths: side }, front: { paths: front } },
    sections: {
      body: [
        { z: 7.6, pts: [[0, 1], [-0.7, 0.62], [-1, 0], [-0.72, -0.66], [0, -1], [0.72, -0.66], [1, 0], [0.7, 0.62]], crease: [2, 6] },
        { z: 3.6, pts: [[0, 1], [-0.62, 0.78], [-1, 0.06], [-0.78, -0.62], [0, -1], [0.78, -0.62], [1, 0.06], [0.62, 0.78]], crease: [2, 6] },
        { z: -1.5, pts: [[0, 1], [-0.74, 0.86], [-1, 0.12], [-0.9, -0.82], [0, -1], [0.9, -0.82], [1, 0.12], [0.74, 0.86]], crease: [2, 6] },
        { z: -7.4, pts: [[0, 1], [-0.86, 0.92], [-1, 0.2], [-0.96, -0.9], [0, -1], [0.96, -0.9], [1, 0.2], [0.86, 0.92]], crease: [2, 6] },
      ],
      boom_r: [{ z: 2.6, shape: 'ngon', n: 6, crease: [] }, { z: 0.6, shape: 'superellipse', exp: 3 }, { z: -6.9, shape: 'ellipse' }],
      boom_l: [{ z: 2.6, shape: 'ngon', n: 6 }, { z: 0.6, shape: 'superellipse', exp: 3 }, { z: -6.9, shape: 'ellipse' }],
      arm_r: [{ z: -0.4, shape: 'superellipse', exp: 5 }],
      arm_l: [{ z: -0.4, shape: 'superellipse', exp: 5 }],
      canopy: [{ z: 4.9, shape: 'ellipse' }],
      spine: [{ z: -0.2, pts: [[0, 1], [-0.7, 0.7], [-1, -1], [1, -1], [0.7, 0.7]], crease: [2, 3] }],
    },
  };
}

export function counts(bp) {
  const c = {}; let total = 0;
  for (const [v, { paths }] of Object.entries(bp.views)) { c[v] = { paths: paths.length, add: 0, cut: 0, line: 0 }; for (const p of paths) c[v][p.op ?? 'add']++; total += paths.length; }
  return { ...c, total };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const bp = skuaBlueprint();
  fs.writeFileSync(path.join(here, 'skua.blueprint.json'), JSON.stringify(bp));
  console.log(JSON.stringify(counts(bp)));
}
