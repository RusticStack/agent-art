// Plant builders (package E4): tree (blossom | broadleaf | conifer | cypress | palm), shrub, hedge,
// flower_bed, grass, potted_plant. One call per plant kind; defaults from one number (h, metres in
// smooth). A seed gives a distinct variant of the same species (proportions fixed, branching and clumps
// reseeded); variants:n names a set a scene scatters by weight (<model>.v2 .. <model>.vN, resolved by
// plantVariant). detail low | medium | high = the same plant at a scatter, distance or hero budget.
//
// Look: a stylised low-poly game tree, not a lollipop and not leaf cards: a tapered trunk that forks into
// a few swept limbs, a crown of overlapping faceted blobs (conifers: drooping cone tiers; palms: arched
// fronds), ramp-texture shading (dark inside and low, light outside and high) and canopy normals bent out
// of the crown centre. Three materials at most per plant (trunk, foliage, blossom), shared across plants
// with the same colours. Wind: v of every plant UV is the sway weight; export {wind:true} writes it as
// the _WIND vertex attribute [weight, flutter] for packages/three applyWind.
// Petal / leaf emitters (package X1, not built here): sample points on the primitives of the blossom
// (plant_blossom_*) or foliage (plant_leaf_*) materials, weighted by _WIND.x; the part reply lists the
// crown centre and radii (crown_m) of every tree.
import { Mesh } from '../model/mesh.js';
import { triangulate } from '../poly2d.js';
import { parseColor, toHex } from '../color.js';
import { loft2 } from '../model/loft2.js';
import { mT } from '../model/math.js';
import { unknownOptions, unknownMessage, anyTypeOption } from '../model/options.js';
import { PART_DOCS, PART_COMMON } from '../model/registry.js';
import { U, v3, clamp01, rngOf, rampTex, uvOf, blob, limb, tier, frond, head, blade, area2, insetPoly, inside2 } from './geom.js';

const { add, sub, mul, norm, len } = v3;
export const TREE_KINDS = ['blossom', 'broadleaf', 'conifer', 'cypress', 'palm'];
export const PLANT_TYPES = ['tree', 'shrub', 'hedge', 'flower_bed', 'grass', 'potted_plant'];
const POT_PLANTS = ['shrub', 'grass', 'flowers', ...TREE_KINDS];
const DETAILS = ['low', 'medium', 'high'];
const DETAIL_ALIAS = { hero: 'high', near: 'high', scatter: 'medium', far: 'low', distance: 'low', 0: 'low', 1: 'medium', 2: 'high' };
/** Colour palettes: one per project keeps every plant of it in the same colours (and materials). */
export const PALETTES = {
  orison: { trunk: '#6e4c3c', leaf: '#5aa85a', blossom: '#f2a2c4', accent: '#ffd36b' },
  temperate: { trunk: '#5e4636', leaf: '#4c9446', blossom: '#f4efe6', accent: '#e8607a' },
  autumn: { trunk: '#5a4032', leaf: '#d8832e', blossom: '#e9b24c', accent: '#c4402e' },
  tropical: { trunk: '#86684a', leaf: '#3aaa66', blossom: '#ff8c5a', accent: '#ffd23c' },
};
const ROLES = ['trunk', 'leaf', 'blossom', 'accent'];
/** Default height (m) per kind and the crown width (x height). */
const TREE_H = { blossom: 5.5, broadleaf: 7, conifer: 9, cypress: 7, palm: 8 };
const TREE_W = { blossom: 0.92, broadleaf: 0.72, conifer: 0.4, cypress: 0.22, palm: 0.85 };
/**
 * Triangle budgets per detail (tree / shrub / grass / potted_plant: per plant; hedge: per metre of
 * path; flower_bed: per square metre). A hero tree a few thousand, a scatter tree a few hundred, a tuft tens.
 */
export const PLANT_BUDGETS = {
  tree: { low: 320, medium: 1300, high: 4500 },
  shrub: { low: 160, medium: 650, high: 2800 },
  hedge: { low: 60, medium: 220, high: 800 },
  flower_bed: { low: 320, medium: 820, high: 2400 },
  grass: { low: 16, medium: 40, high: 90 },
  potted_plant: { low: 420, medium: 1500, high: 4800 },
};
const r4 = (v) => Math.round(v * 1e4) / 1e4;

// ---------- options ----------
const fnum = (v, d, name) => { if (v === undefined || v === null) return d; const x = Number(v); if (!Number.isFinite(x)) throw new Error(`${name} must be a number (got ${JSON.stringify(v)})`); return x; };
const fpos = (v, d, name) => { const x = fnum(v, d, name); if (!(x > 0)) throw new Error(`${name} must be > 0 (got ${JSON.stringify(v)})`); return x; };
const frange = (v, d, lo, hi, name) => { const x = fnum(v, d, name); if (x < lo || x > hi) throw new Error(`${name} must be ${lo}..${hi} (got ${JSON.stringify(v)})`); return x; };
const fint = (v, d, lo, hi, name) => { if (v === undefined || v === null) return d; const x = Math.round(Number(v)); if (!(x >= lo && x <= hi)) throw new Error(`${name} must be a whole number ${lo}..${hi} (got ${JSON.stringify(v)})`); return x; };
function detailOf(v) {
  if (v === undefined || v === null) return 'medium';
  const d = DETAIL_ALIAS[v] ?? v;
  if (!DETAILS.includes(d)) throw new Error(`detail must be "low" (distance), "medium" (scatter, default) or "high" (hero) (got ${JSON.stringify(v)})`);
  return d;
}
/** Unknown options are errors naming the nearest valid one (src/model/options.js). */
// A key no part type knows is a typo: an error naming the nearest option. A key another part type uses
// (points, texture) does nothing on a plant: a note in the reply (as loft and ribbon do). -> notes
function checkOptions(a, type) {
  const docs = { PART_DOCS, PART_COMMON }, u = unknownOptions(a, type, docs);
  const typo = u.filter((x) => !anyTypeOption(x.key, docs));
  if (typo.length) throw new Error(`${unknownMessage(typo, type)}. Valid options: art_help {topic:"3d", section:"plants"}`);
  return u.filter((x) => anyTypeOption(x.key, docs)).map((x) => `option "${x.key}" does nothing on ${type}${x.near ? ` (did you mean "${x.near}"?)` : ''}`);
}
const hex = (c) => toHex(parseColor(c).slice(0, 3).map((x) => Math.round(x)));
const mixHex = (a, b, t) => { const p = parseColor(a), q = parseColor(b); return toHex([0, 1, 2].map((k) => Math.round(p[k] + (q[k] - p[k]) * t))); };
/**
 * Colour roles of a plant: the palette (default orison), kind tints the palette leaf when the agent did
 * not set it (conifers darker and cooler, palms and grass yellower), then colors:{..}, then color (the
 * main canopy role).
 */
function colorsOf(a, kind, main) {
  const pname = a.palette ?? 'orison';
  const pal = PALETTES[pname];
  if (!pal) throw new Error(`palette must be one of ${Object.keys(PALETTES).join(', ')} (got ${JSON.stringify(a.palette)}); or set colors:{trunk, leaf, blossom, accent}`);
  const c = { ...pal };
  const own = a.colors ?? {};
  if (typeof own !== 'object' || Array.isArray(own)) throw new Error('colors must be {trunk?, leaf?, blossom?, accent?} ("#rrggbb" each)');
  for (const k of Object.keys(own)) if (!ROLES.includes(k)) throw new Error(`colors.${k} is not a colour role (roles: ${ROLES.join(', ')})`);
  if (own.leaf === undefined) {
    if (kind === 'conifer') c.leaf = mixHex(pal.leaf, '#1c5a4a', 0.45);
    else if (kind === 'cypress') c.leaf = mixHex(pal.leaf, '#2a5e3c', 0.38);
    else if (kind === 'palm' || kind === 'grass') c.leaf = mixHex(pal.leaf, '#a8d050', 0.28);
  }
  if (own.trunk === undefined && kind === 'palm') c.trunk = mixHex(pal.trunk, '#b89466', 0.5);
  for (const k of ROLES) if (own[k] !== undefined) c[k] = hex(own[k]);
  if (a.color !== undefined && a.color !== null) c[main] = hex(a.color);
  return { ...c, palette: pname };
}
const shadingOf = (v) => { const s = v ?? 'soft'; if (!['soft', 'faceted'].includes(s)) throw new Error(`shading must be "soft" (bent normals, default) or "faceted" (flat facets) (got ${JSON.stringify(v)})`); return s === 'faceted' ? 0.85 : 0.22; };

// ---------- tree ----------
/** tree {kind, h, w?, r?, lean?, branches?, density?, age?, detail?, seed?, variants?, palette?, colors?, color?, shading?} */
export function tree(a, ctx) {
  const optNotes = checkOptions(a, 'tree');
  const kind = a.kind ?? 'blossom';
  if (!TREE_KINDS.includes(kind)) throw new Error(`tree kind must be ${TREE_KINDS.join(' | ')} (got ${JSON.stringify(a.kind)}); shrubs, hedges, flowers and grass are their own part types (shrub, hedge, flower_bed, grass)`);
  const H = fpos(a.h, TREE_H[kind] * U, 'h');
  const o = {
    kind, H, W: fpos(a.w, TREE_W[kind] * H, 'w'), R0: a.r !== undefined ? fpos(a.r, 0, 'r') : null,
    lean: a.lean !== undefined ? frange(a.lean, 0, -45, 45, 'lean') : null, branches: a.branches !== undefined ? fint(a.branches, 0, kind === 'palm' ? 3 : 2, kind === 'palm' ? 16 : 9, 'branches') : null,
    density: frange(a.density, 1, 0.2, 1.6, 'density'), age: frange(a.age, 1, 0.2, 1, 'age'), detail: detailOf(a.detail), seed: Math.round(fnum(a.seed, 1, 'seed')),
    variants: fint(a.variants, 1, 1, 12, 'variants'), facet: shadingOf(a.shading),
  };
  const col = colorsOf(a, kind, kind === 'blossom' ? 'blossom' : 'leaf');
  const tex = { trunk: rampTex(ctx, 'trunk', col.trunk), leaf: rampTex(ctx, 'leaf', col.leaf), blossom: rampTex(ctx, 'blossom', col.blossom), accent: rampTex(ctx, 'accent', col.accent) };
  const m = new Mesh();
  const crown = kind === 'conifer' ? conifer(m, tex, o) : kind === 'cypress' ? cypress(m, tex, o) : kind === 'palm' ? palm(m, tex, o) : deciduous(m, tex, o);
  if (optNotes.length) m.notes = optNotes;
  return finish(m, 'tree', o, { kind, crown, colors: col });
}

const LVL = { low: 0, medium: 1, high: 2 };
const SIDES = { low: 4, medium: 6, high: 8 };
/** Blossom and broadleaf: trunk to a fork, swept main limbs (+ twigs), a crown of overlapping blobs. */
function deciduous(m, tex, o) {
  const { H, W, kind, detail } = o;
  const bl = kind === 'blossom';
  const rT = rngOf(o.seed, `${kind}:trunk`), rB = rngOf(o.seed, `${kind}:branch`), rC = rngOf(o.seed, `${kind}:crown`);
  const R0 = (o.R0 ?? H * (bl ? 0.046 : 0.042)) * (0.55 + 0.45 * o.age);
  const lean = ((o.lean ?? rT.range(-5, 5)) * Math.PI) / 180, lyaw = rT() * Math.PI * 2;
  const ld = [Math.cos(lyaw), Math.sin(lyaw)];
  const forkY = H * (bl ? 0.34 : 0.36) * rT.jit(1, 0.06);
  const F = [ld[0] * Math.tan(lean) * forkY, forkY, ld[1] * Math.tan(lean) * forkY];
  const wind = (y) => clamp01(y / H);
  const trunkShade = (y) => 0.22 + 0.45 * clamp01(y / H);
  const sides = SIDES[detail], lvl = LVL[detail];
  // trunk: a slight S bend, flared base
  const bend = rT.range(-1, 1) * forkY * 0.05, perp = [-ld[1], ld[0]];
  const tp = [[0, 0, 0], [F[0] * 0.3 + perp[0] * bend, forkY * 0.33, F[2] * 0.3 + perp[1] * bend], [F[0] * 0.68 - perp[0] * bend * 0.6, forkY * 0.68, F[2] * 0.68 - perp[1] * bend * 0.6], F];
  limb(m, tex.trunk, tp, [R0 * 1.35, R0, R0 * 0.88, R0 * 0.78], { sides: sides + (detail === 'low' ? 1 : 0), shade: (y) => trunkShade(y), wind });
  // crown volume (centre over the fork, leaning on)
  const Rx = W / 2;
  const cBot = forkY + (H - forkY) * (bl ? 0.2 : 0.06);
  const Ry = (H - cBot) / 2;
  const C = [F[0] * 1.25, cBot + Ry, F[2] * 1.25];
  const crown = { c: C, r: [Rx, Ry, Rx] };
  const full = 0.78 + 0.22 * o.age;
  const rc = Rx * (bl ? 0.42 : 0.47) * full, rcy = rc * (bl ? 0.66 : 0.82);
  const n = o.branches ?? (bl ? 4 : 4);
  const th0 = rB() * Math.PI * 2;
  const ends = [];
  for (let i = 0; i < n; i++) {
    const th = th0 + (i * 2 * Math.PI) / n + rB.range(-0.3, 0.3);
    const d = (Rx - rc * 0.85) * rB.range(0.9, 1);
    ends.push({ th, p: [C[0] + Math.cos(th) * d, C[1] + Ry * rB.range(bl ? -0.35 : -0.25, bl ? 0.05 : 0.2), C[2] + Math.sin(th) * d] });
  }
  // fill clumps between limbs (density), and a top clump
  const nf = Math.max(0, Math.round(o.density * (bl ? 2.5 : 3.2) * (0.55 + 0.45 * o.age)));
  const fills = [];
  for (let k = 0; k < nf; k++) {
    const i = k % n, a0 = ends[i].th, a1 = ends[(i + 1) % n].th + (i + 1 === n ? 2 * Math.PI : 0);
    const th = (a0 + a1) / 2 + rC.range(-0.25, 0.25) + (k >= n ? Math.PI / n : 0);
    const d = (Rx - rc) * rC.range(0.35, 0.7);
    fills.push({ th, p: [C[0] + Math.cos(th) * d, C[1] + Ry * rC.range(0.05, 0.45), C[2] + Math.sin(th) * d], k: rC.range(0.78, 0.95) });
  }
  // limbs: fork -> ends, swept up then out (blossom: wide and low, broadleaf: up)
  const R1 = R0 * 0.62;
  for (const e of ends) {
    const dir = sub(e.p, F);
    const M1 = add(add(F, mul(dir, 0.38)), [0, (bl ? 0.05 : 0.12) * len(dir), 0]);
    limb(m, tex.trunk, [F, M1, e.p], [R1, R1 * 0.62, R1 * 0.22], { sides: Math.max(4, sides - 1), shade: (y) => trunkShade(y) - 0.04, wind });
  }
  // twigs from the limbs to the fill clumps (medium: one per fill up to the limb count; high: all)
  if (detail !== 'low') {
    const twigs = detail === 'high' ? fills : fills.slice(0, n);
    twigs.forEach((f, k) => {
      const e = ends[k % n], from = add(F, mul(sub(e.p, F), 0.45));
      limb(m, tex.trunk, [from, add(mul(add(from, f.p), 0.5), [0, Ry * 0.12, 0]), f.p], [R1 * 0.4, R1 * 0.26, R1 * 0.1], { sides: 4, shade: (y) => trunkShade(y) - 0.06, wind });
    });
  }
  // broadleaf: the leader goes on up into the top clump
  if (!bl) limb(m, tex.trunk, [F, add(F, [0, (C[1] - F[1]) * 0.7, 0]), [C[0], H - rcy * 1.6, C[2]]], [R0 * 0.7, R0 * 0.45, R0 * 0.16], { sides: Math.max(4, sides - 1), shade: trunkShade, wind });
  // clumps: one per limb end, the fills, the top; blossom canopies get a few slightly lighter clumps
  const ctex = bl ? tex.blossom : tex.leaf;
  const clumps = [...ends.map((e) => ({ p: e.p, k: rC.range(0.92, 1.08) })), ...fills, { p: [C[0] + rC.range(-0.1, 0.1) * Rx, H - rcy * 1.05, C[2] + rC.range(-0.1, 0.1) * Rx], k: 1.12 }];
  for (const cl of clumps) {
    blob(m, ctex, { c: cl.p, r: [rc * cl.k, rcy * cl.k, rc * cl.k * rC.range(0.88, 1.08)], level: lvl, rough: 0.16, rng: rC, crown, bend: 0.6, facet: o.facet, shadeOff: rC.range(-0.05, 0.06), wind, yaw: rC() * Math.PI * 2, flat: bl ? 0.55 : 0.4 });
  }
  return { c: C, r: [Rx, Ry, Rx], clumps: clumps.length };
}

/** Conifer: a straight trunk under drooping cone tiers. */
function conifer(m, tex, o) {
  const { H, W, detail } = o;
  const rT = rngOf(o.seed, 'conifer:trunk'), rC = rngOf(o.seed, 'conifer:crown');
  const R0 = (o.R0 ?? H * 0.032) * (0.55 + 0.45 * o.age);
  const lean = ((o.lean ?? rT.range(-3, 3)) * Math.PI) / 180, lyaw = rT() * Math.PI * 2, ld = [Math.cos(lyaw) * Math.tan(lean), Math.sin(lyaw) * Math.tan(lean)];
  const at = (y) => [ld[0] * y, y, ld[1] * y];
  const wind = (y) => clamp01(y / H);
  limb(m, tex.trunk, [at(0), at(H * 0.45), at(H * 0.88)], [R0 * 1.3, R0 * 0.8, 0], { sides: SIDES[detail], shade: (y) => 0.2 + 0.4 * clamp01(y / H), wind });
  const n = o.branches ?? { low: 3, medium: 5, high: 7 }[detail];
  const y0 = H * 0.15, step = (H - y0) / (n + 0.9);
  const crown = { c: at(y0 + (H - y0) / 2), r: [W / 2, (H - y0) / 2, W / 2] };
  const sides = { low: 6, medium: 8, high: 11 }[detail] + (detail === 'low' ? 0 : Math.round(rC())), full = 0.85 + 0.15 * o.age;
  for (let i = 0; i < n; i++) {
    const y = y0 + i * step, last = i === n - 1;
    const Ht = last ? H - y : step * 2.05;
    const R = (W / 2) * Math.pow(1 - i / (n + 0.35), 0.85) * rC.jit(1, 0.06) * full;
    tier(m, tex.leaf, { base: at(y), R, H: Ht, sides, droop: Ht * 0.13 * o.density, rng: rC, crown, wind, mid: 0.5, facet: o.facet + 0.08 });
  }
  return { c: crown.c, r: crown.r, tiers: n };
}

/** Cypress: a tall flame of stacked blobs on a short trunk. */
function cypress(m, tex, o) {
  const { H, W, detail } = o;
  const rT = rngOf(o.seed, 'cypress:trunk'), rC = rngOf(o.seed, 'cypress:crown');
  const R0 = (o.R0 ?? H * 0.03) * (0.55 + 0.45 * o.age);
  const lean = ((o.lean ?? rT.range(-2, 2)) * Math.PI) / 180, lyaw = rT() * Math.PI * 2, ld = [Math.cos(lyaw) * Math.tan(lean), Math.sin(lyaw) * Math.tan(lean)];
  const at = (y) => [ld[0] * y, y, ld[1] * y];
  const wind = (y) => clamp01(y / H);
  limb(m, tex.trunk, [at(0), at(H * 0.3)], [R0 * 1.2, R0 * 0.8], { sides: SIDES[detail], shade: () => 0.3, wind });
  const n = o.branches ?? { low: 3, medium: 4, high: 6 }[detail];
  const y0 = H * 0.1, span = H - y0;
  const crown = { c: at(y0 + span / 2), r: [W / 2, span / 2, W / 2] };
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const ry = (span / n) * (0.85 + 0.25 * (1 - t));
    const yc = Math.max(y0 + ry * 0.75, y0 + t * span - (i === n - 1 ? ry * 0.15 : 0));
    const rx = (W / 2) * Math.pow(Math.sin(Math.PI * (0.18 + 0.78 * t)), 0.7) * rC.jit(1, 0.12) * (0.9 + 0.1 * o.density);
    const off = i ? [rC.range(-0.14, 0.14) * W, 0, rC.range(-0.14, 0.14) * W] : [0, 0, 0];
    blob(m, tex.leaf, { c: add(at(Math.min(yc, H - ry)), off), r: [rx, ry * rC.jit(1, 0.08), rx * rC.jit(1, 0.12)], level: LVL[detail], rough: 0.12, rng: rC, crown, bend: 0.55, facet: o.facet, wind, yaw: rC() * Math.PI * 2, flat: i ? 0.2 : 0.6 });
  }
  return { c: crown.c, r: crown.r, clumps: n };
}

/** Palm: a curved ringed trunk and a crown of arched, drooping fronds. */
function palm(m, tex, o) {
  const { H, W, detail } = o;
  const rT = rngOf(o.seed, 'palm:trunk'), rF = rngOf(o.seed, 'palm:fronds');
  const R0 = (o.R0 ?? H * 0.03) * (0.6 + 0.4 * o.age);
  const lean = ((o.lean ?? rT.range(4, 12)) * Math.PI) / 180, lyaw = rT() * Math.PI * 2, ld = [Math.cos(lyaw), Math.sin(lyaw)];
  const segs = { low: 4, medium: 7, high: 10 }[detail];
  const top = H * 0.9;
  const pts = [], rad = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, off = Math.tan(lean) * top * t * t;
    pts.push([ld[0] * off, top * t, ld[1] * off]); rad.push(R0 * (1.25 - 0.45 * t));
  }
  const wind = (y) => clamp01(y / H);
  limb(m, tex.trunk, pts, rad, { sides: SIDES[detail] - 1, shade: (y) => 0.25 + 0.45 * clamp01(y / H), wind, bulge: (i) => (i % 2 ? 1.1 : 0.94) });
  const T = pts[pts.length - 1];
  const crown = { c: T, r: [W / 2, H - top + W * 0.1, W / 2] };
  blob(m, tex.leaf, { c: add(T, [0, R0 * 0.4, 0]), r: [R0 * 1.5, R0 * 1.3, R0 * 1.5], level: Math.min(1, LVL[detail]), rough: 0.1, rng: rF, crown, wind, shadeOff: -0.25 });
  const n = o.branches ?? { low: 6, medium: 8, high: 10 }[detail];
  const L = (W / 2) * 1.05, ph = rF() * Math.PI * 2;
  for (let i = 0; i < n; i++) {
    const a = ph + (i * 2 * Math.PI) / n + rF.range(-0.18, 0.18);
    const up = i % 2 ? 0.95 : 0.6;
    frond(m, tex.leaf, { start: add(T, [0, R0 * 0.6, 0]), dir: [Math.cos(a), 0, Math.sin(a)], L: L * rF.range(0.88, 1.06) * (0.75 + 0.25 * o.age), W: L * 0.16 * (0.8 + 0.2 * o.density), rise: up * rF.range(0.85, 1.1), droop: 1.05 * rF.range(0.9, 1.15), segs: { low: 3, medium: 5, high: 8 }[detail], zig: detail === 'low' ? 0 : 0.22, wind, shade: (s) => 0.25 + 0.6 * (1 - Math.abs(s - 0.35)) });
  }
  return { c: T, r: crown.r, fronds: n };
}

// ---------- shrub ----------
/** shrub {h?:0.9, w?, density?, blossom?:0..1 (flower specks), detail?, seed?, variants?, palette?, colors?, color?, shading?} */
export function shrub(a, ctx) {
  const optNotes = checkOptions(a, 'shrub');
  const H = fpos(a.h, 0.9 * U, 'h');
  const o = { kind: 'shrub', H, W: fpos(a.w, H * 1.45, 'w'), density: frange(a.density, 1, 0.2, 1.6, 'density'), detail: detailOf(a.detail), seed: Math.round(fnum(a.seed, 1, 'seed')), variants: fint(a.variants, 1, 1, 12, 'variants'), facet: shadingOf(a.shading), blossom: frange(a.blossom, 0, 0, 1, 'blossom') };
  const col = colorsOf(a, 'shrub', 'leaf');
  const leaf = rampTex(ctx, 'leaf', col.leaf), bt = rampTex(ctx, 'blossom', col.blossom);
  const m = new Mesh();
  const blobs = shrubBlobs(m, leaf, o, [0, 0, 0], (y) => clamp01(y / H) * 0.6);
  if (o.blossom > 0) specks(m, bt, blobs, o, (y) => clamp01(y / H) * 0.6);
  if (optNotes.length) m.notes = optNotes;
  return finish(m, 'shrub', o, { kind: 'shrub', colors: col });
}
/** A mound of 3-7 blobs; -> their {c, r} (for specks). */
function shrubBlobs(m, tex, o, base, wind) {
  const { H, W, detail } = o;
  const r = rngOf(o.seed, 'shrub');
  const n = Math.max(2, Math.round({ low: 3, medium: 5, high: 7 }[detail] * (0.6 + 0.4 * o.density)));
  const crown = { c: add(base, [0, H * 0.45, 0]), r: [W / 2, H / 2, W / 2] };
  const out = [];
  const rc = W * 0.3;
  // a narrow, tall shrub (in a pot): the side blobs grow taller and the top blob reaches down into them,
  // so it reads as one bush and never floats (a default shrub, wider than tall, is unchanged)
  const sy = Math.max(1, H / (W * 0.87));
  const ry = Math.max(rc * 0.75 * 1.05, (H - rc * sy) / 2);
  out.push(blob(m, tex, { c: add(base, [0, H - ry, 0]), r: [rc * 1.05, ry, rc * 1.05], level: LVL[detail], rough: 0.16, rng: r, crown, wind, facet: o.facet, yaw: r() * 6.28 }));
  const ph = r() * Math.PI * 2;
  for (let i = 1; i < n; i++) {
    const a = ph + (i * 2 * Math.PI) / (n - 1) + r.range(-0.3, 0.3), k = r.range(0.72, 0.92), rr = rc * k;
    const d = W / 2 - rr;
    out.push(blob(m, tex, { c: add(base, [Math.cos(a) * d, rr * 0.75 * 0.9 * sy, Math.sin(a) * d]), r: [rr, rr * 0.75 * sy, rr], level: LVL[detail], rough: 0.16, rng: r, crown, wind, facet: o.facet, yaw: r() * 6.28, shadeOff: r.range(-0.06, 0.04) }));
  }
  return out;
}
/** Flower specks on the upper side of blobs (flowering shrubs and hedges). */
function specks(m, tex, blobs, o, wind) {
  const r = rngOf(o.seed, 'specks');
  const n = Math.round(o.blossom * blobs.length * { low: 2, medium: 4, high: 8 }[o.detail]);
  for (let k = 0; k < n; k++) {
    const b = blobs[k % blobs.length];
    const th = r() * Math.PI * 2, el = r.range(0.15, 1.1);
    const d = [Math.cos(th) * Math.cos(el), Math.sin(el), Math.sin(th) * Math.cos(el)];
    const p = add(b.c, [d[0] * b.r[0] * 0.93, d[1] * b.r[1] * 0.93, d[2] * b.r[2] * 0.93]);
    head(m, tex, p, Math.min(b.r[0], b.r[1]) * r.range(0.2, 0.27), r, wind, 0.7);
  }
}

// ---------- hedge ----------
/** hedge {path?:[[x,z],..], h?:1.1, w?:0.7, style?:clipped|rounded, smooth?, blossom?, density?, detail?, seed?, palette?, colors?, color?, shading?} */
export function hedge(a, ctx) {
  const optNotes = checkOptions(a, 'hedge');
  const H = fpos(a.h, 1.1 * U, 'h'), Wd = fpos(a.w, Math.min(0.7 * U, H * 0.7), 'w');
  const style = a.style ?? 'clipped';
  if (!['clipped', 'rounded'].includes(style)) throw new Error(`hedge style must be "clipped" (a trimmed box with a rounded top) or "rounded" (a row of soft blobs) (got ${JSON.stringify(a.style)})`);
  const raw = a.path ?? [[-1.5 * U, 0], [1.5 * U, 0]];
  if (!Array.isArray(raw) || raw.length < 2 || raw.some((p) => !Array.isArray(p) || p.length < 2 || p.some((x) => !Number.isFinite(Number(x))))) throw new Error('hedge path must be [[x,z],[x,z],..] (2 or more points along the ground; [x,y,z] also works)');
  const path = raw.map((p) => (p.length >= 3 ? [Number(p[0]), Number(p[1]), Number(p[2])] : [Number(p[0]), 0, Number(p[1])]));
  let L = 0;
  for (let i = 1; i < path.length; i++) L += len(sub(path[i], path[i - 1]));
  if (L < 1e-6) throw new Error('hedge path has no length (its points coincide)');
  const o = { kind: `hedge_${style}`, H, W: Wd, L, style, density: frange(a.density, 1, 0.2, 1.6, 'density'), detail: detailOf(a.detail), seed: Math.round(fnum(a.seed, 1, 'seed')), variants: fint(a.variants, 1, 1, 12, 'variants'), facet: shadingOf(a.shading), blossom: frange(a.blossom, 0, 0, 1, 'blossom') };
  const col = colorsOf(a, 'hedge', 'leaf');
  const leaf = rampTex(ctx, 'leaf', col.leaf), bt = rampTex(ctx, 'blossom', col.blossom);
  const wind = (y) => clamp01(y / H) * 0.25;
  let m, blobs = [];
  if (style === 'clipped') {
    const rr = Math.min(Wd * 0.32, H * 0.3);
    const smooth = a.smooth === true;
    m = loft2({ spine: { points: path, curve: smooth ? 'catmull' : 'linear' }, sections: [{ points: [[-Wd / 2, 0], [Wd / 2, 0], [Wd * 0.47, H, { r: rr, n: { low: 1, medium: 2, high: 4 }[o.detail] }], [-Wd * 0.47, H, { r: rr, n: { low: 1, medium: 2, high: 4 }[o.detail] }]] }], caps: 'flat', up: 'world', around: { low: 8, medium: 10, high: 16 }[o.detail], rings: Math.max(smooth ? (path.length - 1) * 4 : 1, Math.round(L / ({ low: 1.2, medium: 0.5, high: 0.3 }[o.detail] * U))), texture: leaf }, ctx);
    // a living clipped surface: every vertex nudged by a hash of its position (shared corners move alike,
    // so the shell stays closed); then ramp shading by height and the wind weight in v
    const amp = { low: 0, medium: 0.035, high: 0.03 }[o.detail] * U * o.density;
    const hq = (x) => Math.round(x * 64);
    const hs = (p, k) => { let h = (o.seed * 374761393 + k * 668265263) >>> 0; for (const v of [hq(p[0]), hq(p[1]), hq(p[2])]) h = Math.imul(h ^ v, 2246822519) >>> 0; h ^= h >>> 13; h = Math.imul(h, 3266489917) >>> 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296 - 0.5; };
    for (const g of m.groups.values()) for (let i = 0; i < g.pos.length / 3; i++) {
      const p = [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]];
      if (amp > 0 && p[1] > H * 0.04) { g.pos[i * 3] += 2 * amp * hs(p, 1); g.pos[i * 3 + 1] += (p[1] > H * 0.8 ? 2 : 0.6) * amp * hs(p, 2); g.pos[i * 3 + 2] += 2 * amp * hs(p, 3); }
      const y = g.pos[i * 3 + 1], ny = g.nrm[i * 3 + 1];
      const [u, v] = uvOf(0.12 + 0.55 * clamp01(y / H) + 0.25 * Math.max(0, ny), wind(y));
      g.uv[i * 2] = u; g.uv[i * 2 + 1] = v;
    }
    delete m.bodyStats; delete m.notes;
    if (o.blossom > 0) {
      const r = rngOf(o.seed, 'hedge:specks');
      const n = Math.round(o.blossom * (L / U) * { low: 4, medium: 10, high: 20 }[o.detail]);
      for (let k = 0; k < n; k++) {
        const s = r() * L, p = along(path, s), sd = r() < 0.5 ? -1 : 1, top = r() < 0.4;
        const q = top ? add(p.p, [p.n[0] * r.range(-0.4, 0.4) * Wd, H * 1.0, p.n[2] * r.range(-0.4, 0.4) * Wd]) : add(p.p, [p.n[0] * sd * Wd * 0.5, H * r.range(0.35, 0.9), p.n[2] * sd * Wd * 0.5]);
        head(m, bt, q, Math.min(Wd, H) * r.range(0.07, 0.1), r, wind, 0.7);
      }
    }
  } else {
    m = new Mesh();
    const r = rngOf(o.seed, 'hedge');
    const step = H * 0.62 / (0.7 + 0.3 * o.density), n = Math.max(2, Math.round(L / step) + 1);
    const crown = { c: [0, H / 2, 0], r: [Wd / 2, H / 2, Wd / 2] };
    for (let k = 0; k < n; k++) {
      const p = along(path, (k / (n - 1)) * L);
      const rr = Wd * 0.55 * r.range(0.92, 1.08), ry = H * 0.5 * r.range(0.92, 1.04);
      const c = add(p.p, [0, ry, 0]);
      blobs.push(blob(m, leaf, { c, r: [rr, ry, rr], level: LVL[o.detail], rough: 0.14, rng: r, crown: { c, r: crown.r }, wind, facet: o.facet, yaw: r() * 6.28, shadeOff: r.range(-0.05, 0.04), flat: 0.6 }));
    }
    if (o.blossom > 0) specks(m, bt, blobs, o, wind);
  }
  if (optNotes.length) m.notes = optNotes;
  return finish(m, 'hedge', o, { kind: o.kind, colors: col, length_m: r4(L / U) });
}
/** Point and side normal at arc length s along a polyline. */
function along(path, s) {
  let acc = 0;
  for (let i = 1; i < path.length; i++) {
    const d = sub(path[i], path[i - 1]), l = len(d);
    if (acc + l >= s || i === path.length - 1) { const t = l > 0 ? Math.min(1, Math.max(0, (s - acc) / l)) : 0, dir = norm(d, [1, 0, 0]); return { p: add(path[i - 1], mul(d, t)), n: [-dir[2], 0, dir[0]] }; }
    acc += l;
  }
  return { p: path[0], n: [0, 0, 1] };
}

// ---------- flower bed ----------
/** flower_bed {outline?:[[x,z],..] | w?+d? | r?, h?:0.3 (flowers), density?:1, kerb?:true|{h,w,color}, detail?, seed?, palette?, colors?} */
export function flower_bed(a, ctx) { // eslint-disable-line camelcase
  const optNotes = checkOptions(a, 'flower_bed');
  let P;
  if (a.outline !== undefined) {
    if (!Array.isArray(a.outline) || a.outline.length < 3 || a.outline.some((p) => !Array.isArray(p) || p.length < 2 || p.some((x) => !Number.isFinite(Number(x))))) throw new Error('flower_bed outline must be [[x,z],[x,z],[x,z],..] (3 or more points; [x,y,z] also works)');
    P = a.outline.map((p) => (p.length >= 3 ? [Number(p[0]), Number(p[2])] : [Number(p[0]), Number(p[1])]));
  } else if (a.r !== undefined) {
    const R = fpos(a.r, 0, 'r');
    P = Array.from({ length: 16 }, (_, i) => [Math.cos((i * Math.PI) / 8) * R, Math.sin((i * Math.PI) / 8) * R]);
  } else {
    const w = fpos(a.w, 2 * U, 'w'), d = fpos(a.d, 1 * U, 'd');
    P = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
  }
  if (Math.abs(area2(P)) < 1e-6) throw new Error('flower_bed outline has no area');
  if (area2(P) < 0) P = P.slice().reverse();
  const Hf = fpos(a.h, 0.3 * U, 'h');
  const o = { kind: 'flower_bed', H: Hf, density: frange(a.density, 1, 0.2, 2, 'density'), detail: detailOf(a.detail), seed: Math.round(fnum(a.seed, 1, 'seed')), variants: fint(a.variants, 1, 1, 12, 'variants'), facet: shadingOf(a.shading) };
  const col = colorsOf(a, 'flower_bed', 'blossom');
  const tex = { leaf: rampTex(ctx, 'leaf', col.leaf), blossom: rampTex(ctx, 'blossom', col.blossom), accent: rampTex(ctx, 'accent', col.accent) };
  const m = new Mesh();
  let kerb = null;
  if (a.kerb !== undefined && a.kerb !== null && a.kerb !== false) {
    const k = a.kerb === true ? {} : a.kerb;
    if (typeof k !== 'object' || Array.isArray(k)) throw new Error('kerb must be true or {h?:0.45, w?:0.18, color?:"#eceae4"} (a planter rim around the bed)');
    for (const key of Object.keys(k)) if (!['h', 'w', 'color'].includes(key)) throw new Error(`kerb.${key} is not a kerb option (h, w, color)`);
    kerb = { h: fpos(k.h, 0.45 * U, 'kerb.h'), w: fpos(k.w, 0.18 * U, 'kerb.w'), color: k.color ?? '#eceae4' };
  }
  const inner = kerb ? insetPoly(P, kerb.w) : P;
  if (kerb && (area2(inner) <= 0 || Math.abs(area2(inner)) < 0.05 * Math.abs(area2(P)) || Math.abs(area2(inner)) >= Math.abs(area2(P)) || inner.some((q) => !inside2(P, q[0], q[1])) || inner.some((q, i) => { const j = (i + 1) % P.length; return (inner[j][0] - q[0]) * (P[j][0] - P[i][0]) + (inner[j][1] - q[1]) * (P[j][1] - P[i][1]) <= 0; }))) throw new Error(`kerb.w ${r4(kerb.w / U)} m is too wide for this outline (nothing is left inside it): make it thinner or the outline larger`);
  const soilY = kerb ? kerb.h - 0.07 * U : 0;
  const moundH = Math.min(0.12 * U, Hf * 0.4);
  if (kerb) {
    ring(m, ctx.tex(kerb.color), P, inner, 0, kerb.h);
    const soil = ctx.tex('#4a3a30');
    prism(m, soil, inner, 0, soilY);
  }
  // leafy mound, then leaf tufts with flower heads just above them
  prism(m, tex.leaf, inner, soilY, soilY + moundH, (y) => uvOf(0.25, 0), (y) => uvOf(0.35, 0));
  const r = rngOf(o.seed, 'flowers');
  const A = Math.abs(area2(inner)) / (U * U);
  const nT = Math.max(1, Math.round(A * 18 * o.density * { low: 0.3, medium: 1, high: 1 }[o.detail]));
  const nF = Math.max(1, Math.round(A * 26 * o.density * { low: 0.25, medium: 1, high: 1.8 }[o.detail]));
  const box = inner.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
  const pick = (margin) => { for (let t = 0; t < 60; t++) { const x = box[0] + r() * (box[2] - box[0]), z = box[1] + r() * (box[3] - box[1]); if (inside2(inner, x, z) && inside2(inner, x + margin, z) && inside2(inner, x - margin, z) && inside2(inner, x, z + margin) && inside2(inner, x, z - margin)) return [x, z]; } return null; };
  const top = soilY + moundH;
  const wind = (y) => clamp01((y - soilY) / Math.max(1e-9, Hf)) * 0.5;
  const tr = Hf * 0.42;
  for (let k = 0; k < nT; k++) {
    const q = pick(tr * 0.45);
    if (!q) continue;
    const s = r.range(0.8, 1.15);
    blob(m, tex.leaf, { c: [q[0], top + tr * 0.35 * s, q[1]], r: [tr * s, tr * 0.8 * s, tr * s], level: o.detail === 'high' ? 1 : 0, rough: 0.15, rng: r, crown: { c: [q[0], top, q[1]], r: [tr * 2, tr, tr * 2] }, wind, facet: o.facet, yaw: r() * 6.28 });
  }
  for (let k = 0; k < nF; k++) {
    const q = pick(Hf * 0.12);
    if (!q) continue;
    const t = r() < 0.58 ? tex.blossom : tex.accent;
    head(m, t, [q[0], top + Hf * r.range(0.5, 0.85), q[1]], Hf * r.range(0.24, 0.32), r, wind, 0.72);
  }
  if (optNotes.length) m.notes = optNotes;
  return finish(m, 'flower_bed', o, { kind: 'flower_bed', colors: col, area_m2: r4(A), flowers: nF, ...(kerb ? { kerb_m: { h: r4(kerb.h / U), w: r4(kerb.w / U) } } : {}) });
}
/** Closed prism over an outline from y0 to y1 (top, bottom, sides). */
function prism(m, tex, P, y0, y1, uvTop = () => [0.5, 0], uvSide = () => [0.5, 0]) {
  if (y1 - y0 < 1e-6) return;
  const tris = triangulate(P);
  const top = P.map((p) => [p[0], y1, p[1]]), bot = P.map((p) => [p[0], y0, p[1]]);
  m.polygon(tex, top, [0, 1, 0], top.map((p) => uvTop(p[1])), tris).nm = 'source';
  m.polygon(tex, bot, [0, -1, 0], bot.map(() => uvSide(y0)), tris).nm = 'source';
  for (let i = 0; i < P.length; i++) {
    const j = (i + 1) % P.length, Q = [bot[i], bot[j], top[j], top[i]];
    const e = sub(Q[1], Q[0]), n = norm([e[2], 0, -e[0]]); // outward for a counter-clockwise (x, z) outline
    m.face(tex, Q, n, Q.map((p) => uvSide(p[1])), n, 0).nm = 'source';
  }
}
/** Closed ring wall between an outline and its inset (a planter kerb). */
function ring(m, tex, P, I, y0, y1) {
  const n = P.length, uv = [0.5, 0.5];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const o0 = [P[i][0], y0, P[i][1]], o1 = [P[j][0], y0, P[j][1]], O0 = [P[i][0], y1, P[i][1]], O1 = [P[j][0], y1, P[j][1]];
    const i0 = [I[i][0], y0, I[i][1]], i1 = [I[j][0], y0, I[j][1]], I0 = [I[i][0], y1, I[i][1]], I1 = [I[j][0], y1, I[j][1]];
    const e = sub(o1, o0), out = norm([e[2], 0, -e[0]]);
    m.face(tex, [o0, o1, O1, O0], out, [uv, uv, uv, uv], out, 0);
    m.face(tex, [i1, i0, I0, I1], mul(out, -1), [uv, uv, uv, uv], mul(out, -1), 0);
    m.face(tex, [O0, O1, I1, I0], [0, 1, 0], [uv, uv, uv, uv], [0, 1, 0], 0);
    m.face(tex, [o0, i0, i1, o1], [0, -1, 0], [uv, uv, uv, uv], [0, -1, 0], 0);
  }
}

// ---------- grass ----------
/** grass {h?:0.35, w?:0.25, blades?:7, detail?, seed?, palette?, colors?, color?}: one tuft (scatter it in a scene). */
export function grass(a, ctx) {
  const optNotes = checkOptions(a, 'grass');
  const H = fpos(a.h, 0.35 * U, 'h'), W = fpos(a.w, 0.25 * U, 'w');
  const o = { kind: 'grass', H, W, detail: detailOf(a.detail), seed: Math.round(fnum(a.seed, 1, 'seed')), variants: fint(a.variants, 1, 1, 12, 'variants') };
  const n = fint(a.blades, { low: 4, medium: 8, high: 16 }[o.detail], 1, 40, 'blades');
  const col = colorsOf(a, 'grass', 'leaf');
  const tex = rampTex(ctx, 'leaf', col.leaf);
  const m = new Mesh();
  const r = rngOf(o.seed, 'grass');
  const wind = (y) => clamp01(y / H);
  for (let k = 0; k < n; k++) {
    const a0 = r() * Math.PI * 2, d = Math.sqrt(r()) * W * 0.22;
    const b = [Math.cos(a0) * d, 0, Math.sin(a0) * d];
    const lean = r.range(0.15, 0.55) * W, h = H * r.range(0.62, 1);
    const tip = [b[0] + Math.cos(a0) * lean * 0.9 + r.range(-0.1, 0.1) * W, h, b[2] + Math.sin(a0) * lean * 0.9 + r.range(-0.1, 0.1) * W];
    blade(m, tex, b, tip, W * 0.06, r() * 6.28, wind, H);
  }
  if (optNotes.length) m.notes = optNotes;
  return finish(m, 'grass', o, { kind: 'grass', colors: col, blades: n });
}

// ---------- potted plant ----------
/** potted_plant {plant?:shrub|grass|flowers|<tree kind>, h?, pot?:{h, r, color, shape:round|square}, detail?, seed?, palette?, colors?, color?} */
export function potted_plant(a, ctx) { // eslint-disable-line camelcase
  const optNotes = checkOptions(a, 'potted_plant');
  const plant = a.plant ?? 'shrub';
  if (!POT_PLANTS.includes(plant)) throw new Error(`plant must be ${POT_PLANTS.join(' | ')} (got ${JSON.stringify(a.plant)})`);
  const isTree = TREE_KINDS.includes(plant);
  const H = fpos(a.h, (isTree ? 2.6 : 1.1) * U, 'h');
  const pt = a.pot ?? {};
  if (typeof pt !== 'object' || Array.isArray(pt)) throw new Error('pot must be {h?, r?, color?, shape?:"round"|"square"}');
  for (const key of Object.keys(pt)) if (!['h', 'r', 'color', 'shape'].includes(key)) throw new Error(`pot.${key} is not a pot option (h, r, color, shape)`);
  const ph = fpos(pt.h, H * (isTree ? 0.22 : 0.38), 'pot.h'), pr = fpos(pt.r, Math.max(ph * 0.62, isTree ? H * 0.13 : 0), 'pot.r');
  const shape = pt.shape ?? 'round';
  if (!['round', 'square'].includes(shape)) throw new Error(`pot.shape must be "round" or "square" (got ${JSON.stringify(pt.shape)})`);
  const detail = detailOf(a.detail), seed = Math.round(fnum(a.seed, 1, 'seed'));
  const o = { kind: `potted_${plant}`, H, detail, seed, variants: fint(a.variants, 1, 1, 12, 'variants') };
  const m = new Mesh();
  const sides = shape === 'square' ? 4 : { low: 8, medium: 12, high: 18 }[detail];
  const potTex = ctx.tex(pt.color ?? '#eceae4'), soil = ctx.tex('#4a3a30');
  const off = shape === 'square' ? Math.PI / 4 : 0;
  const circ = (r) => Array.from({ length: sides }, (_, i) => { const t = off + (i * 2 * Math.PI) / sides; return [Math.cos(t) * r * (shape === 'square' ? Math.SQRT2 : 1), Math.sin(t) * r * (shape === 'square' ? Math.SQRT2 : 1)]; });
  // pot: tapered body, a rim band, soil just under the rim
  frustum(m, potTex, circ(pr * 0.78), circ(pr), 0, ph * 0.86, shape !== 'square');
  const rimO = circ(pr * 1.08), rimI = circ(pr * 0.9);
  ring(m, potTex, rimO.slice(), rimI.slice(), ph * 0.86, ph);
  prism(m, soil, circ(pr * 0.92), ph * 0.86, ph * 0.94);
  const sub0 = { ...(a.palette !== undefined ? { palette: a.palette } : {}), ...(a.colors !== undefined ? { colors: a.colors } : {}), ...(a.color !== undefined ? { color: a.color } : {}), detail, seed };
  const ph2 = H - ph * 0.94;
  let inner;
  if (isTree) inner = tree({ kind: plant, h: ph2, ...sub0 }, ctx);
  else if (plant === 'grass') inner = grass({ h: ph2, w: pr * 1.6, blades: { low: 6, medium: 12, high: 20 }[detail], ...sub0 }, ctx);
  else if (plant === 'flowers') inner = flower_bed({ r: pr * 0.86, h: ph2, density: 1.6, ...sub0 }, ctx);
  else inner = shrub({ h: ph2, w: Math.max(pr * 2, ph2 * 1.15), ...sub0 }, ctx); // a bushy pot plant spills a little over the rim
  m.add(inner.transform(mT(0, ph * 0.94, 0)));
  const st = inner.plantStats;
  if (optNotes.length) m.notes = optNotes;
  return finish(m, 'potted_plant', o, { kind: o.kind, plant: st.kind, colors: st.colors, pot_m: { h: r4(ph / U), r: r4(pr / U), shape } });
}
/** Closed frustum between two outlines (bottom at y0, top at y1); smooth = radial normals. */
function frustum(m, tex, B, T, y0, y1, smooth) {
  const n = B.length, uv = [0.5, 0.5];
  const P = (q, y) => [q[0], y, q[1]];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, Q = [P(B[i], y0), P(B[j], y0), P(T[j], y1), P(T[i], y1)];
    const e = sub(Q[1], Q[0]), fnrm = norm([e[2], 0, -e[0]]);
    const N = smooth ? [norm([B[i][0], 0, B[i][1]]), norm([B[j][0], 0, B[j][1]]), norm([T[j][0], 0, T[j][1]]), norm([T[i][0], 0, T[i][1]])] : fnrm;
    m.face(tex, Q, N, [uv, uv, uv, uv], fnrm, 0);
  }
  const bot = B.map((q) => P(q, y0)), top = T.map((q) => P(q, y1));
  m.face(tex, bot.slice().reverse(), [0, -1, 0], bot.map(() => uv), [0, -1, 0], 0);
  m.face(tex, top, [0, 1, 0], top.map(() => uv), [0, 1, 0], 0);
}

// ---------- reply, budgets ----------
const BUDGET_KEY = { tree: 'tree', shrub: 'shrub', hedge: 'hedge', flower_bed: 'flower_bed', grass: 'grass', potted_plant: 'potted_plant' };
/** Plant record on the mesh (build.js puts it in the part reply as `plant`). */
function finish(m, type, o, extra) {
  const tris = m.triangles;
  const per = PLANT_BUDGETS[BUDGET_KEY[type]][o.detail];
  const scale = type === 'hedge' ? Math.max(1, o.L / U) : type === 'flower_bed' ? Math.max(1, extra.area_m2) : 1;
  const target = Math.round(per * scale);
  const crown = extra.crown ? { center: extra.crown.c.map((v) => r4(v / U)), radius: extra.crown.r.map((v) => r4(v / U)) } : undefined;
  const { crown: _c, colors, ...rest } = extra;
  m.plantStats = {
    ...rest, detail: o.detail, seed: o.seed, triangles: tris, budget: target, within_budget: tris <= target,
    ...(o.H ? { h_m: r4(o.H / U) } : {}), ...(o.W && type !== 'hedge' ? { w_m: r4(o.W / U) } : {}),
    ...(crown ? { crown_m: crown } : {}), colors, ...(o.variants > 1 ? { variants: o.variants } : {}),
  };
  m.plantStats.colors = colors;
  return m;
}

// ---------- variants (scene scatter sets) ----------
/** Does a model definition contain plant parts (top level)? */
export const hasPlants = (def) => !!(def && Array.isArray(def.parts) && def.parts.some((p) => p && PLANT_TYPES.includes(p.type)));
/** Are all parts of a definition plants (create defaults: no one-atlas unwrap, keeps the ramp UVs and instancing)? */
export const allPlants = (def) => !!(def && Array.isArray(def.parts) && def.parts.length && def.parts.every((p) => p && PLANT_TYPES.includes(p.type)));
/** A smooth plant part taller than a prop (8 m): its model is created as class structure. h in metres. */
export const tallPlant = (p) => !!p && (Number(p.h ?? (p.type === 'tree' ? TREE_H[p.kind ?? 'blossom'] : 0)) > 7.5);
/** Variant name pattern: <model>.v<k> (k 2..99). */
export const VARIANT_RE = /^(.+)\.v(\d{1,2})$/;
/** Variant k of a plant model: every plant part reseeded (k = 1 is the model itself). null when name is not a variant name of a plant model. */
export function plantVariant(name, getBase) {
  const mm = VARIANT_RE.exec(String(name));
  if (!mm) return null;
  const base = getBase(mm[1]), k = Number(mm[2]);
  if (!base || !hasPlants(base) || k < 1) return null;
  if (k === 1) return { ...base, name };
  return { ...base, name, variant_of: base.name, parts: base.parts.map((p) => (p && PLANT_TYPES.includes(p.type) ? { ...p, seed: variantSeed(p.seed, k) } : p)) };
}
/** The seed of variant k (k = 1: the seed itself). */
export const variantSeed = (seed, k) => Math.round(Number(seed ?? 1)) + (k - 1) * 101;
/** Create / update reply: the variant set of a plant model with variants:n (names to scatter by weight). */
export function variantsReply(def, built) {
  const n = Math.max(0, ...(built.parts || []).map((p) => (p.plant && p.plant.variants) || 0));
  if (n < 2) return null;
  const names = [def.name, ...Array.from({ length: n - 1 }, (_, i) => `${def.name}.v${i + 2}`)];
  return { names, scatter: { models: Object.fromEntries(names.map((x) => [x, 1])) }, note: `each name is the same species reseeded (one instanced batch per name in a scene): paste scatter into a scene part {type:"scatter", models:{..}, ..}` };
}

// ---------- wind data for the exporter ----------
/**
 * Export {wind:true}: every primitive of a plant material gets _WIND = [sway weight (the UV v), flutter
 * (0 trunk, 1 foliage)] as a vertex attribute (glTF custom attribute; three.js loads it as "_wind").
 * meshes: [{name, groups:[group]}] (before writeGLB). Returns the number of primitives that got it.
 */
export function windAttributes(meshes) {
  let n = 0;
  for (const mesh of meshes) {
    mesh.groups = [...mesh.groups].map((g) => {
      if (!g.tex || g.tex.wind === undefined || g.overlay || !g.idx || !g.idx.length) return g;
      const vc = g.pos.length / 3, d = new Float32Array(vc * 2);
      for (let i = 0; i < vc; i++) { d[i * 2] = g.uv[i * 2 + 1]; d[i * 2 + 1] = g.tex.wind; }
      n++;
      return { ...g, vattr: { ...(g.vattr || {}), _WIND: { size: 2, data: d } } };
    });
  }
  return n;
}
