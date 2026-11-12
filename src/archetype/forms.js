// The form kit (A1): what an archetype calls to turn its layout into ordinary art_model parts in the
// style language. An archetype says WHAT a form is (a lofted shell through these stations, an oval
// grip, a round emitter on this axis, a screen pod on this face, a band at this joint) and its kind
// (shell, grip, control, trim ...); the language says HOW: section corners, plan taper, bevel family,
// facet count, panel breaks and reveals, joins, detail per size tier and the surface role of each kind.
//
// Frame: metres, y up, +z front, x right; parts are smooth-style art_model parts (bottom-centre origins
// as in art_model). Every number is rounded to 0.01 mm so a recipe gives the same bytes on every machine.
//
// Geometry rules (so the critique passes by construction, in every class the archetype is used as):
//   - forms touch (back-to-back faces) or seat into each other by at most SINK, never pass through;
//   - a surface detail (plate, rib, bolt, stripe, grille) stands proud by at least `proud` (from the
//     z-fight tolerance of the strictest class) and claims its footprint on the face it sits on: a
//     later detail that would overlap a claim is moved off it, trimmed around it or left out (so two
//     details never share a plane: no flicker), unless it stacks fully on top of the claim;
//   - parts that meet leave no gap: a designed gap is 0 (touching) or at least `gap` (clearly apart).
// Colours: a form's colour is its role as "@role" (the ship kit roles, resolved by the model's livery or,
// in a styled project, by the project style), or a colour for the two project roles the ship kit lacks
// (dark, warning) outside a styled project.
//
// One physical form is ONE part (an agent recolours it with one name in art_model update {set}, vary
// carries it whole): a housing is one loft (its panel breaks and clamshell seam are grooves in it, not
// slices), a grip with its pommel and its join is one column(), a handle with its posts one sweep(), a
// turned emitter one head(). Only things a user would paint apart (a lens, a screen in its bezel, a
// trigger) are parts of their own.
//
// Where `at` sits (metres):
//   block      bottom centre of the box (x, z centred; y = its bottom face)
//   oval       bottom centre of the section (it rises h along +y)
//   round      the centre of its base disc; the form runs len along `axis` from there
//   plate      c = the point ON the face where the plate's centre sits (it stands out t from the face)
//   head       the centre of its base on the axis (z: runs along +z; y: rises along +y)
//   dome       the centre of its base disc (it rises h along +y)
//   column     base = the centre of the bottom section (it rises h along +y, leaning by lean)
//   shell / housing   stations / the side profile give the z and y; x = the centre line
//   sweep      the path itself (the bar's centre line)
// Which forms carry the language: housing() / shell() (section corners, crown, rake, plan taper, panel
// breaks and seams), column() and sweep() (section corners), round() (facets), block() / plate() /
// oval() / pod() (bevel width and segments, the corner share of an oval), join() (blended, stepped,
// clamped). A part passed through F.part keeps only the bevel.
// Sub-assemblies (subs.js): a slot option {sub} is built in its own kit BEFORE the host, its footprint on
// the face it mates with is claimed in the host kit (host details keep off it), and its parts are added
// after the host's (adopt), named <slot>_<part>.
import { LANGUAGES, rolePalette, ROLES, ALL_ROLES } from './languages.js';
import { CLASSES } from '../model/style.js';
import { critiqueSpec } from '../asset/critique/spec.js';
import { projectMaterial } from './style.js';
import { WEAPON_FORMS } from './formsweapon.js';

/** A blended join sinks one form into the other by this much (m): seated, under every class tolerance. */
export const SINK = 0.0012;
/** Points per corner of a ring() outline (a ring has 4 corners, the top centre and 4 crown points). */
const RING_CORNER = 6;
const R5 = (v) => Math.round(v * 1e5) / 1e5;
const rnd = (x) => (typeof x === 'number' ? R5(x) : Array.isArray(x) ? x.map(rnd) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, rnd(v)])) : x);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

/** Clip a polygon [{p:[a,b], k}] to the side of the line a(axis) = v where sign*(coord - v) >= 0. New vertices get kind "soft". */
export function clipPoly(poly, axis, v, sign) {
  const out = [], inside = (q) => sign * (q.p[axis] - v) >= -1e-12;
  for (let i = 0; i < poly.length; i++) {
    const A = poly[i], B = poly[(i + 1) % poly.length];
    const ia = inside(A), ib = inside(B);
    if (ia) out.push(A);
    if (ia !== ib) {
      const t = (v - A.p[axis]) / (B.p[axis] - A.p[axis]);
      out.push({ p: [A.p[0] + (B.p[0] - A.p[0]) * t, A.p[1] + (B.p[1] - A.p[1]) * t], k: 'soft' });
    }
  }
  return out.filter((q, i) => { const n = out[(i + 1) % out.length]; return out.length < 2 || Math.hypot(q.p[0] - n.p[0], q.p[1] - n.p[1]) > 1e-6; });
}
/** Remove vertices on a straight line between their neighbours (no corner to round there). */
export function dropCollinear(poly) {
  let P = poly;
  for (let pass = 0; pass < 3 && P.length > 3; pass++) {
    const keep = P.filter((q, i) => {
      const A = P[(i + P.length - 1) % P.length].p, B = P[(i + 1) % P.length].p, C = q.p;
      const cr = (C[0] - A[0]) * (B[1] - A[1]) - (C[1] - A[1]) * (B[0] - A[0]);
      return Math.abs(cr) > 1e-3 * Math.max(1e-9, Math.hypot(B[0] - A[0], B[1] - A[1]) * Math.hypot(C[0] - A[0], C[1] - A[1]));
    });
    if (keep.length === P.length || keep.length < 3) break;
    P = keep;
  }
  return P;
}
/** Bounds of a polygon: {min:[a,b], max:[a,b]}. */
export function polyBounds(poly) {
  const min = [Infinity, Infinity], max = [-Infinity, -Infinity];
  for (const { p } of poly) for (let k = 0; k < 2; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
  return { min, max };
}
/** Lowest and highest y of a [z, y] polygon at z (vertical slice), or null outside it. */
export function sliceY(poly, z) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const A = poly[i].p, B = poly[(i + 1) % poly.length].p;
    if ((A[0] - z) * (B[0] - z) > 0 || A[0] === B[0]) { if (A[0] === z) { lo = Math.min(lo, A[1]); hi = Math.max(hi, A[1]); } continue; }
    const y = A[1] + (B[1] - A[1]) * (z - A[0]) / (B[0] - A[0]);
    lo = Math.min(lo, y); hi = Math.max(hi, y);
  }
  return lo === Infinity ? null : [lo, hi];
}

/**
 * Loft stations of a housing: [{z, lo, hi, w}] from a side profile poly ([{p:[z,y], k, size}]) and a plan
 * width w tapering to plan x w over the last `nose` metres. A station where the profile closes to a point
 * keeps 30 % of the height (a loft needs a face there). The tail and nose ends get the language's corner
 * (a chamfer: one station; a radius: three) shrinking top, bottom and sides by size x corner.size x the
 * shorter side of the profile (size from the end vertices: 0.3 keeps a face big enough for a mount).
 * The archetype's layout uses the same stations (top(z), the nose face), so mounts sit on the real shell.
 * -> {stations, width(z), top(z), bottom(z), ends:{tail:{lo,hi,w}, nose:{lo,hi,w}}, corners (ends that got one)}
 */
export function stationsOf(poly, { w, plan = 1, nose = 0, lang, hold = [] }) {
  const P = poly.map((q) => (Array.isArray(q) ? { p: [q[0], q[1]], k: 'lang' } : { k: 'lang', ...q }));
  const b = polyBounds(P), len = b.max[0] - b.min[0], hgt = b.max[1] - b.min[1], short = Math.min(len, hgt);
  const z0 = b.min[0], z1 = b.max[0], zt = z1 - nose;
  const width = (z) => (plan >= 0.999 || nose <= 0 || z <= zt ? w : w * lerp(1, plan, (z - zt) / nose));
  const zset = new Set(P.map((q) => R5(q.p[0])));
  if (nose > 0 && plan < 0.999) zset.add(R5(zt));
  const raw = (z) => { const s = sliceY(P, clamp(z, z0 + 1e-7, z1 - 1e-7)); let [lo, hi] = s; if (hi - lo < 0.3 * hgt) hi = lo + 0.3 * hgt; return { z, lo, hi, w: width(z) }; };
  let st = [...zset].sort((a, c) => a - c).map(raw);
  // end corners
  const sizeAt = (zEnd, top) => {
    const vs = P.filter((q) => Math.abs(q.p[0] - zEnd) < 1e-6);
    if (!vs.length) return 0;
    const v = vs.reduce((m, q) => ((top ? q.p[1] > m.p[1] : q.p[1] < m.p[1]) ? q : m));
    return v.k === 'sharp' ? 0 : (v.size ?? 1);
  };
  const ends = {};
  let corners = 0;
  for (const [end, dir] of [[z0, 1], [z1, -1]]) {
    const next = st.filter((s) => Math.abs(s.z - end) > 0.003).reduce((m, s) => Math.min(m, Math.abs(s.z - end)), Infinity); // a station within 3 mm of the end is a sliver: the corner replaces it
    const base = raw(end);
    const sizeT = sizeAt(end, true), sizeB = sizeAt(end, false);
    let c = lang.corner.size * short * Math.max(sizeT, sizeB);
    // the corner eases in over run x c (walls no steeper than about 28 degrees: a two-section loft's cap
    // bevel stays clean); a radius is a convex ease, a chamfer a straight one
    // where the profile itself already slopes at this end (a raked nose), the corner eases in longer so
    // the two slopes together stay under about 0.45
    const probe = Math.min(0.25 * len, 0.02), inner = raw(end + dir * probe);
    const sRaw = Math.max(Math.abs(inner.hi - base.hi), Math.abs(inner.lo - base.lo)) / probe;
    const allowed = Math.max(0.12, 0.45 - sRaw);
    const run = lang.corner.kind === 'radius' ? Math.max(3.4, 0.77 / allowed) : Math.max(2.8, 1 / allowed);
    c = Math.min(c, 0.8 * next / run, 0.4 * len / run, 0.3 * (base.hi - base.lo), 0.3 * base.w); // both ends fit, full section between
    for (const [a, b] of hold) { const room = dir > 0 ? a - end : end - b; if (room > 0) c = Math.min(c, 0.95 * room / run); } // never into a held (flat) range
    const ct = c * (sizeT / Math.max(sizeT, sizeB, 1e-9)), cb = c * (sizeB / Math.max(sizeT, sizeB, 1e-9)), cw = 0; // the plan stays square at the ends (the flanks stay flat to the end; the nose narrows by its plan taper)
    if (c * run < 0.004) { ends[dir > 0 ? 'tail' : 'nose'] = base; continue; } // too small to see: a square end (its cap bevel is the corner)
    const shrink = (s, f) => ({ ...s, lo: s.lo + cb * f, hi: s.hi - ct * f, w: s.w - 2 * cw * f });
    const ds = lang.corner.kind === 'radius' ? [[0, 1], [0.35, 0.5], [1, 0]] : [[0, 1], [1, 0]];
    st = st.filter((s) => Math.abs(s.z - end) > 1e-6 && Math.abs(s.z - end) > run * c * 1.001);
    for (const [d, f] of ds) st.push(shrink(raw(end + dir * d * run * c), f));
    ends[dir > 0 ? 'tail' : 'nose'] = shrink(base, 1);
    corners++;
  }
  st.sort((a, c) => a.z - c.z);
  // no sliver pieces: a station closer than 3 mm to the one before goes (the ends always stay)
  st = st.filter((s, i) => i === 0 || i === st.length - 1 || (s.z - st[i - 1].z > 0.003 && st[st.length - 1].z - s.z > 0.003));
  const at = (z) => {
    if (z <= st[0].z) return st[0];
    for (let i = 0; i + 1 < st.length; i++) if (z <= st[i + 1].z) { const t = (z - st[i].z) / (st[i + 1].z - st[i].z || 1); return { z, lo: lerp(st[i].lo, st[i + 1].lo, t), hi: lerp(st[i].hi, st[i + 1].hi, t), w: lerp(st[i].w, st[i + 1].w, t) }; }
    return st[st.length - 1];
  };
  return { stations: st, width, at, top: (z) => at(z).hi, bottom: (z) => at(z).lo, ends, corners };
}

/** Join length along its axis for a language and joint section [a, b] (m): leave this between the two forms. */
export function joinGapFor(lang, size) {
  const how = lang.join, m = Math.min(size[0], size[1]);
  return R5(how === 'blended' ? Math.max(0.004, 0.22 * m) : how === 'clamped' ? Math.max(0.006, 0.35 * m) : Math.max(0.003, 0.12 * m));
}

/** Tolerances of the classes a design must pass in (metres): the strictest of each. */
export function tolerancesFor(classes) {
  const t = { zfight: 0, contact: Infinity, interpen: Infinity, floor: 0, narrow: Infinity };
  for (const c of classes) {
    const s = critiqueSpec({ style: 'smooth' }, { class: c }), U = 32;
    t.zfight = Math.max(t.zfight, s.zfight / U);
    t.contact = Math.min(t.contact, s.contact / U);
    t.interpen = Math.min(t.interpen, s.interpen / U);
    t.floor = Math.max(t.floor, (CLASSES[c] || CLASSES.prop).bevel_width_m);
    t.narrow = Math.min(t.narrow, 4 * (CLASSES[c] || CLASSES.prop).bevel_width_m); // a face this narrow reads as a bevel strip (sharp_edges)
  }
  return t;
}
const FACE_AXIS = { top: [1, 1], bottom: [1, -1], front: [2, 1], back: [2, -1], right: [0, 1], left: [0, -1] };

/** 3x3 rotation of an art_model rotate [x, y, z] (degrees, X then Y then Z). */
export function rotMatrix(r = [0, 0, 0]) {
  const [a, b, c] = r.map((d) => d * Math.PI / 180);
  const X = [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]];
  const Y = [[Math.cos(b), 0, Math.sin(b)], [0, 1, 0], [-Math.sin(b), 0, Math.cos(b)]];
  const Z = [[Math.cos(c), -Math.sin(c), 0], [Math.sin(c), Math.cos(c), 0], [0, 0, 1]];
  return mul(Z, mul(Y, X));
}
export const mul = (A, B) => A.map((row) => [0, 1, 2].map((j) => row[0] * B[0][j] + row[1] * B[1][j] + row[2] * B[2][j]));
export const apply = (M, p) => [0, 1, 2].map((r) => M[r][0] * p[0] + M[r][1] * p[1] + M[r][2] * p[2]);
/** art_model rotate [x, y, z] (degrees) of a 3x3 rotation. */
export function eulerOf(M) {
  const b = Math.asin(clamp(-M[2][0], -1, 1));
  let a, c;
  if (Math.abs(Math.cos(b)) > 1e-6) { a = Math.atan2(M[2][1], M[2][2]); c = Math.atan2(M[1][0], M[0][0]); } else { a = Math.atan2(-M[1][2], M[1][1]); c = 0; }
  const d = (v) => { const x = Math.round(v * 180 / Math.PI * 1e4) / 1e4; return Object.is(x, -0) ? 0 : x; };
  return [d(a), d(b), d(c)];
}

/**
 * A polyline [[x, y, z], ..] with every inner corner (every corner when closed) rounded: an arc of radius
 * r in 4 steps (each turns under the crease angle, so the bend shades smooth); r shrinks to fit 45% of
 * each leg.
 */
export function filletPath(P, r, closed = false) {
  const n = P.length, out = [];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], len = (v) => Math.hypot(v[0], v[1], v[2]);
  const unit = (v) => { const l = len(v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) { out.push(P[i]); continue; }
    const A = P[(i - 1 + n) % n], B = P[i], C = P[(i + 1) % n];
    const u = unit(sub(A, B)), v = unit(sub(C, B));
    const half = Math.acos(clamp(u[0] * v[0] + u[1] * v[1] + u[2] * v[2], -1, 1)) / 2;
    if (half > Math.PI / 2 - 1e-3) { out.push(B); continue; }
    const tl = Math.min(r / Math.tan(half), 0.45 * len(sub(A, B)), 0.45 * len(sub(C, B))), rr = tl * Math.tan(half);
    const bis = unit([u[0] + v[0], u[1] + v[1], u[2] + v[2]]), cd = rr / Math.sin(half);
    const O = [B[0] + bis[0] * cd, B[1] + bis[1] * cd, B[2] + bis[2] * cd];
    const a = sub([B[0] + u[0] * tl, B[1] + u[1] * tl, B[2] + u[2] * tl], O), b = sub([B[0] + v[0] * tl, B[1] + v[1] * tl, B[2] + v[2] * tl], O);
    const th = Math.PI - 2 * half, s = Math.sin(th) || 1;
    for (let k = 0; k <= 4; k++) {
      const t = k / 4, ka = Math.sin((1 - t) * th) / s, kb = Math.sin(t * th) / s;
      out.push([O[0] + ka * a[0] + kb * b[0], O[1] + ka * a[1] + kb * b[1], O[2] + ka * a[2] + kb * b[2]]);
    }
  }
  return out;
}

export class Forms {
  /**
   * language: a LANGUAGES id; palette: {role: "#rrggbb"} (rolePalette); cls: the asset class; classes:
   * every class the design must pass in (tolerances); style: the project style seam (style.js styleFor)
   * or null (bevel character, detail budget, styled = "@role" for every role).
   */
  constructor({ language, palette = null, cls = 'prop', classes = null, style = null, lod = 0 }) {
    this.lod = lod; // the style fit's triangle saving (styled projects): 1 = the fewest bevel segments the project bevel allows, 2 = also fewer sides, 3 = also fewer loft rings and corner points
    if (!LANGUAGES[language]) throw new Error(`unknown language "${language}"`);
    this.language = language;
    this.L = LANGUAGES[language];
    this.style = style;
    this.palette = rolePalette(palette, style?.roles ?? null);
    this.cls = cls;
    this.classes = classes?.length ? classes : [cls];
    this.tol = tolerancesFor(this.classes);
    this.floor = this.tol.floor;
    // a detail stands proud by at least this (clear of the strictest z-fight distance); stacked details too
    this.proud = R5(Math.max(0.0012, 2.5 * this.tol.zfight));
    this.gap = R5(Math.max(0.0015, 3 * this.tol.zfight));
    this.budget = style?.detail ?? 1;
    this.parts = [];
    this.names = new Set();
    this.sockets = {};
    this.anchors = {};
    this.claims = new Map();
    this.shells = [];
    this.seams = []; // shell junctions along z: {z, w (the cap bevel width either side)}: small details keep off them
    this.stats = { large: 0, medium: 0, small: 0, joins: {}, corners: { chamfer: 0, radius: 0 }, breaks: 0, moved: 0, skipped: 0, insets: 0 };
  }
  /** Surface role of a kind of form (shell, lower, frame, grip, control, trim, detail, glass, light, recess, hazard) or a role name. */
  role(kind) { return ALL_ROLES.includes(kind) ? kind : this.L.roles[kind] || 'base'; }
  /**
   * The colour value of a role: "@role" for the eight ship kit roles (the model's livery resolves them at
   * build: the project's roles in a styled project), the colour itself for dark and warning (no livery
   * role yet; G1's project build will resolve "@dark" / "@warning" once it lands).
   */
  colour(role) { return ROLES.includes(role) || this.style?.styled ? `@${role}` : this.palette[role]; }
  /** The material of a role: the language's finish, or in a styled project the project's material set for it. */
  material(role) { const fin = this.L.finish[role] ?? 'painted_metal'; return (this.style?.styled && projectMaterial(this.style, role, fin)) || fin; }
  /** {color, material} of a kind. */
  paint(kind) { const r = this.role(kind); return { color: this.colour(r), material: this.material(r) }; }
  /** Bevel of a part whose thinnest side is thin (m), in the language's chamfer family for its size tier, at least the class floor. */
  bevel(thin, tier = 'medium') {
    const ch = this.style?.bevel ?? null;
    const rel = this.L.bevel.rel * (this.L.bevel.tiers?.[tier] ?? 1) * (ch ? ch.scale : 1);
    const w = Math.min(Math.max(this.floor * 0.75, rel * thin), 0.3 * thin, 0.004 + 0.06 * thin, 0.02); // big forms: a bevel, not a melt
    const segs = ch?.segments ?? this.L.bevel.segments;
    // a project's bevel character holds on every part (the style check reads it from the segment count: within
    // one step of the project's, so the language's own count clamped to that band)
    if (ch) { const band = { soft: [2, 4], crisp: [1, 4], chamfer: [1, 2], sharp: [1, 1] }[ch.name] || [1, 4]; return { width: R5(w), segments: this.lod >= 1 ? band[0] : Math.max(band[0], Math.min(band[1], this.L.bevel.segments)) }; }
    return { width: R5(w), segments: Math.max(1, Math.min(segs, Math.floor(w / 0.00035))) };
  }
  /** Detail count for a size tier: base x the language density (0..3) x the project's detail budget, at least 0. */
  density(tier, base = 1) { return Math.max(0, Math.round(base * (this.L.detail[tier] ?? 1) * (tier === 'large' ? 1 : this.budget))); }
  /** Rake (deg) scaled: k = how strongly this form follows the language rake (0..1). */
  rake(k = 1) { return this.L.rake * k; }
  /** Unique part name (adds _2, _3 ... on a clash). */
  name(n) { let s = n, i = 2; while (this.names.has(s)) s = `${n}_${i++}`; this.names.add(s); return s; }
  /** Push a ready part (rounded); returns its name. tier: large | medium | small (D10 bookkeeping). */
  push(part, tier = 'medium') {
    const p = rnd({ ...part, name: this.name(part.name) });
    this.parts.push(p);
    this.stats[tier] = (this.stats[tier] || 0) + 1;
    return p.name;
  }
  /** A socket: at, look (the way out), up, type (what plugs in: a sub-assembly's plug type). */
  socket(name, at, look = [0, 0, -1], part = undefined, extra = {}) { this.sockets[name] = rnd({ ...(part ? { part } : {}), at, look, ...extra }); }
  /** Name an anchor of a form ("part.anchor", as the ship kit's anchors) for later forms: at:{anchor:"body.nose"}. */
  anchor(name, p) { this.anchors[name] = rnd(p); }
  /** Anchors of a box-like extent: centre, top, bottom, front, back, left, right. */
  anchorBox(n, min, max) {
    const c = [0, 1, 2].map((k) => (min[k] + max[k]) / 2);
    this.anchor(`${n}.centre`, c);
    this.anchor(`${n}.top`, [c[0], max[1], c[2]]); this.anchor(`${n}.bottom`, [c[0], min[1], c[2]]);
    this.anchor(`${n}.front`, [c[0], c[1], max[2]]); this.anchor(`${n}.back`, [c[0], c[1], min[2]]);
    this.anchor(`${n}.right`, [max[0], c[1], c[2]]); this.anchor(`${n}.left`, [min[0], c[1], c[2]]);
  }
  /** A point, or {anchor:"part.anchor", offset?} resolved from this kit's anchors (null when the kit does not know it: the model's ship pass will). */
  at(ref) {
    if (Array.isArray(ref)) return ref;
    if (ref && typeof ref === 'object' && typeof ref.anchor === 'string') {
      const p = this.anchors[ref.anchor];
      if (!p) return null;
      const o = Array.isArray(ref.offset) ? ref.offset : [0, 0, 0];
      return [p[0] + (o[0] || 0), p[1] + (o[1] || 0), p[2] + (o[2] || 0)];
    }
    throw new Error(`form kit: at must be [x,y,z] or {anchor:"part.anchor", offset?} (got ${JSON.stringify(ref)})`);
  }

  /** Is a small detail of half size half at z over a shell seam? */
  onSeam(z, half) { return this.seams.some((s) => Math.abs(z - s.z) < half + s.w + 0.0006); }
  /** A recessed inset with the kit's rim: a 45 degree chamfer (art_model insets chamfer), so the rim reads bevelled. */
  rim(s) { return s.depth > 0 && s.chamfer === undefined ? { ...s, chamfer: R5(Math.max(0.0003, Math.min(0.4 * s.depth, 0.3 * Math.min(s.rect[0], s.rect[1])))) } : s; }

  // ---------- surface details: claims (no two details share a plane) ----------
  /** Plane key of a face at a coordinate. */
  planeKey(face, coord) { const [ax, s] = FACE_AXIS[face]; return `${ax}${s > 0 ? '+' : '-'}${Math.round(coord * 2e4)}`; }
  /** Footprints already claimed on a face plane that overlap rect [u0, v0, u1, v1] (with the designed gap). */
  overlaps(face, coord, r) {
    const g = this.gap;
    return (this.claims.get(this.planeKey(face, coord)) || []).filter((c) => r[0] < c.r[2] + g && r[2] > c.r[0] - g && r[1] < c.r[3] + g && r[3] > c.r[1] - g);
  }
  claim(face, coord, r, top) {
    const k = this.planeKey(face, coord);
    if (!this.claims.has(k)) this.claims.set(k, []);
    this.claims.get(k).push({ r, top });
  }
  /**
   * Place a detail footprint on a face: -> the rect to use (moved along u off the claims when it can be,
   * within [lo, hi] along u) or null (left out). A rect fully inside one claim stacks on it (stack: the
   * claim's top) when stack is true.
   */
  place(face, coord, r, { lo = -Infinity, hi = Infinity, stack = false } = {}) {
    let hit = this.overlaps(face, coord, r);
    if (!hit.length) return { r, base: coord };
    if (stack && hit.length === 1 && r[0] >= hit[0].r[0] && r[2] <= hit[0].r[2] && r[1] >= hit[0].r[1] && r[3] <= hit[0].r[3]) return { r, base: hit[0].top };
    const w = r[2] - r[0];
    for (let k = 1; k <= 40; k++) for (const s of [1, -1]) {
      const d = s * k * Math.max(this.gap, w / 8), q = [r[0] + d, r[1], r[2] + d, r[3]];
      if (q[0] < lo || q[2] > hi) continue;
      hit = this.overlaps(face, coord, q);
      if (!hit.length) { this.stats.moved++; return { r: q, base: coord }; }
    }
    this.stats.skipped++;
    return null;
  }

  // ---------- profiles and sections ----------
  /** Language corners on a [z, y] polygon -> shape points ([a, b, {r}] | [a, b]). */
  points(poly, bevelW = 0) {
    poly = dropCollinear(poly);
    const { min, max } = polyBounds(poly);
    const short = Math.min(max[0] - min[0], max[1] - min[1]);
    const soft0 = Math.max(this.floor, 0.012 * short), soft = R5(Math.max(soft0, Math.min(bevelW / 0.42, 0.06 * short)));
    const minEdge = 2.5 * soft0;
    for (let i = 0; poly.length > 3 && i < poly.length; i++) {
      const a = poly[i].p, b = poly[(i + 1) % poly.length].p;
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) >= minEdge) continue;
      const drop = poly[i].k === 'soft' ? i : (i + 1) % poly.length;
      poly = poly.filter((_, k) => k !== drop);
      i = -1;
    }
    const out = [];
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const q = poly[i], P = q.p;
      if (q.k === 'sharp') { out.push([P[0], P[1]]); continue; }
      if (q.k === 'soft') { out.push([P[0], P[1], { r: soft }]); continue; }
      const size = (q.size ?? 1) * this.L.corner.size * short;
      const A = poly[(i + n - 1) % n].p, B = poly[(i + 1) % n].p;
      const la = Math.hypot(A[0] - P[0], A[1] - P[1]), lb = Math.hypot(B[0] - P[0], B[1] - P[1]);
      if (this.L.corner.kind === 'radius') {
        const room = 0.3 * Math.min(la, lb);
        out.push([P[0], P[1], { r: R5(Math.max(Math.min(size, room), Math.min(soft, room))) }]); this.stats.corners.radius++; continue;
      }
      const c = Math.min(size, 0.42 * la, 0.42 * lb);
      if (c < 3 * soft) { out.push([P[0], P[1], { r: soft }]); continue; }
      out.push([P[0] + (A[0] - P[0]) / la * c, P[1] + (A[1] - P[1]) / la * c, { r: soft }]);
      out.push([P[0] + (B[0] - P[0]) / lb * c, P[1] + (B[1] - P[1]) / lb * c, { r: soft }]);
      this.stats.corners.chamfer++;
    }
    return out;
  }
  /** One side-profile piece as a shape part (plane zy, thickness w across x). */
  piece(name, poly, { w, x = 0, kind = 'shell', tier = 'large', extra = {} }) {
    const b = polyBounds(poly);
    const thin = Math.min(w, b.max[0] - b.min[0], b.max[1] - b.min[1]);
    const bevel = this.bevel(thin, tier);
    return this.push({ type: 'shape', name, plane: 'zy', points: this.points(poly, bevel.width), d: w, at: [x, 0, 0], bevel, ...this.paint(kind), ...extra }, tier);
  }
  /**
   * A cross-section outline [x, y] of width w and height h from y0, centred on x = 0, in the language's
   * section: chamfered or rounded corners (corner size cs, the bottom corners scaled by bot), a crowned top
   * (crown = arch height). seam: {top, bottom} sizes of a seam chamfer on the top / bottom edge.
   */
  section(w, h, y0, { cs = null, crown = 0, seamTop = 0, seamBottom = 0, bot = 1 } = {}) {
    const S = this.L.section, short = Math.min(w, h);
    const c = clamp(cs ?? S.size * short, this.floor, 0.32 * short), soft = R5(Math.max(this.floor, 0.04 * short));
    const kind = S.kind;
    const out = [];
    const corner = (x, y, dx, dy, size) => { // dx, dy: the directions to the two neighbours
      if (size <= soft * 1.2) { out.push([x, y, { r: soft }]); return; }
      if (kind === 'radius') { out.push([x, y, { r: R5(size) }]); return; }
      out.push([x + dx[0] * size, y + dx[1] * size, { r: soft }]);
      out.push([x + dy[0] * size, y + dy[1] * size, { r: soft }]);
    };
    const yt = y0 + h - crown;
    const cb = seamBottom || c * bot, ct = seamTop || c;
    corner(-w / 2, y0, [0, 1], [1, 0], cb);
    corner(w / 2, y0, [-1, 0], [0, 1], cb);
    corner(w / 2, yt, [0, -1], [-1, 0], ct);
    // a crown: points on a parabola from corner to corner, its peak exactly at y0 + h (mounts on the centre line touch it)
    const cx = Math.max(0.2 * w / 2, w / 2 - ct * 1.2); // inside the top corners
    if (crown > 1e-4) for (const k of [0.62, 0.3, 0, -0.3, -0.62]) out.push([k * cx, yt + crown * (1 - k * k * cx * cx / (w * w / 4)), { r: R5(Math.max(soft, 0.15 * w)) }]); // soft points: the cap bevel follows them
    corner(-w / 2, yt, [1, 0], [0, -1], ct);
    return out;
  }
  /**
   * The same outline as section() as plain points with a FIXED count (RING_POINTS), CCW from the top
   * centre: every corner gets the same number of points whatever its size, so sections of one loft match
   * point for point (loft resample:false) and a small corner keeps its shape instead of being cut by
   * arc-length resampling.
   */
  ring(w, h, y0, { cs = null, crown = 0, seamTop = 0, seamBottom = 0, bot = 1, seam = null } = {}) {
    const S = this.L.section, short = Math.min(w, h);
    // corner sizes never pass 0.32 of the short side (a thin ring keeps its corners apart: no crossing)
    const lim = 0.32 * short, cap = (v, lo) => Math.min(lim, Math.max(Math.min(lo, lim), v));
    const c = cap(cs ?? S.size * short, this.floor), soft = Math.min(Math.max(this.floor, 0.04 * short), lim);
    const yt = y0 + h - crown, cb = cap(seamBottom || c * bot, this.floor * 0.5), ct = cap(seamTop || c, this.floor * 0.5);
    const out = [];
    const P = (x, y) => out.push([Math.sign(x) * R5(Math.abs(x)), R5(y)]); // symmetric rounding: the top centre stays the centre
    // corner at (x, y): a quarter arc (radius languages) or a chamfer with softened ends; din / dout the
    // directions along the edge arriving at and leaving the corner
    const corner = (x, y, din, dout, size) => {
      const K = this.lod >= 3 ? 4 : RING_CORNER; // (lod 3: 30 degree steps, still under the crease angle)
      if (S.kind === 'radius') {
        const cxr = x - din[0] * size + dout[0] * size, cyr = y - din[1] * size + dout[1] * size; // arc centre
        for (let k = 0; k < K; k++) {
          const t = (k / (K - 1)) * (Math.PI / 2), a = Math.cos(t), b = Math.sin(t);
          // from the arrival tangent point (centre - dout * size) to the leaving one (centre + din * size)
          P(cxr - dout[0] * size * a + din[0] * size * b, cyr - dout[1] * size * a + din[1] * size * b);
        }
        return;
      }
      const A = [x - din[0] * size, y - din[1] * size], B = [x + dout[0] * size, y + dout[1] * size];
      const ch = [(B[0] - A[0]) / (Math.SQRT2 * size), (B[1] - A[1]) / (Math.SQRT2 * size)];
      const t = Math.min(0.414 * soft, 0.3 * size);
      const fillet = (V, d1, d2) => { const p0 = [V[0] - d1[0] * t, V[1] - d1[1] * t], p2 = [V[0] + d2[0] * t, V[1] + d2[1] * t]; P(p0[0], p0[1]); P(0.25 * p0[0] + 0.5 * V[0] + 0.25 * p2[0], 0.25 * p0[1] + 0.5 * V[1] + 0.25 * p2[1]); P(p2[0], p2[1]); };
      fillet(A, din, ch); fillet(B, ch, dout);
    };
    const cx = Math.max(0.2 * w / 2, w / 2 - ct * 1.2);
    const crownY = (k) => yt + crown * (1 - (k * k * cx * cx) / ((w * w) / 4));
    P(0, crownY(0));
    for (const k of [-0.3, -0.62]) P(k * cx, crownY(k));
    // seam {y, s}: a clamshell seam as a groove round both flanks at y (5 points a side: soft shoulders, each
    // turn under the crease angle), s its half height (every ring of one loft has one, or none has)
    const notch = (sx) => {
      if (!seam) return;
      // (a chamfer corner's softened end reaches tm further along the flank)
      const tm = S.kind === 'radius' ? 0 : Math.min(0.414 * soft, 0.3 * Math.max(ct, cb)), fl = yt - ct - y0 - cb - 2 * tm, ss = Math.min(seam.s, 0.2 * fl), e = 0.05 * fl + tm, yy = clamp(seam.y, y0 + cb + ss + e, yt - ct - ss - e), dd = 0.4 * ss;
      const q = [[0, ss], [0.15, 0.4 * ss], [0.4, 0], [0.15, -0.4 * ss], [0, -ss]].map(([k, v]) => [sx * (w / 2 - k * dd / 0.4), yy + v]);
      for (const p of sx < 0 ? q : q.reverse()) P(p[0], p[1]);
    };
    corner(-w / 2, yt, [-1, 0], [0, -1], ct);
    notch(-1);
    corner(-w / 2, y0, [0, -1], [1, 0], cb);
    corner(w / 2, y0, [1, 0], [0, 1], cb);
    notch(1);
    corner(w / 2, yt, [0, 1], [-1, 0], ct);
    for (const k of [0.62, 0.3]) P(k * cx, crownY(k));
    return out;
  }
  /**
   * A lofted shell through stations [{z, lo, hi, w}] (z ascending) as ONE part (loft v2: sections along z,
   * monotone between stations, so the side profile, the plan taper and the section all show without
   * slices). split: a y (clamshell) where it is two physical shells, an upper (kind) and a lower (kind
   * "lower") with a seam chamfer between them. bands: z list where the language puts a panel break: a groove
   * cut into the same part (the section steps in), not a slice. Returns {names, at(z) -> {lo, hi, w},
   * flank(z0, z1) -> {x, y0, y1} | null}.
   */
  shell(name, { stations, x = 0, kind = 'shell', split = null, bands = [], crown = 0, flat = [], flush = [], cmax = Infinity }) { // eslint-disable-line no-unused-vars
    const S = [...stations].sort((a, b) => a.z - b.z);
    const at = (z) => {
      if (z <= S[0].z) return S[0];
      for (let i = 0; i + 1 < S.length; i++) if (z <= S[i + 1].z) { const t = (z - S[i].z) / (S[i + 1].z - S[i].z || 1); return { z, lo: lerp(S[i].lo, S[i + 1].lo, t), hi: lerp(S[i].hi, S[i + 1].hi, t), w: lerp(S[i].w, S[i + 1].w, t) }; }
      return S[S.length - 1];
    };
    const z0 = S[0].z, z1 = S[S.length - 1].z, len = z1 - z0;
    const gapOf = (z) => { const s = at(z); return clamp(0.06 * Math.min(s.w, s.hi - s.lo) * 3, 0.006, 0.05); };
    const cuts = bands.map((c) => (typeof c === 'number' ? { z: c, g: gapOf(c) } : c));
    const reveal = this.L.panels.reveal ?? 0.05;
    // the crown eases in over a ramp beside each flat deck (one part: no step in the top where a deck ends)
    const ramp = Math.max(0.006, 4 * crown);
    const crownAt = (z) => {
      let d = Infinity;
      for (const [a, b] of flat) d = Math.min(d, z >= a - 1e-6 && z <= b + 1e-6 ? 0 : z < a ? a - z : z - b);
      if (d >= ramp) return crown;
      const t = d / ramp;
      return crown * t * t * (3 - 2 * t);
    };
    // a groove: the section steps in by d over the band's width (eased in and out over a quarter of it)
    const grooveD = (s) => clamp(0.05 * Math.min(s.w, s.hi - s.lo), 0.0012, 0.004);
    const groove = (z) => {
      for (const c of cuts) {
        const e = Math.abs(z - c.z), core = c.g / 4, edge = c.g / 2;
        if (e <= core + 1e-7) return 1;
        if (e < edge) return 1 - (e - core) / (edge - core);
      }
      return 0;
    };
    // stations of the loft: the profile's own, the groove steps, and enough between them that the loft's
    // monotone interpolation follows the straight runs the layout reads (top(z), flank)
    const zset = new Set(S.map((s) => R5(s.z)));
    for (const c of cuts) for (const f of [-0.5, -0.25, 0, 0.25, 0.5]) { const z = c.z + f * c.g; if (z > z0 + 1e-4 && z < z1 - 1e-4) zset.add(R5(z)); }
    for (const [a, b] of flat) for (const z of [a, b, a - ramp / 3, a - 2 * ramp / 3, a - ramp, b + ramp / 3, b + 2 * ramp / 3, b + ramp]) if (z > z0 + 1e-4 && z < z1 - 1e-4 && (z <= a || z >= b)) zset.add(R5(z));
    const step = Math.max(0.006, len / (this.lod >= 3 ? 24 : 40));
    const zs0 = [...zset].sort((a, b) => a - b), zs = [];
    for (let i = 0; i < zs0.length; i++) {
      zs.push(zs0[i]);
      if (i + 1 < zs0.length) { const n = Math.floor((zs0[i + 1] - zs0[i]) / step); for (let k = 1; k < n; k++) zs.push(R5(zs0[i] + (k * (zs0[i + 1] - zs0[i])) / n)); }
    }
    const stn = zs.filter((z, i) => i === 0 || z - zs[i - 1] > 1e-4).map((z) => {
      const s = { ...at(z), z }, g = groove(z);
      if (g > 0) { const d = grooveD(s) * g; return { ...s, w: s.w - 2 * d, hi: s.hi - (flush.includes('top') ? 0 : d), lo: s.lo + d }; }
      return s;
    });
    const thin = Math.min(...stn.map((s) => Math.min(s.w, s.hi - s.lo)), len);
    const bevel = this.bevel(thin, 'large');
    const names = [];
    // the ends: the bevel built into the loft (loft v2 has no bevel of its own): rings stepping in by the
    // bevel width over the last bevel width on a quarter round of at least 3 steps (each turns 30 deg or
    // less, so it stays a bevel even where the side profile already slopes into the end), then a flat cap
    // on the inset ring. Each ring: the section inset by i all round.
    // (a step that turns more than the crease angle is a hard edge: its strip must stay narrow enough to read
    // as a bevel in the strictest class, at most max(4 x its bevel width, 1/5 of the part's thinnest side))
    const nseg = Math.max(3, bevel.segments ?? 1), thinBox = Math.min(...stn.map((s) => Math.min(s.w, (split !== null ? 0.25 : 1) * (s.hi - s.lo))));
    const strip = 2 * Math.sin(Math.PI / (4 * nseg)), lim = 0.9 * Math.max(this.tol.narrow, 0.2 * thinBox);
    const bw = R5(90 / nseg > 29 ? Math.min(bevel.width, lim / strip) : bevel.width);
    const ends = [];
    for (let k = 0; k < nseg; k++) {
      const th = (k / nseg) * (Math.PI / 2);
      ends.push({ dz: bw * (1 - Math.cos(th)), i: bw * (1 - Math.sin(th)) });
    }
    const inner = stn.filter((s) => s.z > z0 + bw + 1e-4 && s.z < z1 - bw - 1e-4);
    const full = (z) => ({ ...at(z), z });
    const ringAt = [
      ...ends.map((e) => ({ ...full(z0), z: z0 + e.dz, i: e.i, end: S[0] })), { ...full(z0 + bw), z: z0 + bw, i: 0 },
      ...inner.map((s) => ({ ...s, i: 0 })),
      { ...full(z1 - bw), z: z1 - bw, i: 0 }, ...ends.slice().reverse().map((e) => ({ ...full(z1), z: z1 - e.dz, i: e.i, end: S[S.length - 1] })),
    ].filter((s, k, A) => k === 0 || s.z - A[k - 1].z > 1e-5);
    const endInset = (s, hOf) => (s.i > 0 ? s.i * Math.min(1, (0.25 * Math.min(hOf(s.end), s.end.w)) / bw) : 0);
    const cFull = (s) => clamp(this.L.section.size * Math.min(s.w, s.hi - s.lo), this.floor, Math.min(cmax, 0.32 * Math.min(s.w, s.hi - s.lo)));
    const part = (nm, kd, secOf) => {
      const sections = ringAt.map((s) => ({ at: R5(clamp((s.z - z0) / len, 0, 1)), points: secOf(s) }));
      return this.push({ type: 'loft', name: nm, length: R5(len), at: [x, 0, R5((z0 + z1) / 2)], sections, resample: false, rings: 1, ...this.paint(kd) }, 'large'); // (rings: only at the stations)
    };
    // the clamshell seam follows the shell (clamped into the middle half of each section): a groove round the
    // flanks of the same part (round 3: one physical form, one part; the seam reads as a line, not a slice)
    const seamY = (s) => clamp(split, s.lo + 0.25 * (s.hi - s.lo), s.hi - 0.25 * (s.hi - s.lo));
    const seamS = (s) => R5(Math.max(this.floor, reveal * Math.min(s.w, s.hi - s.lo)));
    names.push(part(name, kind, (s) => {
      const i = endInset(s, (q) => q.hi - q.lo), h = s.hi - s.lo - 2 * i;
      return this.ring(s.w - 2 * i, h, s.lo + i, { crown: Math.min(crownAt(s.z), 0.3 * h), cs: Math.max(this.floor, cFull(s) - 0.6 * i), ...(split !== null ? { seam: { y: seamY(s), s: seamS(s) } } : {}) });
    }));
    if (split !== null) this.stats.breaks++;
    // details keep off the ends and the grooves (bevel and groove edges), and off the groove faces
    this.seams.push({ z: z0, w: bevel.width }, { z: z1, w: bevel.width });
    for (const c of cuts) {
      const s = at(c.z);
      this.seams.push({ z: c.z, w: c.g / 2 });
      for (const sd of [-1, 1]) this.claim(sd < 0 ? 'left' : 'right', x + sd * s.w / 2, [c.z - c.g / 2, s.lo, c.z + c.g / 2, s.hi], x + sd * s.w / 2);
      this.claim('top', s.hi, [x - s.w / 2, c.z - c.g / 2, x + s.w / 2, c.z + c.g / 2], s.hi);
      this.stats.breaks++;
      this.stats.joins.clamped = (this.stats.joins.clamped || 0) + 1;
    }
    this.anchor(`${name}.tail`, [x, (S[0].lo + S[0].hi) / 2, z0]);
    this.anchor(`${name}.nose`, [x, (S[S.length - 1].lo + S[S.length - 1].hi) / 2, z1]);
    const mid = at((z0 + z1) / 2);
    this.anchor(`${name}.top`, [x, mid.hi, mid.z]); this.anchor(`${name}.bottom`, [x, mid.lo, mid.z]);
    this.anchor(`${name}.left`, [x - mid.w / 2, (mid.lo + mid.hi) / 2, mid.z]); this.anchor(`${name}.right`, [x + mid.w / 2, (mid.lo + mid.hi) / 2, mid.z]);
    const info = {
      names, at, z0, z1,
      /** The flat band of the flank over [za, zb]: {x (half width), y0, y1}, or null where the width changes or a groove crosses. */
      flank: (za, zb) => {
        const a = at(za), b = at(zb);
        if (Math.abs(a.w - b.w) > 1e-5) return null;
        for (const s of S) if (s.z > za && s.z < zb && Math.abs(s.w - a.w) > 1e-5) return null;
        if (cuts.some((c) => c.z + c.g / 2 > za && c.z - c.g / 2 < zb)) return null;
        let lo = -Infinity, hi = Infinity;
        for (const z of [za, zb, ...S.map((s) => s.z).filter((z) => z > za && z < zb)]) {
          const s = at(z), short = Math.min(s.w, s.hi - s.lo), c = clamp(this.L.section.size * short, this.floor, Math.min(cmax, 0.32 * short)) * 1.05 + 0.0005;
          lo = Math.max(lo, s.lo + c); hi = Math.min(hi, s.hi - (crownAt(z) ? crown : 0) - c);
        }
        // a clamshell seam groove crosses the band: the larger side of it
        if (split !== null) {
          let g0 = Infinity, g1 = -Infinity;
          for (const z of [za, zb]) { const s = at(z), y = seamY(s), q = seamS(s) + 0.001; g0 = Math.min(g0, y - q); g1 = Math.max(g1, y + q); }
          if (g1 > lo && g0 < hi) { if (g0 - lo >= hi - g1) hi = Math.min(hi, g0); else lo = Math.max(lo, g1); }
        }
        return hi - lo > 0.004 ? { x: a.w / 2 + x, y0: lo, y1: hi, w: a.w } : null;
      },
    };
    this.shells.push(info);
    return info;
  }

  /**
   * A housing from a side silhouette poly ([{p:[z,y], k, size}]) as a lofted shell: stations at the
   * profile's corners, the width w tapering in plan to plan x w over the last `nose` metres, sections in
   * the language. Panel breaks the language's way (clamshell split, clamped bands kept out of `keep` z
   * ranges, or one piece plus a stripe low on the flank when stripe:true). flat: z ranges whose top stays
   * flat (decks that carry a screen or a handle). hold: z ranges the end corners stay out of (pass the same
   * to stationsOf when a layout reads the stations). grooves: z list of extra grooves (a form drawn into the
   * same part, e.g. a cell's end cap: one part, a groove where the cap ends). plain: one piece, no seam or
   * bands. cmax: the largest section corner (m), so a cut (a magazine well) stays on a flat face.
   */
  housing(name, { poly, w, x = 0, kind = 'shell', split_y = null, stripe = false, breaks = null, keep = [], plan = null, nose = 0, flat = [], crown = null, flush = [], hold = [], grooves = [], plain = false, cmax = Infinity }) {
    const P = poly.map((q) => (Array.isArray(q) ? { p: [q[0], q[1]], k: 'lang' } : { k: 'lang', ...q }));
    const b = polyBounds(P), len = b.max[0] - b.min[0], hgt = b.max[1] - b.min[1];
    const pl = plan ?? this.L.plan ?? 1, zt = b.max[0] - nose;
    const { stations: st0, width, at: atZ, corners } = stationsOf(P, { w, plan: pl, nose, lang: this.L, hold });
    this.stats.corners[this.L.corner.kind === 'radius' ? 'radius' : 'chamfer'] += corners;
    // flat decks start and end at stations, so the crown stops exactly there
    const st = [...st0];
    for (const z of flat.flat()) if (z > st0[0].z + 0.003 && z < st0[st0.length - 1].z - 0.003 && st.every((q) => Math.abs(q.z - z) > 0.003)) st.push({ ...atZ(z), z });
    st.sort((p, q) => p.z - q.z);
    const mode = plain ? 'none' : this.L.panels.split; // (plain: no clamshell seam, no bands: a form whose profile changes height a lot)
    let split = null, bands = [];
    if (mode === 'clamshell' && hgt >= 0.03) split = split_y ?? b.min[1] + 0.42 * hgt; // a small housing stays one piece
    else if (mode === 'segments') {
      const n = Math.max(1, Math.round(1 / this.L.panels.every)), g = clamp(0.06 * len, 0.006, 0.05);
      const free = (z) => keep.every(([a, c]) => z + g / 2 + 0.002 < a || z - g / 2 - 0.002 > c); // the band slice clears a kept range by 2 mm
      for (const z of breaks ?? Array.from({ length: n - 1 }, (_, i) => b.min[0] + len * (i + 1) / n)) {
        let best = null;
        for (let k = 0; k <= 200 && best === null; k++) for (const s of [1, -1]) { const zz = z + s * k * len / 400; if (best === null && zz > b.min[0] + 0.12 * len && zz < Math.min(b.max[0] - 0.12 * len, zt - g) && free(zz) && bands.every((q) => Math.abs(q - zz) > 3 * g)) best = zz; }
        if (best !== null) bands.push(best);
      }
      bands = bands.map((z) => ({ z, g }));
      bands.sort((p, q) => p.z - q.z);
    }
    // grooves: z where a form of its own is drawn into the same part (a cell's cap): a groove, no slice
    for (const z of grooves) bands.push({ z, g: clamp(0.04 * Math.min(len, hgt), 0.004, 0.012) });
    bands.sort((p, q) => p.z - q.z);
    const info = this.shell(name, { stations: st, x, kind, split, bands, crown: flush.includes('top') ? 0 : crown ?? this.L.section.crown * hgt, flat, flush, cmax });
    if (stripe && mode === 'none') {
      const za = b.min[0] + 0.12 * len, zb = Math.min(b.max[0] - 0.3 * len, zt - 0.004);
      const fl = zb > za ? info.flank(za, zb) : null;
      if (fl) {
        const sh = Math.max(0.003, Math.min(0.08 * hgt, 0.5 * (fl.y1 - fl.y0))), yc = fl.y0 + sh / 2 + 0.1 * (fl.y1 - fl.y0);
        for (const side of [-1, 1]) this.strip(`${name}_stripe_${side < 0 ? 'l' : 'r'}`, { face: side < 0 ? 'left' : 'right', x: side * fl.x, z0: za, z1: zb, y: yc, h: sh });
      }
    }
    return { ...info, poly: P, bounds: b, top: (z) => info.at(z).hi, bottom: (z) => info.at(z).lo, width };
  }
  /** A thin stripe along a side face from z0 to z1 at height y (centre), trimmed around claimed details (pieces). */
  strip(name, { face, x, z0, z1, y, h, kind = 'trim' }) {
    const coord = x, t = this.proud;
    const blocked = (this.claims.get(this.planeKey(face, coord)) || []).filter((c) => c.r[1] < y + h / 2 + this.gap && c.r[3] > y - h / 2 - this.gap).map((c) => [c.r[0] - this.gap, c.r[2] + this.gap]).sort((a, b) => a[0] - b[0]);
    const spans = [];
    let z = z0;
    for (const [a, c] of blocked) { if (a > z) spans.push([z, Math.min(a, z1)]); z = Math.max(z, c); }
    if (z < z1) spans.push([z, z1]);
    const s = FACE_AXIS[face][1];
    const out = [];
    spans.filter(([a, c]) => c - a > 0.01).forEach(([a, c], i) => {
      out.push(this.push({ type: 'box', name: spans.length > 1 ? `${name}_${i + 1}` : name, w: t, h, d: c - a, at: [x + s * t / 2, y - h / 2, (a + c) / 2], bevel: { width: R5(Math.min(0.0006, 0.3 * t)), segments: 1 }, ...this.paint(kind) }, 'medium'));
      this.claim(face, coord, [a, y - h / 2, c, y + h / 2], coord + s * t);
    });
    return out;
  }

  /** A box form: w (x), h (y), d (z) with its bottom centre at at. insets: art_model box insets (recessed panels). */
  block(name, { w, h, d, at, kind = 'shell', tier = 'medium', rotate = null, taper = null, pivot = null, insets = null }) {
    const part = { type: 'box', name, w, h, d, at, bevel: this.bevel(Math.min(w, h, d), tier), ...this.paint(kind) };
    if (rotate) part.rotate = rotate;
    if (taper !== null && taper !== 1) part.taper = taper;
    if (pivot) part.pivot = pivot;
    if (insets?.length) { part.insets = insets.map((s) => this.rim(s)); this.stats.insets += insets.length; }
    const n = this.push(part, tier);
    if (!rotate) this.anchorBox(n, [at[0] - w / 2, at[1], at[2] - d / 2], [at[0] + w / 2, at[1] + h, at[2] + d / 2]);
    return n;
  }
  /**
   * An oval (rounded-rectangle) section of w (x) by d (z) extruded up h from its bottom centre at, lofted to
   * scale x the section at the top and shifted [dx, dz] (a raked grip, a flared post). r: corner radius share
   * (default: the language's, 0.48 in a radius language, 0.3 in a chamfer one).
   */
  oval(name, { at, w, d, h, scale = 1, shift = [0, 0], r = null, kind = 'grip', tier = 'large', flare = null }) {
    // (the corner share: given, or the language's: round corners in a radius language, tighter in a chamfer one)
    if (r === null) r = this.L.section.kind === 'radius' ? 0.48 : 0.3;
    const m = Math.min(w, d), rr = R5(Math.max(Math.min(this.floor, 0.4 * m), r * m)); // the floor never rounds a thin side away
    const pts = [[-w / 2, -d / 2, { r: rr }], [w / 2, -d / 2, { r: rr }], [w / 2, d / 2, { r: rr }], [-w / 2, d / 2, { r: rr }]];
    const part = { type: 'shape', name, plane: 'xz', points: pts, d: h, at, bevel: this.bevel(Math.min(w, d, h) * (flare ? 1 : 1), tier), ...this.paint(kind) };
    const sc = Array.isArray(scale) ? scale : [scale, scale];
    if (Math.abs(sc[0] - 1) > 1e-4 || Math.abs(sc[1] - 1) > 1e-4 || shift[0] || shift[1]) { part.scale_end = sc; part.shift_end = shift; }
    const n = this.push(part, tier);
    this.anchor(`${n}.bottom`, at); this.anchor(`${n}.top`, [at[0] + shift[0], at[1] + h, at[2] + shift[1]]);
    return n;
  }
  /**
   * A round form along an axis: from = the centre of its base, axis "x" | "y" | "z" | "-z" ..., length len,
   * radius r (r_top for a frustum). Facets from the language.
   */
  round(name, { from, axis = 'z', r, len, r_top = null, kind = 'trim', tier = 'medium', sides = null }) {
    const rot = { y: null, '-y': [180, 0, 0], z: [90, 0, 0], '-z': [-90, 0, 0], x: [0, 0, -90], '-x': [0, 0, 90] }[axis];
    if (rot === undefined) throw new Error(`round: axis must be x|y|z|-x|-y|-z (got ${axis})`);
    const seg = this.lod >= 2 ? Math.max(10, (sides ?? this.L.sides) - 6) : sides ?? this.L.sides;
    const part = { type: 'cylinder', name, r, h: len, at: from, segments: seg, bevel: this.bevel(Math.min(2 * r, r_top === null ? Infinity : 2 * r_top + 0.25 * r, len), tier), ...this.paint(kind) };
    if (r_top !== null && r_top !== r) { part.r_bottom = r; part.r_top = r_top; delete part.r; }
    if (rot) part.rotate = rot;
    const n = this.push(part, tier);
    const dir = { y: [0, 1, 0], '-y': [0, -1, 0], z: [0, 0, 1], '-z': [0, 0, -1], x: [1, 0, 0], '-x': [-1, 0, 0] }[axis];
    this.anchor(`${n}.base`, from); this.anchor(`${n}.end`, from.map((v, k) => v + dir[k] * len));
    return n;
  }
  /**
   * A plate lying on a face: face top | bottom | front | back | left | right; c = the point on the face
   * where its centre sits; size [a, b] across the face (a along z on the sides, x on top / front);
   * t = thickness out of the face (at least `proud`). The footprint is claimed: a plate overlapping a
   * claim is moved along the face (within range [lo, hi] of the first axis) or left out (returns null).
   * recess: {depth, margin} sinks an inset panel into the plate's outer face (a screen well, a grille).
   */
  plate(name, { face, c, size, t, kind = 'detail', tier = 'medium', tilt = 0, range = null, stack = false, insets = null, claim = true }) {
    let [a, b] = size;
    if (!(a > 0.002 && b > 0.002)) { this.stats.skipped++; return null; }
    // proud of the face, and a recess in it keeps its floor proud too (never level with the face below)
    t = Math.max(t, this.proud, ...(insets || []).filter((q) => q.depth > 0).map((q) => q.depth + this.proud));
    const [ax, s] = FACE_AXIS[face] || [];
    if (ax === undefined) throw new Error(`plate: face must be top|bottom|front|back|left|right (got ${face})`);
    const coord = c[ax];
    // footprint (u along the first size axis, v along the second)
    const u = face === 'left' || face === 'right' ? c[2] : c[0], v = face === 'top' || face === 'bottom' ? c[2] : c[1];
    let base = coord;
    if (claim && !tilt) {
      const pl = this.place(face, coord, [u - a / 2, v - b / 2, u + a / 2, v + b / 2], { lo: range?.[0] ?? -Infinity, hi: range?.[1] ?? Infinity, stack });
      if (!pl) return null;
      const du = (pl.r[0] + pl.r[2]) / 2 - u;
      c = face === 'left' || face === 'right' ? [c[0], c[1], c[2] + du] : [c[0] + du, c[1], c[2]];
      base = pl.base;
      this.claim(face, coord, pl.r, base + s * t);
      if (base !== coord) c = c.map((q, k) => (k === ax ? base : q));
    }
    let part;
    if (face === 'top') part = { type: 'box', w: a, h: t, d: b, at: [c[0], c[1], c[2]] };
    else if (face === 'bottom') part = { type: 'box', w: a, h: t, d: b, at: [c[0], c[1] - t, c[2]] };
    else if (face === 'back' || face === 'front') part = { type: 'box', w: a, h: b, d: t, at: [c[0], c[1] - b / 2, c[2] + s * t / 2] };
    else part = { type: 'box', w: t, h: b, d: a, at: [c[0] + s * t / 2, c[1] - b / 2, c[2]] };
    if (tilt) part.rotate = [tilt, 0, 0];
    const bevel = this.bevel(Math.min(a, b, t), tier);
    if (insets?.length) { part.insets = insets.map((s) => this.rim(s)); this.stats.insets += insets.length; }
    return this.push({ name, ...part, bevel, ...this.paint(kind) }, tier);
  }
  /**
   * A pod set on a face with a recessed well in its outer face and a panel in the well (a screen, a
   * gauge): bezel (kind frame) + panel (kind light / glass). tilt: degrees about x (a sloping deck) with
   * n the outward normal. -> {names, centre} or null when it found no room.
   */
  pod(name, { face, c, size, t = 0.004, depth = null, margin = null, kind = 'frame', panel = 'light', tilt = 0, n = null, range = null }) {
    const [a, b] = size;
    if (!(a > 0.008 && b > 0.008)) { this.stats.skipped++; return null; }
    t = Math.max(t, 2.5 * this.proud);
    const m = margin ?? clamp(0.12 * Math.min(a, b), 0.002, 0.012), dp = depth ?? R5(Math.max(this.proud, 0.4 * t));
    // the well: on the bezel's outer face, the rect from its top-left as seen from outside (symmetric)
    const outer = { top: 'top', bottom: 'bottom', front: 'front', back: 'back', left: 'left', right: 'right' }[face];
    const insets = [{ face: outer, rect: [m, m, a - 2 * m, b - 2 * m], depth: dp }];
    const bezel = this.plate(`${name}_bezel`, { face, c, size: [a, b], t, kind, tilt, range, insets });
    if (!bezel) return null;
    const B = this.parts[this.parts.length - 1];
    // the panel lies on the well floor, a gap off its walls
    const pt = Math.max(this.proud, 0.25 * dp), g = Math.max(this.gap, 0.0008);
    const nn = n ?? { top: [0, 1, 0], bottom: [0, -1, 0], front: [0, 0, 1], back: [0, 0, -1], right: [1, 0, 0], left: [-1, 0, 0] }[face];
    const lift = t - dp; // the well floor, out from the face
    const cc = B.rotate ? [B.at[0] + nn[0] * lift, B.at[1] + nn[1] * lift, B.at[2] + nn[2] * lift] : null;
    let panelPart;
    const pa = a - 2 * m - 2 * g, pb = b - 2 * m - 2 * g;
    if (!(pa > 0.002 && pb > 0.002)) return { names: [bezel], at: B.at };
    if (face === 'top') panelPart = { type: 'box', w: pa, h: pt, d: pb, at: cc ?? [B.at[0], B.at[1] + lift, B.at[2]] };
    else if (face === 'back' || face === 'front') { const s = face === 'front' ? 1 : -1; panelPart = { type: 'box', w: pa, h: pb, d: pt, at: [B.at[0], B.at[1] + m + g, B.at[2] - s * t / 2 + s * lift + s * pt / 2] }; }
    else { const s = face === 'right' ? 1 : -1; panelPart = { type: 'box', w: pt, h: pb, d: pa, at: [B.at[0] - s * t / 2 + s * lift + s * pt / 2, B.at[1] + m + g, B.at[2]] }; }
    if (B.rotate) panelPart.rotate = B.rotate;
    const pn = this.push({ name: `${name}`, ...panelPart, bevel: this.bevel(Math.min(pa, pb, pt), 'small'), ...this.paint(panel) }, 'small');
    return { names: [bezel, pn], at: B.at };
  }
  /** A vent grille: a plate on a face with `slots` recessed slots across its first size axis. */
  grille(name, { face, c, size, t = null, slots = 4, kind = 'recess', range = null }) {
    const [a, b] = size;
    const m = clamp(0.12 * Math.min(a, b), 0.0015, 0.006);
    const n = Math.max(1, Math.round(slots));
    const sw = (a - 2 * m) / (2 * n - 1);
    if (sw < 0.0012) return null;
    const tt = Math.max(t ?? 0, 2.5 * this.proud), dp = R5(Math.max(this.proud, 0.45 * tt));
    const insets = Array.from({ length: n }, (_, i) => ({ face, rect: [m + 2 * i * sw, m, sw, b - 2 * m], depth: dp }));
    return this.plate(name, { face, c, size, t: tt, kind, insets, range });
  }
  /**
   * Fasteners (small tier): round heads on a face at points, only as dense as the language's small detail
   * allows; each claims its footprint (heads that would land on another detail are left out).
   */
  fasteners(name, { face, points, r = 0.003, t = 0.0015, kind = 'detail', sides = 12, all = false, tier = 'small' }) {
    const keepN = this.density('small', 1);
    const keep = all || keepN >= 2 ? points : keepN === 1 ? points.filter((_, i) => i % 2 === 0) : [];
    const ax = { top: 'y', bottom: '-y', front: 'z', back: '-z', left: '-x', right: 'x' }[face];
    const [A] = FACE_AXIS[face];
    const out = [];
    let i = 0;
    for (let p of keep) {
      // a head that lands in a shell seam (the bevelled groove between two lofts) moves along z off it, or goes
      const alongZ = face === 'left' || face === 'right' || face === 'top';
      if (alongZ && this.onSeam(p[2], r)) { const q = [1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6].map((k) => p[2] + k * 0.002).find((z) => !this.onSeam(z, r)); if (q === undefined || !all) { if (q === undefined) { this.stats.skipped++; continue; } } p = [p[0], p[1], q]; this.stats.moved++; }
      const u = face === 'left' || face === 'right' ? p[2] : p[0], v = face === 'top' || face === 'bottom' ? p[2] : p[1];
      if (this.overlaps(face, p[A], [u - r, v - r, u + r, v + r]).length) { this.stats.skipped++; continue; }
      this.claim(face, p[A], [u - r, v - r, u + r, v + r], p[A]);
      out.push(this.round(all && points.length === 1 ? name : `${name}_${++i}`, { from: p, axis: ax, r, len: Math.max(t, this.proud), kind, tier, sides }));
    }
    return out;
  }
  /** A row of fasteners along a panel edge from p0 to p1 (count heads, inset from the ends). */
  fastenerRow(name, { face, from, to, count = 3, r = 0.0028, t = 0.0015 }) {
    const n = Math.max(1, Math.round(count * Math.max(0.5, this.L.detail.small) / 2));
    const pts = Array.from({ length: n }, (_, i) => { const k = n === 1 ? 0.5 : (i + 0.5) / n; return from.map((v, j) => v + (to[j] - v) * k); });
    // the whole row free (no seam, no claim in the way): ONE part, an array of n heads (one name to edit or
    // recolour); otherwise head by head (each moved off a seam or left out on its own)
    const keep = this.density('small', 1) >= 2 ? pts : null;
    if (keep && n >= 2) {
      const [A] = FACE_AXIS[face], alongZ = face === 'left' || face === 'right' || face === 'top';
      const fp = (p) => { const u = face === 'left' || face === 'right' ? p[2] : p[0], v = face === 'top' || face === 'bottom' ? p[2] : p[1]; return [u - r, v - r, u + r, v + r]; };
      if (pts.every((p) => !(alongZ && this.onSeam(p[2], r)) && !this.overlaps(face, p[A], fp(p)).length)) {
        for (const p of pts) this.claim(face, p[A], fp(p), p[A]);
        const ax = { top: 'y', bottom: '-y', front: 'z', back: '-z', left: '-x', right: 'x' }[face];
        const nm = this.round(name, { from: pts[0], axis: ax, r, len: Math.max(t, this.proud), kind: 'detail', tier: 'small', sides: 12 });
        const P = this.parts[this.parts.length - 1];
        P.array = { count: n, step: [0, 1, 2].map((k) => R5(pts[1][k] - pts[0][k])) };
        return [nm];
      }
    }
    return this.fasteners(name, { face, points: pts, r, t });
  }
  /**
   * Ribs or vent slats (small tier) on a side face (left/right) or the top: count bars across z0..z1 at
   * height y (bottom) with height h; density from the language. Ribs that land on a claim are left out.
   */
  ribs(name, { face, x = 0, y = 0, z0, z1, h, count, t = 0.0025, kind = 'detail' }) {
    const n = Math.max(0, Math.round(count * Math.max(0.5, this.L.detail.small) / 2));
    if (n < 1) return [];
    t = Math.max(t, this.proud);
    const out = [], step = (z1 - z0) / n, bw = Math.max(0.002, 0.45 * step);
    for (let i = 0; i < n; i++) {
      const zc = z0 + step * (i + 0.5);
      if (face === 'top') {
        if (this.overlaps('top', y, [x - h / 2, zc - bw / 2, x + h / 2, zc + bw / 2]).length) { this.stats.skipped++; continue; }
        this.claim('top', y, [x - h / 2, zc - bw / 2, x + h / 2, zc + bw / 2], y + t);
        out.push(this.push({ type: 'box', name: `${name}_${i + 1}`, w: h, h: t, d: bw, at: [x, y, zc], bevel: this.bevel(Math.min(t, bw), 'small'), ...this.paint(kind) }, 'small'));
      } else {
        const s = face === 'right' ? 1 : -1;
        if (this.onSeam(zc, bw / 2) || this.overlaps(face, x, [zc - bw / 2, y, zc + bw / 2, y + h]).length) { this.stats.skipped++; continue; }
        this.claim(face, x, [zc - bw / 2, y, zc + bw / 2, y + h], x + s * t);
        out.push(this.push({ type: 'box', name: `${name}_${i + 1}`, w: t, h, d: bw, at: [x + s * t / 2, y, zc], bevel: this.bevel(Math.min(t, bw), 'small'), ...this.paint(kind) }, 'small'));
      }
    }
    return out;
  }
  /**
   * A cable or hose: a swept round section from a to b (each with the outward normal of its surface, so
   * the ends meet the surfaces square), sagging by sag (m). r: radius.
   */
  cable(name, { a, na, b, nb, r = 0.003, sag = 0.01, kind = 'recess' }) {
    const e = Math.max(8 * r, 0.015); // bends wider than the section: the tube never folds into itself
    const p1 = a.map((v, k) => v + na[k] * e), p2 = b.map((v, k) => v + nb[k] * e);
    const span = Math.hypot(p1[0] - p2[0], p1[1] - p2[1], p1[2] - p2[2]);
    if (span < 4 * e) { this.stats.skipped++; return null; } // too short to bend cleanly
    sag = Math.min(sag, 0.3 * span); // a loose loop, never a kink
    const mid = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2 - sag, (p1[2] + p2[2]) / 2];
    const path = [a, p1, mid, p2, b];
    return this.push({ type: 'tube', name, path, curve: 'catmull', r, sides: Math.max(14, this.L.sides), segments: 28, ...this.paint(kind) }, 'small');
  }
  /** Length (m) a join of this section takes along its axis: leave this gap between the two forms. */
  joinGap(size) { return joinGapFor(this.L, size); }
  /**
   * A join between two forms in the language's way, at a point on an axis (y: up, z: forward), for a joint
   * section size [w, d] (y) or [w, h] (z), filling the join gap:
   *   blended  a flared collar (the section grows toward the body: a fillet in a few facets);
   *   stepped  a thin collar plate wider than the section;
   *   clamped  a band around the joint.
   */
  join(name, { at, axis = 'y', size, oval = false, flat = true }) {
    const how = this.L.join;
    this.stats.joins[how] = (this.stats.joins[how] || 0) + 1;
    const [a, b] = size, l = this.joinGap(size);
    if (how === 'blended') {
      if (axis === 'y') return [this.oval(name, { at: [at[0], at[1], at[2]], w: a, d: b, h: l, scale: flat ? 1.16 : 1, kind: 'shell', tier: 'medium', r: oval ? 0.48 : 0.3 })];
      return [this.oval(name, { at, w: a, d: b, h: l, scale: 1.16, kind: 'shell', tier: 'medium' })];
    }
    const t = how === 'clamped' ? Math.max(0.004, 0.12 * Math.min(a, b)) : Math.max(0.0025, 0.06 * Math.min(a, b));
    if (axis === 'y') return [this.push({ type: 'box', name, w: a + 2 * t, h: l, d: b + 2 * t, at: [at[0], at[1], at[2]], bevel: this.bevel(l, 'medium'), ...this.paint(how === 'clamped' ? 'frame' : 'trim') }, 'medium')];
    if (axis === 'z') return [this.push({ type: 'box', name, w: a + 2 * t, h: b + 2 * t, d: l, at: [at[0], at[1] - b / 2 - t, at[2]], bevel: this.bevel(l, 'medium'), ...this.paint(how === 'clamped' ? 'frame' : 'trim') }, 'medium')];
    throw new Error('join: axis y or z');
  }

  // ---------- passthrough (any art_model part) ----------
  /**
   * Any art_model part or assembly (loft, hull, ship_wing, ship_engine, ship_gear, box with insets ...):
   * the kit adds the role colour of kind (unless the part has a colour or texture), the language bevel for
   * its tier on part types that take one (unless set), resolves at:{anchor} from this kit's anchors (an
   * anchor it does not know is left to the model's ship pass) and claims nothing. -> the part name.
   */
  part(p, { kind = 'shell', tier = 'medium', thin = null } = {}) {
    if (!p || typeof p !== 'object' || typeof p.type !== 'string') throw new Error('form kit part: needs {type, ...} (an art_model part)');
    const q = { ...p, name: p.name ?? p.type };
    if (q.at && !Array.isArray(q.at)) { const r = this.at(q.at); if (r) q.at = r; }
    if (q.color === undefined && q.texture === undefined && q.faces === undefined) Object.assign(q, this.paint(kind));
    else if (q.material === undefined) q.material = this.paint(kind).material;
    const BEVELLED = new Set(['box', 'cylinder', 'cone', 'prism', 'shape', 'wing_panel']);
    if (q.bevel === undefined && BEVELLED.has(q.type) && !(q.type === 'shape' && q.sections)) {
      const t = thin ?? Math.min(...['w', 'h', 'd', 'r'].map((k) => (typeof q[k] === 'number' ? (k === 'r' ? 2 * q[k] : q[k]) : Infinity)));
      if (Number.isFinite(t)) q.bevel = this.bevel(t, tier);
    }
    return this.push(q, tier);
  }
  /**
   * A one-piece turned head along +z from `from`: profile [[r, along], ..] (metres, from the axis out and back),
   * corners filleted; one part where a collar, a body and a ring would be three (a calm style counts details).
   */
  head(name, { from, profile, kind = 'trim', tier = 'large', fillet = 0.0015, axis = 'z', sides = null }) {
    // (no repeated or collinear points: a revolve refuses them)
    profile = profile.filter((p, i, A) => i === 0 || Math.hypot(p[0] - A[i - 1][0], p[1] - A[i - 1][1]) > 1e-5);
    // (sine of the turn at point i; a point on a straight line goes, a slight turn (a gentle taper) stays unrounded)
    const turn = (p, i, A) => Math.abs((p[0] - A[i - 1][0]) * (A[i + 1][1] - p[1]) - (p[1] - A[i - 1][1]) * (A[i + 1][0] - p[0])) / (Math.hypot(p[0] - A[i - 1][0], p[1] - A[i - 1][1]) * Math.hypot(A[i + 1][0] - p[0], A[i + 1][1] - p[1]) || 1);
    profile = profile.filter((p, i, A) => i === 0 || i === A.length - 1 || turn(p, i, A) > 1e-4);
    const seg = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const pts = profile.map(([r, y], i, A) => (i === 0 || i === A.length - 1 || turn([r, y], i, A) < 0.05 ? [R5(r), R5(y)] : [R5(r), R5(y), R5(Math.min(fillet, 0.3 * seg(A[i - 1], A[i]), 0.3 * seg(A[i], A[i + 1])))]));
    // axis z: along +z (rotated); axis y: up from from (a revolve's own axis)
    return this.push({ type: 'revolve', name, profile: pts, segments: sides ?? Math.max(16, this.L.sides), at: from, ...(axis === 'y' ? {} : { rotate: [90, 0, 0] }), ...this.paint(kind) }, tier);
  }
  /**
   * A bar swept along a path as ONE part (loft v2 on a spine): a carry handle with its posts, a trigger
   * guard loop, a ring of rails (closed:true). path [[x, y, z], ..] in metres; every corner is filleted with
   * radius fr (a few points, so the bar bends instead of folding); the section is a ring() of w (across
   * the path, along `side`) by h, in the language's corners. side: the world axis the section's width
   * lies along ([1,0,0] for a path in a yz plane, [0,1,0] for a path in a horizontal plane).
   */
  sweep(name, { path, w, h, side = [1, 0, 0], closed = false, fr = null, kind = 'frame', tier = 'medium' }) {
    const r = fr ?? 1.2 * Math.max(w, h);
    const pts = filletPath(path, r, closed);
    // the section: x across the path in the frame's side axis, y along the other in-plane normal (up = side)
    const ring = this.ring(h, w, -w / 2).map(([x, y]) => [x, y]);
    const part = { type: 'loft', name, spine: { points: pts.map((p) => p.map(R5)), curve: 'linear', ...(closed ? { closed: true } : {}) }, sections: [{ points: ring }], up: side, resample: false, rings: 1, ...this.paint(kind) }; // (rings: the path's own points, no more)
    const n = this.push(part, tier);
    this.anchor(`${n}.start`, path[0]); this.anchor(`${n}.end`, path[path.length - 1]);
    return n;
  }
  /**
   * A raked column as ONE part (loft v2 on a vertical spine, every section level): an oval w (x) by d (z)
   * standing on base [x, y, z], h tall, its centre moving by lean [dx, dz] at height lean_h (and straight
   * up above it: a pistol grip raked back that rises square into the body). profile [[t, scale], ..] (t 0
   * bottom .. 1 top) shapes it: a pommel flare at the bottom, a fillet flare into the body at the top.
   * The bottom is domed (a round cap of cap m), the top flat (it sits inside the form above). max_w caps
   * the width (x) of every section (a flare that must stay on the flat underside it rises into); neck
   * {from, w}: above t = from the width narrows to w (a grip rising into a round barrel: a neck the barrel's
   * curve still covers).
   */
  column(name, { base, h, w, d, lean = [0, 0], lean_h = null, profile = [[0, 1], [1, 1]], cap = 0.004, max_w = Infinity, neck = null, caps = { start: 'round', end: 'flat' }, rings = 8, ease = true, kind = 'grip', tier = 'large' }) {
    const lh = lean_h ?? h;
    // stations: the profile's, 3 more inside each of its steps (a flare eases over 4 rings, each turn small),
    // the neck's ease, and rings even ones up the lean
    const eases = ease ? profile.slice(1).flatMap(([t], i) => [1, 2, 3].map((k) => profile[i][0] + (k / 4) * (t - profile[i][0]))) : [];
    const necks = neck ? [1, 2, 3].map((k) => neck.from + (k / 4) * (1 - neck.from)) : [];
    const ts = [...new Set([0, 1, ...profile.map(([t]) => t), ...eases, ...necks, ...Array.from({ length: rings + 1 }, (_, k) => (k / Math.max(1, rings)) * Math.min(1, lh / h))].map((t) => R5(clamp(t, 0, 1))))].sort((a, b) => a - b);
    const scaleAt = (t) => { const P = profile; if (t <= P[0][0]) return P[0][1]; for (let i = 0; i + 1 < P.length; i++) if (t <= P[i + 1][0]) { const u = (t - P[i][0]) / (P[i + 1][0] - P[i][0] || 1); const e = u * u * (3 - 2 * u); return lerp(P[i][1], P[i + 1][1], e); } return P[P.length - 1][1]; };
    // the section: x along world x, y along world z (up = [0, 0, 1] on a vertical spine); offset follows the lean
    const sections = ts.map((t) => { const f = Math.min(1, (t * h) / lh), s = scaleAt(t); const u = neck ? clamp((t - neck.from) / (1 - neck.from || 1), 0, 1) : 0, wm = neck && u > 0 ? lerp(Math.max(w, max_w, w * s), neck.w, u * u * (3 - 2 * u)) : Math.max(w, max_w);
      return { at: t, shape: 'ellipse', w: R5(Math.min(w * s, wm)), h: R5(d * s), offset: [R5(-lean[0] * f), R5(lean[1] * f)] }; }); // (on a +y spine with up +z the section x is world -x)
    const n = this.push({ type: 'loft', name, spine: [base, [base[0], base[1] + h, base[2]]], up: [0, 0, 1], sections, around: this.lod >= 3 ? 12 : this.lod >= 1 ? 16 : 24, rings: 1, caps, ...(caps === 'flat' || (caps.start !== 'round' && caps.end !== 'round') ? {} : { cap_length: cap }), ...this.paint(kind) }, tier);
    this.anchor(`${n}.bottom`, base); this.anchor(`${n}.top`, [base[0] + lean[0], base[1] + h, base[2] + lean[1]]);
    return n;
  }
  /**
   * A dome (a domed cap, a lamp lens, a knob): a turned part standing on its base disc at `at`, radius r,
   * rising h along +y (h = r: a half sphere; less: a flatter cap), its rim softened. ONE part.
   */
  dome(name, { at, r, h = null, kind = 'trim', tier = 'medium', sides = null }) {
    const hh = h ?? r, n = 6, rim = Math.min(0.15 * hh, 0.1 * r);
    const prof = [[0, 0], [r, 0], [r, rim]];
    for (let k = 1; k < n; k++) { const t = (k / n) * (Math.PI / 2); prof.push([r * Math.cos(t), rim + (hh - rim) * Math.sin(t)]); }
    prof.push([0, hh]);
    return this.head(name, { from: at, axis: 'y', profile: prof, kind, tier, fillet: Math.min(0.0015, 0.3 * rim), sides });
  }
  /** Mirror a part across x = 0 (art_model mirror:"x": a copy at the mirrored position). */
  mirror(name) {
    const p = this.parts.find((q) => q.name === name);
    if (!p) throw new Error(`form kit mirror: no part "${name}"`);
    p.mirror = 'x';
    return name;
  }
  /**
   * Place the parts of a sub-assembly (another archetype built into its own kit) at a socket frame
   * {at, R (3x3)}: every part's at and rotate are composed with the frame; names get the prefix.
   */
  adopt(sub, { at, R, prefix }) {
    for (const p of sub.parts) {
      const q = { ...p, name: this.name(`${prefix}_${p.name}`) };
      if (typeof q.target === 'string') q.target = `${prefix}_${q.target}`; // a cutter of the sub cuts the sub's own part
      const a = Array.isArray(p.at) ? p.at : [0, 0, 0];
      q.at = rnd(apply(R, a).map((v, k) => v + at[k]));
      const M = mul(R, rotMatrix(p.rotate || [0, 0, 0]));
      const e = eulerOf(M);
      if (e.some((v) => Math.abs(v) > 1e-6)) q.rotate = e; else delete q.rotate;
      if (q.pivot) delete q.pivot; // sub-assemblies carry no animation pivots
      this.parts.push(q);
      this.names.add(q.name);
    }
    for (const [k, v] of Object.entries(sub.anchors)) this.anchors[`${prefix}.${k}`] = rnd(apply(R, v).map((x, i) => x + at[i]));
    for (const t of ['large', 'medium', 'small']) this.stats[t] += sub.stats[t] || 0;
  }
}
// the weapon tier (A2, formsweapon.js): cut, cutFace, rail, barrel, collar, lever, strip
Object.assign(Forms.prototype, WEAPON_FORMS);
