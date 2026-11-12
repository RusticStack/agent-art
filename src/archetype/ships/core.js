// Ship archetype core (V2): one layout and one build shared by every ship role (roles.js), drawn in the
// four style languages and, optionally, in a manufacturer line (lines.js).
//
// Frame: metres, y up, +z nose, x right, the gear contact at y = 0 (origin "bottom").
//
// Anatomy (every form is an ordinary art_model part, so an agent edits it by name afterwards):
//   body      ONE hull v2 (P1.4) part: the fuselage from plan / profile / section stations, with branches
//             fused into it (one closed surface: no crossing shells): engine nacelles or pods, booms and
//             their spar, fins, intakes, gun blisters, the turret mount, cargo pods. Its panel grooves,
//             raised plates and livery bands come from the language and the line.
//   canopy    ship_canopy on the body (framed glazing; its cockpit tub, seat and lit console are the
//             first-person cockpit interior); hinged, so it opens (recipe motion.canopy).
//   wing      ship_wing (airfoil, sweep, dihedral, ailerons, nav lights) whose root sits inside the body.
//   engine_*  ship_engine nozzles set into the nacelle tails (glow, thrust sockets engine_*).
//   gear      gear_set (oleo legs, bays, doors; clips gear_retract / gear_deploy; recipe motion.gear).
//   guns      barrels on the blisters / pods / turret (sockets hp_<size>_<n>); the turret turns.
//   ramp      cabin roles: a rear ramp on a hinge (recipe motion.ramp) into a walkable bay (walk markers,
//             the hull shell and the tail opening; art_model walk_check passes).
// Rules that keep the critique passing by construction: a separate part that enters the body lies inside
// the body's box on two axes (a wing root, a nozzle, the canopy tub: "seated"), or touches it face to face
// (gun pods under a wing, barrels on a flat blister front); everything else is a fused branch.
import { hullSurface } from '../../hull.js';
import { wingPlan, stationAt, wingPoint } from '../../shipwing.js';
import { ROLES } from './roles.js';
import { lineOf } from './lines.js';

const D2R = Math.PI / 180;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const R4 = (a) => a.map(r4);

// ---------- shapes per language ----------
// Polygon sections are chamfered (a narrow strip at every corner reads as a bevel, never a razor edge);
// superellipse sections have no corners.
/** Body cross-section (unit square, top centre first, down the +x side). */
const BODY_SECTION = {
  angular: { points: [[0, 1], [0.58, 1], [1, 0.28], [0.9, -0.62], [0.58, -1], [-0.58, -1], [-0.9, -0.62], [-1, 0.28], [-0.58, 1]], chamfer: 0.07 },
  rounded: { n: 3, n_bottom: 4.2 },
  industrial: { points: [[0, 1], [1, 1], [1, -1], [-1, -1], [-1, 1]], chamfer: 0.1 },
  sleek: { n: 2.25, n_bottom: 2.9 },
};
/** Nacelle / pod / boom section. */
const POD_SECTION = {
  angular: { points: [[0, 1], [0.55, 1], [1, 0.1], [0.75, -1], [-0.75, -1], [-1, 0.1], [-0.55, 1]], chamfer: 0.1 },
  rounded: { n: 2.6 }, industrial: { points: [[0, 1], [1, 1], [1, -1], [-1, -1], [-1, 1]], chamfer: 0.18 }, sleek: { n: 2 },
};
/** Fin / blade section (thin): angular and industrial get a chamfered slab, rounded and sleek a lens. */
const FIN_SECTION = { angular: { points: [[0, 1], [1, 0], [0, -1], [-1, 0]], chamfer: 0.25 }, rounded: { n: 2 }, industrial: { points: [[0, 1], [1, 1], [1, -1], [-1, -1], [-1, 1]], chamfer: 0.3 }, sleek: { n: 1.6 } };
/**
 * Chamfer the flat ends of a loft: a short ring of faces next to each end cap (a bevel strip, not a razor
 * rim). plan [[t, w]], profile [[t, top, bottom]] over t 0..1 of a length len; c = the chamfer (m).
 */
function chamferEnds(plan, profile, len, c) {
  const e = clamp(c / len, 0.003, 0.06);
  const inP = (k, t) => [t, Math.max(0.01, k[1] - c)];
  const inF = (k, t) => { const m = (k[1] + k[2]) / 2, h = Math.max(0.01, (k[1] - k[2]) / 2 - c); return [t, m + h, m - h]; };
  const ends = (K, f) => {
    const a = K[0], b = K[K.length - 1];
    const mid = K.filter(([t]) => t > e + 1e-6 && t < 1 - e - 1e-6);
    return [f(a, 0), [e, ...a.slice(1)], ...mid, [1 - e, ...b.slice(1)], f(b, 1)];
  };
  return { plan: ends(plan, inP), profile: ends(profile, inF) };
}
/** Hull resolution per language (sides of round forms, loft rings). */
const RES = { angular: { seg: 12, rings: 14 }, rounded: { seg: 16, rings: 16 }, industrial: { seg: 12, rings: 12 }, sleek: { seg: 16, rings: 18 } };
/** Body resolution for a role's triangle budget (a 6k snub gets about two thirds of the facets; segments stay even: a keel vertex). */
// (a 6k budget thins the rings; the sections keep their segments: a coarse top polygon has no seat for a canopy)
// (a large ship's budget triples the segments of a round section: on a wide body a 16-gon top is a ridge
// under the flight deck glazing)
const resFor = (lang, budget) => { const r = RES[lang], k = budget <= 6000 ? 0.65 : 1; return { seg: budget >= 45000 && !BODY_SECTION[lang].points ? 3 * r.seg : r.seg, rings: Math.max(8, Math.round(r.rings * k)) }; };
/** Samples per half section for measuring the mesh's own polygon: a polygon section's mesh keeps its corners, so
 * its straight sides are sampled finely; a round one is the segment polygon. */
const meshN = (lang, budget) => (BODY_SECTION[lang].points ? 48 : resFor(lang, budget).seg / 2);
/** How a language bends the plan: taper of the nose (1 = as drawn), fin cant, wing tip. */
const LANG = {
  angular: { nose: 0.9, cant: 24, tip: 'raked', airfoil: 'hex', canopy: 'stepped', wingT: 0.1 },
  rounded: { nose: 1.12, cant: 12, tip: 'rounded', airfoil: 'symmetric', canopy: 'bubble', wingT: 0.13 },
  industrial: { nose: 1.2, cant: 0, tip: 'square', airfoil: 'flat_bottom', canopy: 'stepped', wingT: 0.12 },
  sleek: { nose: 0.72, cant: 16, tip: 'raked', airfoil: 'lens', canopy: 'faired', wingT: 0.09 },
};

// ---------- the body plan per hull layout (t 0 = tail .. 1 = nose; plan x B/2, profile x D) ----------
const KIND = {
  needle: { len: 1, plan: [[0, 0.62], [0.12, 0.82], [0.35, 1], [0.62, 0.94], [0.82, 0.62], [0.93, 0.32]], prof: [[0, 0.62, 0.16], [0.15, 0.86, 0.04], [0.45, 1, 0], [0.7, 0.92, 0.02], [0.86, 0.68, 0.12]], beam: 0.82 },
  wedge: { len: 1, plan: [[0, 0.94], [0.22, 1], [0.52, 0.86], [0.78, 0.56], [0.92, 0.3]], prof: [[0, 0.8, 0.06], [0.3, 1, 0], [0.6, 0.88, 0], [0.84, 0.58, 0.04]], beam: 1.15 },
  twin_boom: { len: 0.66, plan: [[0, 0.5], [0.22, 0.86], [0.52, 1], [0.78, 0.74], [0.92, 0.36]], prof: [[0, 0.62, 0.16], [0.3, 0.96, 0], [0.55, 1, 0], [0.82, 0.76, 0.06]], beam: 0.8 },
  flying_wing: { len: 1, plan: [[0, 0.6], [0.16, 1], [0.42, 0.88], [0.7, 0.52], [0.9, 0.2]], prof: [[0, 0.46, 0.22], [0.3, 1, 0], [0.6, 0.92, 0.04], [0.85, 0.56, 0.18]], beam: 2.4 },
  bulk: { len: 1, plan: [[0, 0.88], [0.07, 1], [0.8, 1], [0.92, 0.88]], prof: [[0, 0.88, 0.1], [0.07, 1, 0], [0.82, 1, 0], [0.93, 0.88, 0.06]], beam: 1.05 },
  pod_and_boom: { len: 1, plan: [[0, 0.4], [0.34, 0.34], [0.42, 0.5], [0.5, 0.78], [0.62, 1], [0.82, 0.84], [0.93, 0.42]], prof: [[0, 0.56, 0.24], [0.34, 0.54, 0.26], [0.42, 0.7, 0.15], [0.5, 0.9, 0.04], [0.66, 1, 0], [0.84, 0.8, 0.06]], beam: 1 }, // (the pod swells out of the boom over three knots: no crease)
};
/** The nose knot (t = 1): plan x B/2, top, bottom x D. */
const NOSE = { pointed: [0.05, 0.44, 0.32], chisel: [0.4, 0.26, 0.06], droop: [0.14, 0.3, 0], blunt: [0.5, 0.66, 0.16] };

/** Number of engines per option. */
export const ENGINE_COUNT = { single: 1, twin: 2, triple: 3, quad: 4 };

/** Hull shell thickness of a walkable bay (m) for a ship length L. */
const bayShell = (L) => clamp(0.012 * L, 0.18, 0.34);

/**
 * The main body of a design: hull args (metres, the body's own frame) and its analytic surface. Memoised on
 * what shapes it (the solver re-runs the layout for every number it tries; most of them leave the body as it
 * is), and the surface keeps its extents and sampled sections, so a re-run reads them instead of sampling.
 */
const BODY_MEMO = new Map();
function bodyOf(P, ch) {
  const key = JSON.stringify([ch.hull, ch.language, ch.nose, ch.cargo, P.length, P.beam, P.depth]);
  const hit = BODY_MEMO.get(key);
  if (hit) return hit;
  const b = bodyBuild(P, ch);
  const ex = b.S.extentAt.bind(b.S), exMemo = new Map();
  b.S.extentAt = (t) => { let v = exMemo.get(t); if (!v) { v = ex(t); if (exMemo.size < 20000) exMemo.set(t, v); } return v; };
  b.S._sections = new Map();
  if (BODY_MEMO.size >= 48) BODY_MEMO.delete(BODY_MEMO.keys().next().value);
  BODY_MEMO.set(key, b);
  return b;
}
function bodyBuild(P, ch) {
  const K = KIND[ch.hull], Lg = LANG[ch.language], L = P.length;
  const B = P.beam * L * K.beam, D = P.depth * L * (ch.hull === 'flying_wing' ? 0.72 : ch.hull === 'bulk' ? 1.12 : 1);
  const Lb = L * K.len;
  const [pn, tn, bn] = NOSE[ch.nose];
  // (the nose never flares: it is at most 85 % of the last plan knot)
  const last = K.plan[K.plan.length - 1][1];
  const plan = [...K.plan.map(([t, w]) => [t, (B / 2) * w]), [1, (B / 2) * clamp(Math.min(pn * Lg.nose, 0.85 * last), 0.03, 0.8)]];
  const profile = [...K.prof.map(([t, a, b]) => [t, D * a, D * b]), [1, D * tn, D * bn]];
  // (a shelled body, the walkable bay, gets end chamfers longer than its shell: shorter, the inner
  // skin folds over itself behind the end strip and every fold is a razor edge)
  const ce = chamferEnds(plan, profile, Lb, ch.cargo === 'bay' ? 1.6 * bayShell(L) : clamp(0.012 * L, 0.05, 0.22));
  // (a polygon section's chamfer is a share of the unit square: on a flat wide body it is scaled down so the
  // chamfer strip stays narrow, a bevel and not a facet)
  const sec = { ...BODY_SECTION[ch.language] };
  if (sec.chamfer) sec.chamfer = r4(sec.chamfer * clamp((1.5 * D) / B, 0.25, 1));
  // (a shelled body: each chamfer strip wider than the shell, or the inner skin, offset along the
  // normals, turns the strip inside out: a fold, a razor edge)
  if (sec.chamfer && ch.cargo === 'bay') sec.chamfer = r4(Math.min(0.3, Math.max(sec.chamfer, (1.4 * bayShell(L)) / Math.min(B / 2, D / 2))));
  const def = { length: r4(Lb), width: r4(B), height: r4(D), plan: ce.plan.map(R4), profile: ce.profile.map(R4), sections: [[0, sec]] };
  const S = hullSurface(def);
  return { def, S, L, Lb, B, D, zc: (L - Lb) / 2 };
}

/**
 * The +x half of the section at station t as the mesh has it (chamfers included), sampled once: n + 1
 * points from the top centre (u 0) to the keel (u 0.5). -> {top(x), halfWidth(y)} (body frame; null / 0 off it).
 */
function sectionOf(S, t, n = 48) {
  const ck = `${t}|${n}`, cached = S._sections?.get(ck);
  if (cached) return cached;
  const out = sectionSample(S, t, n);
  if (S._sections && S._sections.size < 4000) S._sections.set(ck, out);
  return out;
}
function sectionSample(S, t, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(S.point(t, (0.5 * i) / n));
  return {
    top(x) { x = Math.abs(x); for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i]; if ((a[0] - x) * (b[0] - x) <= 0 && Math.abs(b[0] - a[0]) > 1e-9) return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]); } return null; },
    halfWidth(y) { let best = 0; for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i]; if ((a[1] - y) * (b[1] - y) <= 0 && Math.abs(b[1] - a[1]) > 1e-9) best = Math.max(best, a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1])); } return best; },
  };
}

/** y of the body surface (body frame, top dy 1 or bottom dy -1) at station t over x (|x| <= half width), or null. */
function surfY(S, t, x, dy = 1) {
  const N = 48;
  const u0 = dy > 0 ? 0 : 0.25;
  let prev = S.point(t, u0);
  for (let k = 1; k <= N; k++) {
    const p = S.point(t, u0 + (0.25 * k) / N);
    if ((prev[0] - x) * (p[0] - x) <= 0 && Math.abs(p[0] - prev[0]) > 1e-9) return prev[1] + ((p[1] - prev[1]) * (x - prev[0])) / (p[0] - prev[0]);
    prev = p;
  }
  return null;
}

/**
 * The layout of a ship: every position the build and the constraints need (metres, model frame).
 * role: a ROLES id. Cheap (no mesh): the solver calls it many times.
 */
export function shipLayout(role, P, ch) {
  const R = ROLES[role], Lg = LANG[ch.language], line = lineOf(ch.maker);
  const body = bodyOf(P, ch), { S, L, Lb, B, D, zc } = body;
  // (a chin turret hangs under the nose: the belly rides high enough that its dome clears the ground by 0.35 m)
  const turretDrop = ch.weapons === 'chin_turret' ? 0.45 * 0.3 * D + 1.1 * clamp(0.045 * L, 0.3, 0.8) - S.extentAt(0.7).bottom + 0.35 : 0;
  const yb = r4(clamp(Math.max(R.clear * L, turretDrop), 0.6, 2.6));
  const zOf = (t) => zc + S.z(t); // body station -> model z
  const tOfZ = (z) => S.tOf(z - zc);
  const ext = (t) => S.extentAt(clamp(t, 0, 1));
  const hw = (t) => ext(t).w;
  const top = (t) => yb + ext(t).top, bot = (t) => yb + ext(t).bottom;
  const mid = (t) => yb + (ext(t).top + ext(t).bottom) / 2;
  const tailZ = zOf(0), noseZ = zOf(1);
  // ---- engines ----
  const n = ENGINE_COUNT[ch.engines], re = P.engine * L, Rn = re * 1.22;
  const mount = ch.engine_mount;
  const nac = []; // {x, y, z0 (tail), len, R, kind}
  let block = null;
  const tTail = tOfZ(-L / 2 + 0.12 * L);
  if (mount === 'integrated') {
    const Ln = Math.max(0.4 * L, 3.2 * Rn), z0 = -L / 2 - 0.035 * L, yE = mid(tTail);
    const xE = Math.max(Rn * 1.02, hw(tTail) * 0.82);
    if (n === 1) nac.push({ x: 0, y: yE, z0, len: Ln, R: Rn * 1.18 });
    if (n === 2 || n === 3) for (const s of [1, -1]) nac.push({ x: s * xE, y: yE, z0, len: Ln, R: Rn, mirror: s > 0 });
    if (n === 3) nac.push({ x: 0, y: yE + 0.25 * Rn, z0: z0 - 0.02 * L, len: Ln * 0.9, R: Rn * 0.86 });
    if (n === 4) for (const dy of [1, -1]) for (const s of [1, -1]) nac.push({ x: s * xE, y: yE + dy * 0.96 * Rn, z0, len: Ln, R: Rn * 0.94, mirror: s > 0 });
    // the engine block: one chamfered mass round the engines, wider and taller than the body's tail (the
    // chunky rear of a fighter); the nacelle rings stand out of its back by 3.5 % of the length
    const xm = Math.max(...nac.map((q) => Math.abs(q.x) + q.R)), y0 = Math.min(...nac.map((q) => q.y - q.R)), y1 = Math.max(...nac.map((q) => q.y + q.R));
    block = { w: xm + 0.1 * Rn, y: (y0 + y1) / 2, h: (y1 - y0) / 2 + 0.12 * Rn, z0: -L / 2, len: Math.max(0.36 * L, 2.6 * Rn) };
  } else if (mount === 'nacelles') {
    const tN = tOfZ(-L / 2 + 0.3 * L), Ln = Math.max(0.48 * L, 3.4 * Rn), z0 = -L / 2 - 0.02 * L, yE = mid(tN);
    const xE = hw(tN) + Rn * 1.3;
    const cols = n === 4 ? [xE, xE + 2.1 * Rn] : [xE];
    if (n === 1 || n === 3) nac.push({ x: 0, y: yE + 0.2 * Rn, z0: -L / 2 - 0.04 * L, len: Ln * 0.8, R: Rn * 1.1 });
    if (n >= 2) for (const xx of cols) for (const s of [1, -1]) nac.push({ x: s * xx, y: yE, z0, len: Ln, R: Rn, mirror: s > 0, pylon: true });
  } else { // pods on the rear body
    const tP = tOfZ(-L / 2 + 0.2 * L), Ln = Math.max(0.36 * L, 3 * Rn), z0 = -L / 2 - 0.03 * L, yP = top(tP) + Rn * 0.2;
    if (n === 1) nac.push({ x: 0, y: yP, z0, len: Ln, R: Rn * 1.1 });
    if (n >= 2) for (const s of [1, -1]) nac.push({ x: s * Rn * 1.04, y: yP, z0, len: Ln, R: Rn, mirror: s > 0 });
    if (n === 3) nac.push({ x: 0, y: yP + Rn * 1.35, z0: z0 + 0.04 * L, len: Ln * 0.85, R: Rn * 0.8 });
    if (n === 4) for (const s of [1, -1]) nac.push({ x: s * Rn * 1.04, y: bot(tP) - Rn * 0.45, z0: z0 + 0.06 * L, len: Ln * 0.8, R: Rn * 0.86, mirror: s > 0, under: true });
  }
  // twin booms: the booms are the outboard nacelles, longer, joined to the pod by a spar
  const booms = ch.hull === 'twin_boom';
  if (booms) for (const q of nac) if (q.x !== 0) { q.len = Math.max(q.len, 0.8 * L); q.boom = true; }
  // ---- cockpit ----
  // the cockpit station: a fraction of the ship's length, as a station of the body (a twin boom's pod is shorter)
  const tc = clamp(((P.cockpit_at - 0.5) * L - zc) / Lb + 0.5, 0.3, 0.92);
  const Dtc = ext(tc).top - ext(tc).bottom;
  const tandem = ch.cockpit === 'tandem';
  // (the glazing stays behind the nose's curve: its front ends before the last plan knot of the layout)
  let tFront = KIND[ch.hull].prof[KIND[ch.hull].prof.length - 1][0] - 0.02;
  const canopyRoom = 2 * (zOf(tFront) - zOf(tc));
  // (and it is short enough that the hull top under it is near the straight lines between the canopy's own 9
  // sill stations: where the top bulges above them, the glass would sink into it)
  // (the top as the mesh has it: the loft's smooth interpolation, not the profile's straight lines)
  const topM = (t) => { const k = Math.round(clamp(t, 0, 1) * 4000); let v = S._tops?.get(k); if (v === undefined) { v = S.point(k / 4000, 0)[1]; S._tops?.set(k, v); } return v; };
  if (!S._tops) S._tops = new Map();
  // (the sag against the chord of the whole canopy as well: a flat top that breaks into the nose under the
  // canopy's front sinks the glass there)
  // (along the canopy's centre line and along both sills: a narrowing nose drops the sides faster)
  const x0 = Math.abs(S.point(tc, ch.cockpit === 'offset' ? 0.03 : 0)[0]), xs = clamp(0.66 * hw(tc) * 2, 1, 1.7 * (R.cls === 'vehicle_large' ? 1.5 : 1)) * 0.45;
  const topX = (t, x) => { const y = sectionOf(S, clamp(Math.round(t * 2000) / 2000, 0, 1), 24).top(x); return y === null ? -Infinity : y; };
  const sagAll = (len) => { const za = zOf(tc) - len / 2; let m = 0; for (const x of [x0, x0 + xs, Math.abs(x0 - xs)]) { const ya = topX(tOfZ(za), x), yb2 = topX(tOfZ(za + len), x); for (let j = 1; j < 12; j++) { const f = j / 12, y = topX(tOfZ(za + f * len), x); if (![ya, yb2, y].every(Number.isFinite)) return 0.5; m = Math.max(m, y - (ya + f * (yb2 - ya))); } } return m; }; // (a sill off the hull: no seat at all)
  const sag = (len) => Math.max(sag8(len), sagAll(len) - 0.015);
  const sag8 = (len) => { let m = 0; for (let k = 0; k < 8; k++) { const za = zOf(tc) - len / 2 + (k * len) / 8, zb = za + len / 8, ya = topM(tOfZ(za)), yb2 = topM(tOfZ(zb)); for (let j = 1; j < 4; j++) { const f = j / 4; m = Math.max(m, topM(tOfZ(za + f * (zb - za))) - (ya + f * (yb2 - ya))); } } return m; };
  // (a large ship's flight deck glazing is larger: the canopy is the face that sets the scale)
  const big = R.cls === 'vehicle_large' ? 1.5 : 1;
  let clen0 = Math.max(1.8, Math.min(canopyRoom, clamp((tandem ? 0.28 : 0.2) * L, 2.4, (tandem ? 5.6 : 4) * big)));
  while (clen0 > 1.8 && sag(clen0) > 0.015) clen0 -= 0.2;
  let cw = r4(clamp(0.66 * hw(tc) * 2, 1, 1.7 * big)); const clen = r4(clen0), chh = r4(clamp(0.55 * Dtc, 0.7, 1.1 * big));
  // (the glazing's sill follows the hull at its edges: on a crowned top it sits no more than 4 cm below the
  // crown, so its width is cut to where the top has fallen 4 cm, but never under 0.9 m)
  // (an offset canopy moves off the centre line only as far as the top stays level across it: an upright
  // canopy on a side slope sinks its higher sill)
  // (an offset canopy takes the first station off the centre line where it fits; an upright canopy on a side
  // slope sinks its higher sill, so there each sill is also measured against the centre)
  let cu = 0, canopyDev = 0, cpt = S.point(tc, 0);
  // (checked at the canopy's own 9 stations, with its plan's width there, about its own centre line: the
  // top may fall at most 2.5 cm from the centre to either sill)
  {
    const PW = [[0, 0.38], [0.3, 0.5], [0.72, 0.46], [1, 0.1]], pw = (f) => { for (let i = 1; i < PW.length; i++) if (f <= PW[i][0]) return PW[i - 1][1] + ((PW[i][1] - PW[i - 1][1]) * (f - PW[i - 1][0])) / (PW[i][0] - PW[i - 1][0]); return 0.1; };
    const secs = [...Array(9).keys()].map((k) => sectionOf(S, clamp(Math.round(tOfZ(zOf(tc) - clen / 2 + (k / 8) * clen) * 1000) / 1000, 0, 1), meshN(ch.language, R.budget)));
    // (against the chord between its two sills; off the centre line also each sill against the centre)
    const devAt = (u, w) => { const x0 = S.point(tc, u)[0]; let m = 0; for (let k = 0; k <= 8; k++) { const f = k / 8, Q = secs[k], hw2 = w * pw(f) * 0.98, yc = Q.top(x0), yl = Q.top(x0 + hw2), yr = Q.top(x0 - hw2); if (yc === null || yl === null || yr === null) return 1; m = Math.max(m, Math.abs(yc - (yl + yr) / 2), ...(u ? [Math.abs(yl - yc), Math.abs(yr - yc)] : [])); } return m; };
    const widest = (u) => { let w = cw; while (w > 0.9 && devAt(u, w) > 0.025) w -= 0.05; return r4(Math.max(0.9, w)); };
    if (ch.cockpit === 'offset') {
      // (the first station whose widest fitting canopy fits; else the one that fits best)
      const US = [0.03, 0.026, 0.022, 0.018, 0.014, 0.01, 0.006];
      const tries = US.map((u) => { const w = widest(u); return { u, w, d: devAt(u, w) }; });
      // (no level shelf off the centre line: the canopy comes back to it rather than sink a sill)
      const c0 = { u: 0, w: widest(0) }; c0.d = devAt(0, c0.w);
      // (neither: the earlier measure, against the chord between the sills at u 0.03; its high sill may graze,
      // a known residue)
      const chord = (w) => { const x0 = S.point(tc, 0.03)[0]; let m = 0; for (let k = 0; k <= 8; k++) { const f = k / 8, Q = secs[k], hw2 = w * pw(f) * 0.98, yc = Q.top(x0), yl = Q.top(x0 + hw2), yr = Q.top(x0 - hw2); if (yc === null || yl === null || yr === null) return 1; m = Math.max(m, Math.abs(yc - (yl + yr) / 2)); } return m; };
      const old = () => { let w = cw; while (w > 0.9 && chord(w) > 0.025) w -= 0.05; w = r4(Math.max(0.9, w)); return { u: 0.03, w, d: chord(w) }; };
      const ok = tries.find((q) => q.d <= 0.025) ?? (c0.d <= 0.025 ? c0 : old());
      cu = ok.u; cw = ok.w; canopyDev = ok.d;
    } else { cw = widest(0); canopyDev = devAt(0, cw); }
    cpt = S.point(tc, cu);
  }
  const cx = cpt[0], sillY = yb + cpt[1], cz = zOf(tc);
  const eye = [cx, sillY + chh * 0.45, cz - 0.05];
  const seat = [cx, sillY - chh * 0.48, cz - clen * 0.12];
  // ---- wings ----
  const wingsOn = ch.wings !== 'none';
  let wing = null;
  if (wingsOn) {
    // (the wing root stands behind the cockpit tub: it moves back from its layout station when they would meet)
    let tw = ch.hull === 'twin_boom' ? 0.42 : ch.hull === 'pod_and_boom' ? 0.6 : 0.4;
    const cfg = {
      swept: { root: 0.3, tip: 0.36, sweep: P.sweep, span: 1 },
      delta: { root: 0.46, tip: 0.16, sweep: P.sweep + 14, span: 0.92 },
      forward: { root: 0.24, tip: 0.5, sweep: -0.55 * P.sweep, span: 0.95 },
      straight: { root: 0.22, tip: 0.72, sweep: 0.2 * P.sweep, span: 1 },
      stub: { root: 0.3, tip: 0.62, sweep: 0.8 * P.sweep, span: 0.45 },
    }[ch.wings];
    // the root chord stays inside the body's length (with a margin), however long the wing is drawn
    const front = noseZ - 0.08 * L, back = tailZ + 0.03 * L, rootAt = (z) => Math.min(cfg.root * L, 2 * (front - z), 2 * (z - back));
    const zTub = cz - clen * 0.34 - 0.15;
    for (let k = 0; k < 3 && zOf(tw) + rootAt(zOf(tw)) / 2 > zTub; k++) tw = Math.max(0.12, tOfZ(zTub - rootAt(zOf(tw)) / 2));
    const W0 = hw(tw), wy = mid(tw) - 0.1 * (ext(tw).top - ext(tw).bottom);
    const half = Math.max(0.5, (P.span * L) / 2 - W0 * 0.35);
    const rootX = r4(W0 * 0.35), span = r4(Math.max(0.6, half * cfg.span));
    const zw = zOf(tw);
    let root = rootAt(zw), sweep = cfg.sweep;
    const tip = root * cfg.tip;
    const dih = P.dihedral;
    const plan = wingPlan({ span, root, tip, sweep, thickness: Lg.wingT, dihedral: dih });
    // the wing's own extent (model frame)
    const pt = (s, xc, side) => { const q = wingPoint(plan, stationAt(plan, s), xc, side); return [q[0] + rootX, wy + q[1], zw + q[2]]; };
    const tipLE = pt(1, 0, 0), tipTE = pt(1, 1, 0);
    // the gun pods' station: outboard of (or between) the nacelles and pylons, never inside them
    const podR = clamp(0.012 * L, 0.05, 0.16) * 1.8;
    const busy = nac.filter((q) => q.x > 0).map((q) => [q.x - q.R - podR - 0.1, q.x + q.R + podR + 0.1]);
    const hpS = [0.62, 0.78, 0.48, 0.9, 0.34].find((s) => { const x = pt(s, 0.4, -1)[0]; return x > W0 + podR + 0.1 && !busy.some(([a, b]) => x > a && x < b); }) ?? null;
    wing = { hpS, hp: hpS === null ? null : pt(hpS, 0.4, -1), at: [0, wy, zw], rootX, span, root: r4(root), tip: r4(tip), sweep: r4(sweep), dihedral: dih, tw, plan, pt, zMin: Math.min(tipTE[2], zw - root / 2), zMax: Math.max(tipLE[2], zw + root / 2), tipY: tipLE[1], tipX: tipLE[0], rootBox: { min: [-W0, wy - 0.6 * Lg.wingT * root, zw - root / 2], max: [W0, wy + 0.6 * Lg.wingT * root, zw + root / 2] } };
  }
  // ---- gear ----
  const wide = ch.hull === 'flying_wing' ? 0.36 : 0.5;
  const gearR = clamp(0.012 * L * (L > 18 ? 1.35 : 1), 0.08, 0.32);
  // (a chin turret: the front legs stand behind its dome and its swing)
  const tLegF = ch.weapons === 'chin_turret' ? clamp(tOfZ(zOf(0.7) - clamp(0.045 * L, 0.3, 0.8) * 1.3 - gearR * 5 - 0.3), 0.36, 0.64) : null;
  const legsQ = ch.gear === 'tricycle' ? [[0, tLegF ?? 0.8], [wide, 0.3], [-wide, 0.3]] : [[wide * 0.92, tLegF ?? 0.64], [-wide * 0.92, tLegF ?? 0.64], [wide, 0.24], [-wide, 0.24]];
  const legs = legsQ.map(([f, t]) => [r4(f * hw(t)), r4(zOf(t))]);
  // ---- weapons ----
  const hp = []; // {name, at (muzzle), box, kind}
  const gl = clamp(0.1 * L, 0.7, 2.4), gr = clamp(0.012 * L, 0.05, 0.16);
  // nose guns: low on the cheeks (clear of the canopy where the body is deep enough), set into the side at the
  // width the mesh has at their height over their whole length (a chamfered lower corner is narrower)
  const noseGun = () => {
    const tg = 0.78, z1 = zOf(tg) + 0.07 * L, tz1 = clamp(tOfZ(z1), 0, 1);
    // (above the belly at the muzzle as well: a nose that rises leaves a low barrel under it)
    let y = Math.max(bot(tg) + 3.2 * gr, Math.min(mid(tg) - 0.12 * D, sillY - chh - 0.12 - 3 * gr));
    y = Math.min(Math.max(y, bot(tz1) + 1.5 * gr), Math.max(bot(tg) + 3.2 * gr, mid(tz1)));
    const sideAt = (z, dy = 0) => { const Q = sectionOf(S, Math.round(clamp(tOfZ(z), 0, 1) * 2000) / 2000, resFor(ch.language, R.budget).seg / 2); return Q.halfWidth(y + dy - yb) || Q.halfWidth(mid(clamp(tOfZ(z), 0, 1)) - yb) || 0; };
    // (the barrel clears the side at the blister's front, over its own thickness; the blister still meets the
    // side at its back)
    const front = Math.max(...[0, gr, -gr].map((dy) => sideAt(z1, dy))), back = sideAt(z1 - 0.16 * L);
    const x = Math.min(back + 2.2 * gr, Math.max(front + 1.6 * gr, cw / 2 + 3 * gr + 0.12));
    return { tg, z1, x, y };
  };
  let blisters = [], turret = null, pods = [];
  if (ch.weapons === 'nose') {
    const { tg, z1, x, y } = noseGun();
    for (const s of [1, -1]) blisters.push({ x: s * x, y, z1, len: 0.16 * L, r: gr * 2.6, mirror: s > 0 });
    for (const s of [1, -1]) hp.push({ at: [s * x, y, z1 + gl], box: { min: [s * x - gr * 3, y - gr * 3, z1 - 0.16 * L], max: [s * x + gr * 3, y + gr * 3, z1 + gl] } });
  } else if (ch.weapons === 'chin_turret') {
    const tg = 0.7, rT = clamp(0.045 * L, 0.3, 0.8), mh = 0.3 * D, y = bot(tg) - 0.45 * mh, z = zOf(tg);
    turret = { x: 0, y, z, r: rT, mount: { len: 0.14 * L, w: rT * 2.2, h: mh } };
    hp.push({ at: [0, y - rT * 0.55, z + rT + gl], box: { min: [-rT * 1.2, y - rT * 1.1, z - rT], max: [rT * 1.2, y, z + rT + gl] } });
  } else if (ch.weapons === 'wing' && wing && wing.hpS !== null) {
    const a = wing.hp;
    for (const s of [1, -1]) {
      const at = [s * a[0], a[1], a[2]], len = clamp(0.16 * L, 1, 3), r = gr * 1.8;
      pods.push({ s, at, len, r });
      hp.push({ at: [at[0], at[1] - r - 0.01, at[2] + len * 0.45 + gl * 0.6], box: { min: [at[0] - r, at[1] - 2 * r - 0.02, at[2] - len * 0.55], max: [at[0] + r, at[1], at[2] + len * 0.45 + gl * 0.6] } });
    }
  } else if (ch.weapons === 'wing') { // no wings (or no room under them): the guns go to the nose
    const { tg, z1, x, y } = noseGun();
    for (const s of [1, -1]) blisters.push({ x: s * x, y, z1, len: 0.16 * L, r: gr * 2.6, mirror: s > 0 });
    for (const s of [1, -1]) hp.push({ at: [s * x, y, z1 + gl], box: { min: [s * x - gr * 3, y - gr * 3, z1 - 0.16 * L], max: [s * x + gr * 3, y + gr * 3, z1 + gl] } });
  }
  // ---- fins ----
  const fins = [];
  if (ch.fins !== 'none') {
    const cf = 0.17 * L, sf = clamp((ch.fins === 'ventral' ? 0.5 : 0.9) * D, 0.6, 3.2), th = Math.max(0.05, 0.045 * cf);
    const tf = clamp(tOfZ(tailZ + 0.08 * L + cf / 2), 0.05, 0.4);
    if (ch.fins === 'single') fins.push({ x: 0, y: top(tf), z: zOf(tf), cf, sf, th, cant: 0 });
    else if (ch.fins === 'ventral') { const x = hw(tf) * 0.82; fins.push({ x, y: bot(tf), z: zOf(tf), cf, sf, th, cant: 180 - 28, mirror: true }); }
    else {
      const side = nac.find((q) => q.x > 0 && !q.under);
      const x = side ? side.x : hw(tf) * 0.6, y = block ? block.y + block.h : side ? side.y + side.R : yb + (surfY(S, tf, hw(tf) * 0.6, 1) ?? ext(tf).top);
      const zf = side ? side.z0 + Math.min(side.len, 0.5 * L) * 0.32 : zOf(tf);
      fins.push({ x, y, z: zf, cf, sf, th, cant: ch.fins === 'canted' ? Lg.cant + 10 : 0, mirror: true });
    }
  }
  // ---- cargo ----
  const cabin = !!R.cabin && ch.cargo === 'bay';
  const cargoPods = ch.cargo === 'pods' ? [1, -1].map((s) => ({ s, x: s * (hw(0.45) + 0.18 * D), y: mid(0.45) - 0.15 * D, z: zOf(0.45), len: 0.3 * L, w: 0.36 * D, h: 0.42 * D })) : [];
  // the bay: from behind the cockpit to the tail, floor on the inner belly; the ramp drops from the tail
  let bay = null;
  if (cabin) {
    // the bay: a deck on the inner keel from the ramp hinge to behind the cockpit; the ramp: hinged at the
    // front edge of a belly opening at the tail, lowered back onto the ground at ang deg (<= 20: a walkable ramp)
    const shell = bayShell(L), deck = 0.12, ang = 16, tb = 0.08;
    // (the deck ends behind the cockpit, and behind a chin turret's mount, which stands up into the hull)
    const tA = 0.03, tB = clamp(Math.min(tc - (clen / 2 + 0.7) / Lb, turret ? tOfZ(turret.z - turret.mount.len / 2 - 0.4) : 1), 0.25, 0.8);
    // the inner skin is the section scaled about its centre (hull shell_section): its half width at a body-local
    // height is kx x the outer half width at the matching outer height
    const secAt = new Map(), halfW = (t, yl) => {
      const tt = clamp(Math.round(t * 2000) / 2000, 0, 1);
      if (!secAt.has(tt)) secAt.set(tt, sectionOf(S, tt, resFor(ch.language, R.budget).seg / 2)); // (the mesh's own polygon: its vertices sit at u = j / segments, and a facet's chord rides above the curve)
      return secAt.get(tt).halfWidth(yl);
    };
    const inner = (t, yl) => {
      const e = ext(t), hh = Math.max(1e-6, (e.top - e.bottom) / 2), sh = Math.min(shell, Math.max(0.01, Math.min(e.w, hh)) * 0.4);
      const kx = Math.max(0.2, 1 - sh / Math.max(1e-6, e.w)), ky = Math.max(0.2, 1 - sh / hh), cy = (e.top + e.bottom) / 2;
      return kx * halfW(t, cy + (yl - cy) / ky);
    };
    // (the deck rests on the inner keel; on a rounded belly it rises until the hold is wide enough at its
    // underside: a fifth of the narrowest body width over the bay, at most 0.6 m up; the ramp length follows from its height)
    let floorY = 0, rampLen = 0, zH = 0, tH = 0, half = 0, keelY = 0;
    const span = () => [...Array(13).keys()].map((i) => tH + ((tB - tH) * i) / 12);
    for (let it = 0; it < 4; it++) {
      if (it === 0) floorY = yb + ext(tA).bottom + shell + deck;
      rampLen = (floorY - tb) / Math.sin(ang * D2R); zH = tailZ + 0.15 + rampLen; tH = clamp(tOfZ(zH), tA, tB);
      const ts = span(), bm = Math.max(...ts.map((t) => ext(t).bottom)), want = 0.22 * Math.min(...ts.map((t) => ext(t).w)) + 0.3;
      let lift = 0;
      const halfAt = (fy) => Math.min(...ts.map((t) => Math.min(inner(t, fy - yb - deck + 0.02), inner(t, fy - yb + 0.02))));
      while (lift < 0.6 && halfAt(yb + bm + shell + deck + lift) < want) lift += 0.06;
      floorY = yb + bm + shell + deck + lift; keelY = yb + bm + shell;
      half = halfAt(floorY);
    }
    // (0.3 m clear of the inner skin: the mesh resamples the section and cuts its corners a little)
    const floorW = Math.max(0.6, 2 * (half - 0.3));
    // (a raised deck stands on the keel: its section narrows down to the width the hold has just over the keel)
    let baseW = floorW;
    if (floorY - keelY - deck > 0.03) { const ts = [...Array(13).keys()].map((i) => tH + ((tB - tH) * i) / 12); baseW = clamp(1.6 * Math.min(...ts.map((t) => inner(t, keelY - yb + 0.012))), 0.05, floorW); }
    const rampW = clamp(Math.min(2.6, floorW - 0.2, 2 * (inner(tH, floorY - yb) - 0.25)), 0.6, 2.6); // (at the hinge: aft of it the ramp leaves through the belly opening)
    let headroom = Infinity;
    for (let i = 0; i <= 12; i++) { const t = tH + ((tB - tH) * i) / 12; headroom = Math.min(headroom, yb + ext(t).top - shell - floorY); }
    const doorH = Math.min(headroom, yb + ext(tH).top - shell - floorY);
    // the walkable strip: as wide as the hold is at head height (2 m over the deck; the walls lean in)
    let headHalf = Infinity;
    for (let i = 0; i <= 12; i++) { const t = tH + ((tB - tH) * i) / 12; headHalf = Math.min(headHalf, inner(t, floorY - yb + 2.0) || 0); }
    const walkW = clamp(Math.min(floorW - 0.1, 2 * (headHalf - 0.2)), 0.6, floorW);
    // the belly opening (body stations t, around the keel u): just wider than the ramp
    const uHalf = (() => { const t = (tA + tH) / 2; let u = 0.5; for (let k = 1; k <= 64; k++) { const uu = 0.5 - (0.25 * k) / 64, p = S.point(t, uu); if (p[0] > rampW / 2 + 0.12) { u = uu; break; } } return Math.max(0.5 - u, 1.05 / resFor(ch.language, R.budget).seg); })();
    bay = { shell, deck, ang, tb, tA, tB, tH, zH, floorY, keelY, baseW, floorW, walkW, rampW, rampLen, headroom, doorH, uHalf, z1: zOf(tB) };
    // legs beside the lowered ramp step outboard of it (or forward of its hinge when the body is too narrow)
    const xr = rampW / 2 + gearR * 3.5 + 0.2, zr = zH + gearR * 5 + 0.2;
    for (const q of legs) {
      if (q[1] > zr || Math.abs(q[0]) >= xr) continue;
      const t = tOfZ(q[1]);
      if (xr <= 0.9 * hw(t)) q[0] = r4(Math.sign(q[0] || 1) * xr);
      else q[1] = r4(zr);
    }
  }
  // ---- mass, thrust, ground ----
  // centre of mass: the body's volume by station, the nacelles (engines are dense), the wings (light)
  let M = 0, my = 0, mz = 0, mx = 0;
  for (let i = 0; i < 24; i++) { const t = (i + 0.5) / 24, e = ext(t), v = 2 * e.w * (e.top - e.bottom) * 0.8 * (Lb / 24); M += v; my += v * (yb + (e.top + e.bottom) / 2); mz += v * zOf(t); }
  for (const q of nac) { const v = Math.PI * q.R * q.R * q.len * 1.8; M += v; my += v * q.y; mz += v * (q.z0 + q.len / 2); mx += v * q.x; }
  if (wing) { const v = 2 * wing.span * (wing.root + wing.tip) / 2 * wing.root * 0.1 * 0.6; M += v; my += v * (wing.at[1] + wing.span * Math.sin(wing.dihedral * D2R) / 2); mz += v * wing.at[2]; }
  const com = [mx / M, my / M, mz / M];
  // the gear carries the centre of mass: the rearmost (foremost) legs step back (forward) until it lies inside
  // the footprint with a margin; a leg past the end of the body stands under a boom or nacelle there (its mount
  // height given: legMount)
  const legMount = legs.map(() => null), mS = 0.2 * com[1] + 0.2;
  const moveLeg = (i, z) => {
    const q = legs[i], t = tOfZ(z), f = q[0] / Math.max(1e-6, hw(tOfZ(q[1])));
    if (t >= 0.06 && t <= 0.92) { q[1] = r4(z); q[0] = r4(f * hw(t)); legMount[i] = null; return; }
    const host = nac.find((n) => n.x !== 0 && Math.sign(n.x) === Math.sign(q[0] || 1) && z > n.z0 + 0.3 && z < n.z0 + n.len - 0.3);
    if (host) { q[0] = r4(host.x); q[1] = r4(z); { const pb = podBranch(ch.language, { x: host.x, y: host.y, z0: host.z0, len: host.len, R: host.R, noseK: host.boom ? 0.5 : 0.62 }), S2 = hullSurface(pb); legMount[i] = r4(pb.at[1] + S2.point(clamp(S2.tOf(z - pb.at[2]), 0, 1), 0.5)[1] + 0.015); } } // (1.5 cm into the boom's keel, as the mesh has it)
    else { const tt = clamp(t, 0.06, 0.92); q[1] = r4(zOf(tt)); q[0] = r4(f * hw(tt)); }
  };
  { const zLo = Math.min(...legs.map((q) => q[1])); if (zLo > com[2] - mS) legs.forEach((q, i) => { if (q[1] === zLo) moveLeg(i, com[2] - mS - 0.15); }); }
  { const zHi = Math.max(...legs.map((q) => q[1])); if (zHi < com[2] + mS) legs.forEach((q, i) => { if (q[1] === zHi) moveLeg(i, com[2] + mS + 0.15); }); }
  // (a leg under the body keeps its bay on the flat of the belly: a bay over the lower chamfer or the turn of the
  // bilge cuts into it; it moves in by at most 40 %)
  legs.forEach((q, i) => {
    if (legMount[i] !== null || !q[0]) return;
    const t = clamp(Math.round(tOfZ(q[1]) * 1000) / 1000, 0, 1), flat = sectionOf(S, t, resFor(ch.language, R.budget).seg / 2).halfWidth(ext(t).bottom + 0.04) || 0;
    const keep = bay && q[1] <= bay.zH + gearR * 5 + 0.2 ? Math.min(Math.abs(q[0]), bay.rampW / 2 + gearR * 3.5 + 0.2) : 0; // (and stays outboard of a lowered ramp)
    const ax = Math.max(0.6 * Math.abs(q[0]), keep, Math.min(Math.abs(q[0]), flat - 3.5 * gearR));
    q[0] = r4(Math.sign(q[0]) * ax);
  });
  // (a leg aft of the ramp hinge stands outboard of the belly opening at its own station: the opening's u
  // range is wider in metres where the body is wider)
  if (bay) legs.forEach((q, i) => {
    if (legMount[i] !== null || q[1] > bay.zH + gearR * 5 + 0.2) return;
    const t = clamp(tOfZ(q[1]), 0, 1), ox = Math.abs(S.point(t, 0.5 - bay.uHalf)[0]) + gearR * 3.5 + 0.2;
    if (Math.abs(q[0]) < ox && ox <= 0.9 * hw(t)) q[0] = r4(Math.sign(q[0] || 1) * ox);
  });
  const thrustY = nac.reduce((s, q) => s + q.y * q.R * q.R, 0) / Math.max(1e-9, nac.reduce((s, q) => s + q.R * q.R, 0));
  // the lowest point that is not gear: belly, nacelles, ventral fins, wing tips, turret, pods
  const lows = [yb + Math.min(...[0, 0.25, 0.5, 0.75, 1].map((t) => ext(t).bottom)), ...nac.map((q) => q.y - q.R), ...(block ? [block.y - block.h] : [])];
  for (const f of fins) if (f.cant > 90) lows.push(f.y - f.sf * Math.cos((180 - f.cant) * D2R));
  if (wing) lows.push(wing.tipY - 0.1 * wing.tip, ...pods.map((p) => p.at[1] - 2 * p.r));
  if (turret) lows.push(turret.y - turret.r * 1.1);
  for (const c of cargoPods) lows.push(c.y);
  const lowest = Math.min(...lows);
  // ---- boxes for the solver (and the built-part checks) ----
  const boxes = {};
  const leg = (x, z, i) => { boxes[`leg_${i}`] = { min: [x - gearR * 3.5, 0, z - gearR * 5], max: [x + gearR * 3.5, (legMount[i - 1] ?? yb) - 0.02, z + gearR * 5] }; }; // (up to its mount: the belly, or a boom)
  legs.forEach(([x, z], i) => leg(x, z, i + 1));
  boxes.legs = { min: [Math.min(...legs.map((q) => q[0])) - gearR * 3.5, 0, Math.min(...legs.map((q) => q[1])) - gearR * 5], max: [Math.max(...legs.map((q) => q[0])) + gearR * 3.5, yb + 0.2, Math.max(...legs.map((q) => q[1])) + gearR * 5] };
  boxes.canopy = { min: [cx - cw / 2, sillY - chh, cz - clen / 2], max: [cx + cw / 2, sillY + chh, cz + clen / 2] };
  // the cockpit tub under the glazing (ship_canopy: 0.8 x the glass height deep, 0.6 x its length)
  boxes.tub = { min: [cx - cw * 0.45, sillY - 1.1 * chh - 0.12, cz - clen * 0.34], max: [cx + cw * 0.45, sillY, cz + clen * 0.34] };
  if (wing) boxes.wing_root = wing.rootBox;
  hp.forEach((h, i) => { boxes[`hp_${i + 1}`] = h.box; });
  if (hp.length) boxes.hardpoints = { min: [0, 1, 2].map((k) => Math.min(...hp.map((h) => h.box.min[k]))), max: [0, 1, 2].map((k) => Math.max(...hp.map((h) => h.box.max[k]))) };
  if (bay) {
    boxes.door = { min: [-bay.rampW / 2, bay.floorY, bay.zH - 0.2], max: [bay.rampW / 2, bay.floorY + Math.max(0, bay.doorH), bay.zH + 0.2] };
    boxes.bay = { min: [-bay.floorW / 2, bay.floorY, bay.zH], max: [bay.floorW / 2, bay.floorY + Math.max(0, bay.headroom), bay.z1] };
  }
  boxes.figure = { min: [-0.35, 0, -0.3], max: [0.35, 1.9, 0.3] };
  const sx = legs.map((q) => q[0]), sz = legs.map((q) => q[1]);
  return {
    role, R, line, body, yb, zc, L, B, D, tc, block, eye, seat, cx, sillY, cz, cw, clen, chh, cu, nac, re, Rn, wing, legs, legMount, gearR, hp, blisters, turret, pods, fins, cargoPods, bay, com, thrustY, lowest,
    anchors: { eye, seat, nose: [0, mid(1), noseZ] }, boxes,
    normals: {},
    support: { min: [Math.min(...sx), Math.min(...sz)], max: [Math.max(...sx), Math.max(...sz)] },
    sightDeg: (() => { let worst = 90; for (let i = 1; i <= 16; i++) { const t = tc + ((1 - tc) * i) / 16, z = zOf(t), y = top(t); if (z - eye[2] < 0.3) continue; worst = Math.min(worst, Math.atan2(eye[1] - y, z - eye[2]) / D2R); } return worst; })(),
    pilotRoom: Dtc + chh, canopyRoom, canopyDev, canopySag: sag(clen),
    wingMargin: wing ? Math.min(noseZ - wing.zMax, wing.zMin - tailZ) : 1,
    hw, top, bot, mid, zOf, tOfZ, ext, surf: (t, x, dy) => { const y = surfY(S, t, x, dy); return y === null ? null : yb + y; },
  };
}

// ---------- build ----------
/** Segments round a pod section: polygon sections keep their corners; round ones turn under the crease angle (12 x 30 deg). */
const podSeg = (lang) => (lang === 'angular' || lang === 'industrial' ? 8 : 14);
/** plan / profile of a loft with chamfered ends, rounded (the branch fields). */
const ends = (plan, prof, len, c) => { const e = chamferEnds(plan, prof, len, c); return { plan: e.plan.map(R4), profile: e.profile.map(R4) }; };
/** Hull branch of a pod / nacelle / boom: a body of revolution-like loft along z, tail at z0. */
function podBranch(lang, { x, y, z0, len, R, w = null, h = null, noseK = 0.55, tailK = 0.9, color = '@secondary', mirror = false, flatNose = false }) {
  const W = w ?? R, H = h ?? R;
  const ce = chamferEnds([[0, W * tailK], [0.08, W], [0.72, W], [1, W * (flatNose ? 1 : noseK)]], [[0, H * (1 + tailK), H * (1 - tailK)], [0.08, 2 * H, 0], [0.72, 2 * H, 0], [1, H * (1 + (flatNose ? 1 : noseK)), H * (1 - (flatNose ? 1 : noseK))]], len, Math.min(0.08, 0.15 * Math.min(W, H)));
  return {
    length: r4(len), width: r4(2 * W), height: r4(2 * H), at: R4([x, y - H, z0 + len / 2]),
    plan: ce.plan.map(R4),
    profile: ce.profile.map(R4),
    section: POD_SECTION[lang], rings: 6, segments: podSeg(lang), color, ...(mirror ? { mirror: 'x' } : {}),
  };
}
/** Hull branch of a fin standing up from its root at (x, y, z) (sunk by sink), canted by cant deg (outward for +x). */
function finBranch(lang, f, sink, color) {
  const { cf, sf, th } = f;
  const H = sf + sink;
  return {
    length: r4(cf), width: r4(2 * th), height: r4(H), at: R4([f.x, f.y - sink, f.z]),
    ...ends([[0, th * 0.35], [0.22, th], [0.7, th], [1, th * 0.3]], [[0, H * 0.92, 0], [0.14, H, 0], [0.42, H * 0.86, 0], [1, sink + 0.06 * sf, 0]], cf, 0.25 * th),
    section: FIN_SECTION[lang], interp: 'linear', rings: 4, segments: lang === 'angular' || lang === 'industrial' ? 6 : 10, color,
    ...(f.cant ? { rotate: [0, 0, -f.cant] } : {}), ...(f.mirror ? { mirror: 'x' } : {}),
  };
}

/**
 * Build a ship into the form kit F from its layout X. Parts are pushed whole (F.push): the ship kit paints
 * them from the livery roles; the body is one fused hull.
 */
export function shipBuild(F, P, ch, X) {
  const lang = ch.language, Lg = LANG[lang], line = X.line, L = X.L;
  const { body, yb } = X;
  // in a styled project every colour is a role and each role has one finish, so the ship stays inside the
  // class's material (draw call) budget: the kits' own fixed colours take roles, and a small ship carries
  // its nav lights as sockets only (the two coloured lamps would be two more materials)
  const styled = !!F.style?.styled;
  const KIT_ROLES = styled
    ? { canopy: { fastener: '@trim', seat_frame: '@dark', stick: '@dark' }, engine: { dark: '@dark', trim: '@metal', groove: '@dark' }, gear: { strut: '@trim', piston: '@dark', dark: '@dark', hose: '@dark' } }
    : { canopy: {}, engine: {}, gear: null };
  const navOff = styled && X.R.cls === 'vehicle_small';
  // (and the kit's finish per role, for the parts built here and for the style fit's repaints after the build)
  if (styled) { const own = Object.getPrototypeOf(F).material; F.material = (role) => (role === 'metal' ? 'bare_metal' : role === 'glass' || role === 'emissive' ? own.call(F, role) : undefined); }
  const branches = [];
  if (X.block) { const b = X.block; branches.push({ length: r4(b.len), width: r4(2 * b.w), height: r4(2 * b.h), at: R4([0, b.y - b.h, b.z0 + b.len / 2]), ...ends([[0, b.w * 0.96], [0.1, b.w], [0.62, b.w], [1, b.w * 0.5]], [[0, 2 * b.h * 0.97, 2 * b.h * 0.03], [0.1, 2 * b.h, 0], [0.62, 2 * b.h, 0], [1, b.h * 1.6, b.h * 0.4]], b.len, Math.min(0.1, 0.08 * b.h)), section: POD_SECTION[lang], rings: 6, segments: podSeg(lang), color: '@secondary' }); }
  // engines: nacelles / pods / booms (the boom and its spar for twin booms)
  for (const q of X.nac) {
    if (q.mirror === false) continue; // the -x copy comes from the +x branch's mirror
    branches.push(podBranch(lang, { x: q.x, y: q.y, z0: q.z0, len: q.len, R: q.R, color: q.boom ? '@secondary' : '@secondary', mirror: !!q.mirror, noseK: q.boom ? 0.5 : 0.62 }));
    if (q.pylon || q.boom) {
      const xi = X.hw(0.3) * 0.45, xo = Math.abs(q.x) - q.R * 0.3, zc2 = q.z0 + q.len * (q.boom ? 0.62 : 0.5), ln = q.len * (q.boom ? 0.3 : 0.42);
      const ph = q.R * 0.5, pw = (xo - xi) / 2;
      branches.push({ length: r4(ln), width: r4(2 * pw), height: r4(ph), at: R4([(xi + xo) / 2, q.y - ph / 2, zc2]), ...ends([[0, pw * 0.96], [0.2, pw], [0.8, pw], [1, pw * 0.96]], [[0, ph * 0.8, ph * 0.2], [0.25, ph, 0], [0.75, ph, 0], [1, ph * 0.7, ph * 0.3]], ln, Math.min(0.06, 0.15 * ph)), section: POD_SECTION[lang], rings: 4, segments: podSeg(lang), color: '@secondary', mirror: 'x' });
    }
  }
  // fins
  for (const f of X.fins) branches.push(finBranch(lang, f, Math.min(0.3 * f.sf, 0.25 * X.D), line.livery?.caps ? '@base' : '@base'));
  // intakes
  if (ch.intakes !== 'none') {
    const ti = ch.intakes === 'dorsal' ? clamp(X.tc - 0.24, 0.2, 0.7) : ch.intakes === 'chin' ? 0.48 : 0.6;
    const len = 0.2 * L, w = ch.intakes === 'cheek' ? 0.28 * X.hw(ti) : 0.4 * X.hw(ti), h = 0.28 * X.D;
    const z0 = X.zOf(ti) - len / 2;
    if (ch.intakes === 'cheek') branches.push(podBranch(lang, { x: X.hw(ti) * 0.92, y: X.mid(ti), z0, len, R: w, h, color: '@secondary', mirror: true, flatNose: true }));
    else if (ch.intakes === 'chin') branches.push(podBranch(lang, { x: 0, y: X.bot(ti) + h * 0.5, z0, len, R: w, h, color: '@secondary', flatNose: true }));
    else branches.push(podBranch(lang, { x: 0, y: X.top(ti) + h * 0.15, z0, len, R: w, h: h * 0.8, color: '@secondary', flatNose: true }));
  }
  // dorsal spine: a raised fairing from behind the canopy to the engines (the hump that ties them together)
  // (not on a 6k snub: the triangle budget goes to the forms that make the silhouette)
  if (ch.hull !== 'flying_wing' && !(ch.intakes === 'dorsal') && X.R.budget > 6000) {
    const t1 = clamp(X.tc - (X.clen / 2 + 0.1) / X.body.Lb, 0.2, 0.8), t0 = 0.06, len = (t1 - t0) * X.body.Lb, w = 0.3 * X.hw(0.4), h = 0.16 * X.D;
    if (len > 1) {
      const K = [0, 0.15, 0.5, 0.85, 1], rise = [0.35, 1, 1, 0.8, 0.15];
      const prof = K.map((k, i) => { const y = X.top(t0 + k * (t1 - t0)) - yb; return [k, y + rise[i] * h, y - 0.4 * h]; });
      branches.push({ length: r4(len), width: r4(2 * w), height: r4(1.4 * h), at: R4([0, yb, X.zOf(t0) + len / 2]), ...ends([[0, w * 0.55], [0.15, w], [0.75, w * 0.9], [1, w * 0.35]], prof, len, Math.min(0.06, 0.2 * h)), section: POD_SECTION[lang], rings: 6, segments: podSeg(lang), color: '@secondary' });
    }
  }
  // gun blisters (flat fronts: the barrels touch them), turret mount, cargo pods
  for (const b of X.blisters) if (b.mirror !== false) branches.push(podBranch(lang, { x: b.x, y: b.y, z0: b.z1 - b.len, len: b.len, R: b.r, color: '@secondary', mirror: true, flatNose: true }));
  if (X.turret) { const T = X.turret, m = T.mount; branches.push({ length: r4(m.len), width: r4(m.w), height: r4(m.h), at: R4([0, T.y, T.z]), ...ends([[0, m.w * 0.35], [0.25, m.w / 2], [0.75, m.w / 2], [1, m.w * 0.35]], [[0, m.h * 0.7, 0], [0.25, m.h, 0], [0.75, m.h, 0], [1, m.h * 0.7, 0]], m.len, Math.min(0.06, 0.12 * m.h)), section: { points: [[0, 1], [1, 1], [1, -1], [-1, -1], [-1, 1]], chamfer: 0.25 }, rings: 4, segments: 8, color: '@secondary' }); }
  for (const c of X.cargoPods) if (c.s > 0) branches.push(podBranch(lang, { x: c.x, y: c.y + c.h, z0: c.z - c.len / 2, len: c.len, R: c.w, h: c.h, color: '@secondary', mirror: true }));
  // the body: the panel rhythm and the livery layout of the line (or the language) as PAINT: flat colour
  // bands (plates with lift 0: no step, so no razor-edged walls; geometric grooves read as sharp edges)
  const res = resFor(lang, X.R.budget);
  const panels = line.panels ?? { rings: lang === 'industrial' ? 0.16 : lang === 'angular' ? 0.1 : 0.05, seams: lang === 'industrial' ? [0.25] : [], plates: 'none' };
  const liv = line.livery ?? { nose: true, spine: lang === 'sleek', bands: lang === 'angular' ? [0.52] : [], tail: lang === 'industrial', belly: true, caps: true };
  const Lb = X.body.Lb, lw = (m) => r4(m / Lb);
  const plates = [];
  // (no ring band on the swell where a pod grows out of its boom: a narrow band on a sharp turn reads as a razor edge)
  const nr = Math.round(panels.rings * Lb / 2);
  for (let i = 0; i < nr; i++) { const t = 0.14 + (0.62 * (i + 0.5)) / nr; if (Math.abs(t - X.tc) > 0.14 && !(ch.hull === 'pod_and_boom' && t > 0.3 && t < 0.66)) plates.push({ t: [r4(t), r4(t + lw(0.05))], u: [0, 1], lift: 0, texture: '@trim' }); }
  for (const s of panels.seams) plates.push({ t: [0.12, r4(Math.max(0.2, X.tc - 0.14))], u: [r4(s - 0.004), r4(s + 0.004)], lift: 0, texture: '@trim', mirror: true });
  if (liv.belly || panels.plates === 'belly') plates.push({ t: [0.06, 0.94], u: [0.36, 0.64], lift: 0, texture: '@secondary' });
  if (liv.spine) plates.push({ t: [0.08, r4(Math.max(0.2, X.tc - 0.12))], u: [0.985, 0.015], lift: 0, texture: '@accent' });
  for (const b of liv.bands || []) plates.push({ t: [r4(b), r4(b + lw(0.3))], u: [0, 1], lift: 0, texture: '@accent' });
  if (liv.tail) plates.push({ t: [r4(lw(0.25)), r4(lw(0.7))], u: [0, 1], lift: 0, texture: '@accent' });  const def = {
    type: 'hull', name: 'body', length: body.def.length, width: body.def.width, height: body.def.height, at: R4([0, yb, X.zc]),
    plan: body.def.plan, profile: body.def.profile, sections: body.def.sections, rings: res.rings, segments: res.seg, color: '@base',
    ...(plates.length ? { plates } : {}),
    ...(X.bay ? { shell: r4(X.bay.shell), shell_section: true, ...(styled ? { inner: '@dark', rim: '@trim' } : {}), openings: [{ t: [r4(X.tOfZ(X.zOf(0) + 0.15)), r4(X.bay.tH)], u: [r4(0.5 - X.bay.uHalf), r4(0.5 + X.bay.uHalf)], id: 'ramp' }] } : {}),
    ...(branches.length ? { branches: branches.map((b) => ({ ...b, at: R4([b.at[0], b.at[1] - yb, b.at[2] - X.zc]), ...(X.R.budget <= 6000 ? { ...(b.segments > 10 ? { segments: 10 } : {}), ...(b.rings > 4 ? { rings: 4 } : {}) } : {}) })) } : {}),
  };
  F.push(def, 'large');
  F.anchorBox('body', [-X.B / 2, yb, X.zOf(0)], [X.B / 2, yb + X.D, X.zOf(1)]);
  // canopy (framed glazing + the cockpit tub, seat and console: the first-person interior)
  const style = ch.cockpit === 'flush' ? 'faired' : ch.cockpit === 'tandem' ? 'stepped' : 'bubble';
  F.push({ type: 'ship_canopy', name: 'canopy', on_hull: { hull: 'body', t: r4(X.tc), u: X.cu, lift: 0.04 }, len: X.clen, w: X.cw, h: X.chh, style, bars: line.bars ?? (ch.cockpit === 'tandem' ? 2 : lang === 'industrial' ? 2 : lang === 'angular' ? 1 : 0), hinge: 'rear', seat_fasteners: true, ...KIT_ROLES.canopy }, 'large');
  // wings
  if (X.wing) {
    const w = X.wing;
    F.push({ type: 'ship_wing', name: 'wing', at: R4(w.at), root_x: w.rootX, span: w.span, root: w.root, tip: w.tip, sweep: w.sweep, thickness: Lg.wingT, section: Lg.airfoil, dihedral: r4(w.dihedral), tip_shape: Lg.tip, hardpoints: [w.hpS ?? 0.62], tip_band: 0, color: '@base', ...(navOff ? { nav_lights: false } : {}) }, 'large'); // (one closed panel per side: no tip band, no cut control surfaces, so its root seats in the body)
  }
  // engine nozzles set into the nacelle tails
  const nozzle = line.nozzle ?? (lang === 'industrial' ? 'rect' : lang === 'angular' ? 'petals' : 'round');
  let ei = 0;
  for (const q of X.nac) {
    if (q.mirror === false) continue;
    ei++;
    const r = q.R / 1.22, le = Math.max(0.4, 1.1 * r);
    F.push({ type: 'ship_engine', name: `engine_${ei}`, at: R4([q.x, q.y, q.z0 + le / 2 - 0.01]), mount: 'none', intake: 'none', r: r4(r), len: r4(le), nozzle, nacelle: lang === 'industrial' ? 'square' : 'round', detail: false, color: '@trim', ring_r: r4(Math.max(0.02, r * 0.035)), ...(X.R.budget <= 6000 ? { segments: 8 } : {}), ...KIT_ROLES.engine, ...(q.mirror ? { mirror: 'x' } : {}) }, 'medium');
  }
  // guns
  const gl = clamp(0.1 * L, 0.7, 2.4), gr = clamp(0.012 * L, 0.05, 0.16);
  // a turned barrel / pod along +z from rom (rounded rims: a revolve, never a razor-edged cylinder)
  const turned = (name, from, r, len, kind, tier, mirror) => { const n = F.head(name, { from, profile: [[0, 0], [r, 0], [r, len], [0, len]], kind, tier, fillet: r4(0.3 * r), sides: tier === 'small' ? 8 : 12 }); if (mirror) F.mirror(n); return n; };
  for (const b of X.blisters) if (b.mirror !== false) turned('gun', R4([b.x, b.y, b.z1]), r4(gr), r4(gl), 'metal', 'small', true);
  for (const p of X.pods) if (p.s > 0) {
    turned('gun_pod', { anchor: 'wing_l.hp_1', offset: R4([0, -p.r - 0.012, -p.len * 0.55]) }, r4(p.r), r4(p.len), 'frame', 'medium', true);
    turned('gun', { anchor: 'wing_l.hp_1', offset: R4([0, -p.r - 0.012, p.len * 0.45]) }, r4(gr * 0.8), r4(gl * 0.6), 'metal', 'small', true);
  }
  if (X.turret) {
    const T = X.turret, tr = T.r;
    F.part({ type: 'revolve', name: 'turret', profile: [[0, 0], [tr, 0, tr * 0.08], [tr * 0.98, tr * 0.25], [tr * 0.86, tr * 0.55], [tr * 0.6, tr * 0.8], [0, tr * 0.9]].map(R4), segments: 16, rotate: [180, 0, 0], at: R4([0, T.y, T.z]), pivot: [0, 0, 0], color: '@secondary' }, { kind: 'frame', tier: 'medium' });
    // the barrels' backs touch the dome at their upper edge (the dome's radius at that depth)
    const prof = [[0, tr], [0.25, 0.98 * tr], [0.55, 0.86 * tr], [0.8, 0.6 * tr], [0.9, 0]], rAt = (d) => { const k = d / tr; for (let i = 1; i < prof.length; i++) if (k <= prof[i][0]) { const [a, ra] = prof[i - 1], [b, rb] = prof[i]; return ra + ((rb - ra) * (k - a)) / (b - a); } return 0; };
    const bx = tr * 0.35, bd = tr * 0.5, rr = Math.max(rAt(bd - gr * 0.9), rAt(bd + gr * 0.9));
    turned('gun', R4([bx, T.y - bd, T.z + Math.sqrt(Math.max(0, rr * rr - bx * bx)) + 0.004]), r4(gr * 0.9), r4(gl), 'metal', 'small', true);
  }
  // gear
  F.push({ type: 'gear_set', name: 'gear', hull: 'body', legs: X.legs.map((q, i) => (X.legMount[i] !== null ? [q[0], X.legMount[i], q[1]] : q)), foot: ch.gear === 'skids' ? 'skid' : 'pad', nose_foot: ch.gear === 'skids' ? 'skid' : 'pad', mass: X.L > 18 ? 'heavy' : X.L < 10 ? 'light' : 'medium', r: r4(X.gearR), ...(KIT_ROLES.gear ? { textures: KIT_ROLES.gear } : {}), ...(X.R.budget <= 6000 ? { segments: 8 } : {}), ...(X.R.cabin ? { bay_patch: false } : {}) }, 'medium'); // (a cabin hull's wide belly: the bay well's patch cuts into the shelled skin; the doors stay)
  // the walkable bay: a deck on the inner keel, the ramp on its hinge, walk / door / spawn markers
  if (X.bay) {
    const b = X.bay, A = b.ang * D2R, z1 = b.z1, zH = b.zH;
    // (a deck on the keel is a plate; a raised one is a solid trapezoid plinth standing on the keel, its corners rounded)
    if (b.floorY - b.keelY - b.deck > 0.03) { const h = b.floorY - b.keelY, wt = b.floorW / 2, wb = b.baseW / 2; F.part({ type: 'shape', name: 'deck', points: [[-wb, 0, { r: r4(Math.min(0.02, wb * 0.3)), n: 2 }], [wb, 0, { r: r4(Math.min(0.02, wb * 0.3)), n: 2 }], [wt, h - 0.012, { r: 0.05, n: 3 }], [-wt, h - 0.012, { r: 0.05, n: 3 }]].map((q) => [r4(q[0]), r4(q[1]), q[2]]), d: r4(z1 - zH), plane: 'xy', at: R4([0, b.keelY + 0.012, (zH + z1) / 2]), inside: 'body', color: '@trim' }, { kind: 'lower', tier: 'large', thin: b.deck }); }
    else F.part({ type: 'box', name: 'deck', w: r4(b.floorW), h: b.deck, d: r4(z1 - zH), at: R4([0, b.floorY - b.deck, (zH + z1) / 2]), inside: 'body', color: '@trim' }, { kind: 'lower', tier: 'large' });
    const top0 = [0, b.floorY, zH], u = [0, Math.sin(A), Math.cos(A)];
    const mid = top0.map((v, k) => v - (u[k] * b.rampLen) / 2);
    // (a part turns about its pivot: at = hinge - pivot puts the hinge on the deck edge)
    F.part({ type: 'box', name: 'ramp', w: r4(b.rampW), h: b.tb, d: r4(b.rampLen), rotate: [-b.ang, 0, 0], at: R4([0, b.floorY - b.tb, zH - b.rampLen / 2]), pivot: R4([0, b.tb, b.rampLen / 2]), color: '@secondary' }, { kind: 'frame', tier: 'large' });
    F.push({ type: 'marker', name: 'walk_bay', kind: 'walk', at: R4([0, b.floorY, (zH + z1) / 2]), dir: [0, 0, 1], data: { w: r4(b.walkW), d: r4(z1 - zH - 0.1), room: 'bay' } }, 'small');
    F.push({ type: 'marker', name: 'walk_ramp', kind: 'walk', at: R4(mid), dir: R4(u), data: { w: r4(b.rampW), d: r4(b.rampLen), kind: 'ramp', room: 'ramp' } }, 'small');
    F.push({ type: 'marker', name: 'door_marker', kind: 'door', at: R4(top0), dir: [0, 0, 1], data: { w: r4(b.rampW), h: r4(Math.max(0, b.doorH)), door: 'ramp', kind: 'ramp' } }, 'small');
    F.push({ type: 'marker', name: 'spawn_marker', kind: 'spawn', at: R4([0, 0, zH - b.rampLen * Math.cos(A) - 1.2]), dir: [0, 0, 1] }, 'small');
    F.socket('ramp', R4(top0), [0, 0, -1], 'ramp');
    F.socket('door_ramp', R4([0, b.floorY, zH + 0.3]), [0, 0, -1]);
  }
  // sockets: pilot seat, hardpoints by size, thrust points, gear contacts, nav lights, dock
  F.socket('pilot_seat', R4(X.seat), [0, 0, 1]);
  X.hp.forEach((h, i) => F.socket(`hp_${X.R.hp}_${i + 1}`, R4(h.at), [0, 0, 1]));
  let k = 0;
  for (const q of X.nac) { k++; F.socket(`engine_${k}`, R4([q.x, q.y, q.z0 - 0.3]), [0, 0, -1], undefined, { thrust: [0, 0, 1] }); }
  X.legs.forEach(([x, z], i) => F.socket(`gear_contact_${i + 1}`, R4([x, 0, z]), [0, -1, 0]));
  const tipL = X.wing ? X.wing.pt(1, 0.1, 0) : [X.B / 2, X.mid(0.5), X.zOf(0.5)];
  F.socket('nav_light_l', R4(tipL), [1, 0, 0]);
  F.socket('nav_light_r', R4([-tipL[0], tipL[1], tipL[2]]), [-1, 0, 0]);
  F.socket('nav_light_tail', R4([0, X.top(0.05), X.zOf(0)]), [0, 0, -1]);
  F.socket('dock', R4([0, X.top(0.45), X.zOf(0.45)]), [0, 1, 0]);
  // motion for later animation (recipe): canopy hinge, gear travel, turret yaw
  F.motion = {
    canopy: { part: 'canopy', hinge: 'rear', axis: [1, 0, 0], open_deg: -60 },
    gear: { parts: X.legs.map((_, i) => `gear_${i + 1}`), clips: ['gear_retract', 'gear_deploy'], stowed: 'folded back 90 deg into the bay, doors shut', deployed: 'down (rest)' },
    ...(X.turret ? { turret: { part: 'turret', axis: [0, 1, 0], yaw_deg: [-120, 120] } } : {}),
    ...(X.bay ? { ramp: { part: 'ramp', hinge: R4([0, X.bay.floorY, X.bay.zH]), axis: [1, 0, 0], deployed_deg: 0, stowed_deg: X.bay.ang, note: 'rest = lowered onto the ground; stowed = turned up about the hinge to the deck line' } } : {}),
  };
  // (styled: one finish per role, as the kits have it: painted parts share the plain role swatches of the
  // hull and the kits, metal is bare metal; glass and glowing parts keep their own)
  if (styled) for (const q of F.parts) {
    if (q.material === undefined || (q.material && typeof q.material === 'object' && q.material.preset) || q.glass) continue;
    if (q.color === '@metal') q.material = 'bare_metal';
    else delete q.material;
  }
}
