// The form kit (A1): what an archetype calls to turn its layout into ordinary art_model parts in the
// style language. An archetype says WHAT a form is (a housing with this side silhouette, a round
// emitter on this axis, a plate on this face, a band at this joint) and its kind (shell, grip, control,
// trim ...); the language says HOW: corner treatment, bevel, facet count, panel breaks, joins, detail
// per size tier and the surface role (hence colour) of each kind.
//
// Frame: metres, y up, +z front, x right; parts are smooth-style art_model parts (bottom-centre origins
// as in art_model). Every number is rounded to 0.01 mm so a recipe gives the same bytes on every machine.
//
// Geometry rule (so the critique passes by construction): forms touch or abut (back-to-back faces),
// never pass through each other; a sink is at most SINK (a seated join well under the prop tolerance).
import { LANGUAGES, rolePalette, ROLES } from './languages.js';
import { CLASSES } from '../model/style.js';

/** A blended join sinks one form into the other by this much (m): seated, under every class tolerance. */
export const SINK = 0.0015;
const R5 = (v) => Math.round(v * 1e5) / 1e5;
const rnd = (x) => (typeof x === 'number' ? R5(x) : Array.isArray(x) ? x.map(rnd) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, rnd(v)])) : x);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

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
  // drop repeated points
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

export class Forms {
  /**
   * lang: a LANGUAGES id; palette: {role: "#rrggbb"} (rolePalette); cls: the asset class (bevel floor).
   */
  constructor({ language, palette = null, cls = 'prop' }) {
    if (!LANGUAGES[language]) throw new Error(`unknown language "${language}"`);
    this.language = language;
    this.L = LANGUAGES[language];
    this.palette = rolePalette(palette);
    this.cls = cls;
    this.floor = (CLASSES[cls] || CLASSES.prop).bevel_width_m;
    this.parts = [];
    this.names = new Set();
    this.sockets = {};
    this.stats = { large: 0, medium: 0, small: 0, joins: {}, corners: { chamfer: 0, radius: 0 }, breaks: 0 };
  }
  /** Surface role of a kind of form (shell, lower, frame, grip, control, trim, detail, glass, light) or a role name. */
  role(kind) { return ROLES.includes(kind) ? kind : this.L.roles[kind] || 'base'; }
  /** {color, material} of a kind. */
  paint(kind) { const r = this.role(kind); return { color: this.palette[r], material: this.L.finish[r] }; }
  /** Bevel of a part whose thinnest side is thin (m): the language's character, at least the class floor. */
  bevel(thin) {
    const w = Math.min(Math.max(this.floor * 0.75, this.L.bevel.rel * thin), 0.3 * thin, 0.02);
    return { width: R5(w), segments: Math.max(1, Math.min(this.L.bevel.segments, Math.floor(w / 0.00035))) };
  }
  /** Detail count for a size tier: base x the language density (0..3), at least 0. */
  density(tier, base = 1) { return Math.max(0, Math.round(base * (this.L.detail[tier] ?? 1))); }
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
  socket(name, at, look = [0, 0, -1], part = undefined) { this.sockets[name] = rnd({ ...(part ? { part } : {}), at, look }); }

  /** Language corners on a [z, y] polygon -> shape points ([a, b, r] | [a, b]). */
  points(poly, bevelW = 0) {
    poly = dropCollinear(poly);
    const { min, max } = polyBounds(poly);
    const short = Math.min(max[0] - min[0], max[1] - min[1]);
    // soft corners are wide enough for the part's cap bevel (the builder clamps a bevel to ~0.45 x the smallest corner)
    const soft0 = Math.max(this.floor, 0.012 * short), soft = R5(Math.max(soft0, Math.min(bevelW / 0.42, 0.06 * short)));
    // merge corners closer than two soft radii (a clip next to a corner leaves a sliver edge whose arcs
    // would be clamped to nothing: razor edges)
    const minEdge = 2.5 * soft0;
    for (let i = 0; poly.length > 3 && i < poly.length; i++) {
      const a = poly[i].p, b = poly[(i + 1) % poly.length].p;
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) >= minEdge) continue;
      const drop = poly[i].k === 'soft' ? i : (i + 1) % poly.length; // keep the designed corner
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
      if (this.L.corner.kind === 'radius') {
        const A = poly[(i + n - 1) % n].p, B = poly[(i + 1) % n].p, room = 0.3 * Math.min(Math.hypot(A[0] - P[0], A[1] - P[1]), Math.hypot(B[0] - P[0], B[1] - P[1]));
        out.push([P[0], P[1], { r: R5(Math.max(Math.min(size, room), Math.min(soft, room))) }]); this.stats.corners.radius++; continue; }
      // a chamfer as two soft corners (a flat cut whose own edges are rounded: no razor edge)
      const A = poly[(i + n - 1) % n].p, B = poly[(i + 1) % n].p;
      const la = Math.hypot(A[0] - P[0], A[1] - P[1]), lb = Math.hypot(B[0] - P[0], B[1] - P[1]);
      const c = Math.min(size, 0.42 * la, 0.42 * lb);
      if (c < 3 * soft) { out.push([P[0], P[1], { r: soft }]); continue; }
      out.push([P[0] + (A[0] - P[0]) / la * c, P[1] + (A[1] - P[1]) / la * c, { r: soft }]);
      out.push([P[0] + (B[0] - P[0]) / lb * c, P[1] + (B[1] - P[1]) / lb * c, { r: soft }]);
      this.stats.corners.chamfer++;
    }
    return out;
  }
  /** One profile piece as a shape part (plane zy, thickness w across x). */
  piece(name, poly, { w, x = 0, kind = 'shell', tier = 'large', extra = {} }) {
    const b = polyBounds(poly);
    const thin = Math.min(w, b.max[0] - b.min[0], b.max[1] - b.min[1]);
    const bevel = this.bevel(thin);
    return this.push({ type: 'shape', name, plane: 'zy', points: this.points(poly, bevel.width), d: w, at: [x, 0, 0], bevel, ...this.paint(kind), ...extra }, tier);
  }

  /**
   * A housing: a side silhouette (poly: [[z, y] | {p:[z,y], k:"sharp"|"soft"|"lang", size?}], clockwise
   * or not) extruded w across x, broken into panels the language's way:
   *   clamshell: upper shell (kind) over a lower shell (kind "lower") split at split_y (default 42 % up);
   *   segments: cut along z every panels.every x the length, a band (kind "frame") in each gap;
   *   none: one piece (+ a thin accent stripe along the side when stripe:true).
   * Returns {names, poly, bounds, top(z), bottom(z)} for placing other forms.
   */
  housing(name, { poly, w, x = 0, kind = 'shell', split = null, split_y = null, stripe = false, breaks = null, keep = [] }) {
    const P = poly.map((q) => (Array.isArray(q) ? { p: [q[0], q[1]], k: 'lang' } : { k: 'lang', ...q }));
    const b = polyBounds(P), len = b.max[0] - b.min[0], hgt = b.max[1] - b.min[1];
    const mode = split ?? this.L.panels.split;
    const names = [];
    if (mode === 'clamshell') {
      const ys = split_y ?? b.min[1] + 0.42 * hgt;
      const up = clipPoly(P, 1, ys, 1), lo = clipPoly(P, 1, ys, -1);
      if (up.length >= 3 && lo.length >= 3) {
        names.push(this.piece(name, up, { w, x, kind }));
        names.push(this.piece(`${name}_lower`, lo, { w, x, kind: 'lower' }));
        this.stats.breaks++;
      } else names.push(this.piece(name, P, { w, x, kind }));
    } else if (mode === 'segments') {
      const n = Math.max(1, Math.round(1 / this.L.panels.every));
      const gap = clamp(0.06 * len, 0.006, 0.05);
      // bands keep out of the z ranges where other forms meet the housing (keep), shifted to the nearer edge
      const free = (z) => keep.every(([a, c]) => z + gap < a || z - gap > c);
      const cuts = [];
      for (const z of breaks ?? Array.from({ length: n - 1 }, (_, i) => b.min[0] + len * (i + 1) / n)) {
        let best = null;
        for (let k = 0; k <= 200; k++) for (const s of [1, -1]) { const zz = z + s * k * len / 400; if (best === null && zz > b.min[0] + 0.12 * len && zz < b.max[0] - 0.12 * len && free(zz) && cuts.every((q) => Math.abs(q - zz) > 3 * gap)) best = zz; }
        if (best !== null) cuts.push(best);
      }
      cuts.sort((p, q) => p - q);
      let rest = P, k = 0;
      for (const zc of cuts) {
        const before = clipPoly(rest, 0, zc - gap / 2, -1);
        const s = sliceY(P, zc);
        if (before.length >= 3) names.push(this.piece(k ? `${name}_${k + 1}` : name, before, { w, x, kind }));
        if (s) {
          const t = Math.max(0.002, 0.08 * Math.min(w, s[1] - s[0]));
          names.push(this.push({ type: 'box', name: `${name}_band${k + 1}`, w: w + 2 * t, h: s[1] - s[0] + 2 * t, d: gap, at: [x, s[0] - t, zc], bevel: this.bevel(gap), ...this.paint('frame') }, 'large'));
          this.stats.breaks++;
        }
        rest = clipPoly(rest, 0, zc + gap / 2, 1);
        k++;
      }
      if (rest.length >= 3) names.push(this.piece(k ? `${name}_${k + 1}` : name, rest, { w, x, kind }));
      this.stats.joins.clamped = (this.stats.joins.clamped || 0) + cuts.length;
    } else {
      names.push(this.piece(name, P, { w, x, kind }));
      if (stripe) {
        const zs = [b.min[0] + 0.12 * len, b.max[0] - 0.3 * len];
        const s0 = sliceY(P, zs[0]), s1 = sliceY(P, zs[1]);
        if (s0 && s1) {
          const yc = Math.max(s0[0], s1[0]) + 0.16 * hgt; // low on the flank, under vents and screens
          const sh = Math.max(0.003, 0.08 * hgt);
          for (const side of [-1, 1]) names.push(this.push({ type: 'box', name: `${name}_stripe_${side < 0 ? 'l' : 'r'}`, w: 0.002, h: sh, d: zs[1] - zs[0], at: [x + side * (w / 2 + 0.001), yc - sh / 2, (zs[0] + zs[1]) / 2], bevel: { width: 0.0007, segments: 1 }, ...this.paint('trim') }, 'medium'));
        }
      }
    }
    return { names, poly: P, bounds: b, top: (z) => sliceY(P, z)?.[1] ?? null, bottom: (z) => sliceY(P, z)?.[0] ?? null };
  }

  /** A box form: w (x), h (y), d (z) with its bottom centre at at. kind sets the role; tier the detail tier. */
  block(name, { w, h, d, at, kind = 'shell', tier = 'medium', rotate = null, taper = null, pivot = null }) {
    const part = { type: 'box', name, w, h, d, at, bevel: this.bevel(Math.min(w, h, d)), ...this.paint(kind) };
    if (rotate) part.rotate = rotate;
    if (taper !== null && taper !== 1) part.taper = taper;
    if (pivot) part.pivot = pivot;
    return this.push(part, tier);
  }
  /**
   * A round form along an axis: from = the centre of its base, axis "x" | "y" | "z" | "-z" ..., length len,
   * radius r (r_top for a frustum). Facets from the language (angular 8, rounded 20).
   */
  round(name, { from, axis = 'z', r, len, r_top = null, kind = 'trim', tier = 'medium', sides = null }) {
    const rot = { y: null, '-y': [180, 0, 0], z: [90, 0, 0], '-z': [-90, 0, 0], x: [0, 0, -90], '-x': [0, 0, 90] }[axis];
    if (rot === undefined) throw new Error(`round: axis must be x|y|z|-x|-y|-z (got ${axis})`);
    const seg = sides ?? this.L.sides;
    const part = { type: 'cylinder', name, r, h: len, at: from, segments: seg, bevel: this.bevel(Math.min(2 * r, r_top === null ? Infinity : 2 * r_top + 0.25 * r, len)), ...this.paint(kind) };
    if (r_top !== null && r_top !== r) { part.r_bottom = r; part.r_top = r_top; delete part.r; }
    if (rot) part.rotate = rot;
    return this.push(part, tier);
  }
  /**
   * A thin plate lying on a face: face "top" (normal +y) | "back" (-z) | "front" (+z) | "left" (-x) | "right" (+x);
   * c = the point on the face where the plate's centre sits; size [a, b] across the face; t = thickness
   * (out of the face). Screens, labels, access panels.
   */
  plate(name, { face, c, size, t, kind = 'detail', tier = 'medium', tilt = 0 }) {
    const [a, b] = size;
    let part;
    if (face === 'top') part = { type: 'box', w: a, h: t, d: b, at: [c[0], c[1], c[2]] };
    else if (face === 'bottom') part = { type: 'box', w: a, h: t, d: b, at: [c[0], c[1] - t, c[2]] };
    else if (face === 'back' || face === 'front') {
      const s = face === 'front' ? 1 : -1;
      part = { type: 'box', w: a, h: b, d: t, at: [c[0], c[1] - b / 2, c[2] + s * t / 2] };
    } else if (face === 'left' || face === 'right') {
      const s = face === 'right' ? 1 : -1;
      part = { type: 'box', w: t, h: b, d: a, at: [c[0] + s * t / 2, c[1] - b / 2, c[2]] };
    } else throw new Error(`plate: face must be top|bottom|front|back|left|right (got ${face})`);
    if (tilt) part.rotate = [tilt, 0, 0];
    return this.push({ name, ...part, bevel: this.bevel(Math.min(a, b, t)), ...this.paint(kind) }, tier);
  }
  /**
   * Fasteners (small tier): little round heads on a face at points, only when the language's small detail
   * density allows (count scaled by it). face as in plate. Returns the names (maybe none).
   */
  fasteners(name, { face, points, r = 0.003, t = 0.0015 }) {
    const keep = this.density('small', 1) >= 2 ? points : this.density('small', 1) === 1 ? points.filter((_, i) => i % 2 === 0) : [];
    const ax = { top: 'y', bottom: '-y', front: 'z', back: '-z', left: '-x', right: 'x' }[face];
    return keep.map((p, i) => this.round(`${name}_${i + 1}`, { from: p, axis: ax, r, len: t, kind: 'detail', tier: 'small', sides: 8 }));
  }
  /**
   * Ribs or vent slats (small tier) on a side face (left/right) or the top: count bars across rect
   * {a0, a1 (along z), b0, b1 (along y or x)}; density from the language.
   */
  ribs(name, { face, x = 0, y = 0, z0, z1, h, count, t = 0.0025, kind = 'detail' }) {
    const n = Math.max(0, Math.round(count * Math.max(0.5, this.L.detail.small) / 2));
    if (n < 1) return [];
    const out = [], step = (z1 - z0) / n, bw = Math.max(0.002, 0.45 * step);
    for (let i = 0; i < n; i++) {
      const zc = z0 + step * (i + 0.5);
      if (face === 'top') out.push(this.push({ type: 'box', name: `${name}_${i + 1}`, w: h, h: t, d: bw, at: [x, y, zc], bevel: this.bevel(Math.min(t, bw)), ...this.paint(kind) }, 'small'));
      else { const s = face === 'right' ? 1 : -1; out.push(this.push({ type: 'box', name: `${name}_${i + 1}`, w: t, h, d: bw, at: [x + s * t / 2, y, zc], bevel: this.bevel(Math.min(t, bw)), ...this.paint(kind) }, 'small')); }
    }
    return out;
  }
  /**
   * A join between two forms in the language's way, around a point on an axis:
   * blended -> nothing (the forms sink SINK into each other); stepped -> a thin collar plate;
   * clamped -> a band. size = [w, h] of the joint section (across the axis). Returns the names.
   */
  /** Length (m) a join of this section takes along its axis (0 when blended): leave this gap between the two forms. */
  joinGap(size) {
    const how = this.L.join, m = Math.min(size[0], size[1]);
    return how === 'blended' ? 0 : R5(how === 'clamped' ? Math.max(0.006, 0.35 * m) : Math.max(0.003, 0.12 * m));
  }
  join(name, { at, axis = 'y', size }) {
    const how = this.L.join;
    this.stats.joins[how] = (this.stats.joins[how] || 0) + 1;
    if (how === 'blended') return [];
    const [a, b] = size, t = how === 'clamped' ? Math.max(0.004, 0.12 * Math.min(a, b)) : Math.max(0.0025, 0.06 * Math.min(a, b));
    const l = this.joinGap(size);
    if (axis === 'y') return [this.push({ type: 'box', name, w: a + 2 * t, h: l, d: b + 2 * t, at: [at[0], at[1], at[2]], bevel: this.bevel(l), ...this.paint(how === 'clamped' ? 'frame' : 'trim') }, 'medium')];
    if (axis === 'z') return [this.push({ type: 'box', name, w: a + 2 * t, h: b + 2 * t, d: l, at: [at[0], at[1] - b / 2 - t, at[2]], bevel: this.bevel(l), ...this.paint(how === 'clamped' ? 'frame' : 'trim') }, 'medium')];
    throw new Error('join: axis y or z');
  }
}
