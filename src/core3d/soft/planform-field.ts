// The planform body's surface as two heights over its plan: at every point (x, z) inside the plan
// outline a top and a bottom height. Span stations (at stated distances x from the centre plane)
// each give a lengthwise profile: its middle line and half thickness at every z, from a side-view
// outline (the upper and lower line of what lies at that span) or a designed wing section over the
// plan's chords at that x. Between stations the middle and the half thickness are blended across
// the span by a cubic with stated tangents (smooth: monotone, no overshoot; flat: level across the
// station; crease: a kink). Outside a profile's length the profile is closed (no thickness, the
// middle held at its end). Near the plan's edge the thickness closes by the stated edge section
// (sharp, round, blunt with a wall, or cut: full thickness, a flat face). The front and rear views
// give the upper and lower envelope across the span; the body is mapped onto it per x (droop and
// thickness). Ridges and grooves along crease lines, raised spines and steps are added last.
// Axes: metres, Y up, the craft faces +Z, its left is +X. Only x >= 0 is described (mirrored).

export type V2 = [number, number];

/** Edge section: how the thickness closes at the plan's edge. */
export interface EdgeSection {
  /** sharp: a wedge; round: an elliptic nose; blunt: a wall of `wall` of the thickness, rounded above it; cut: full thickness, a flat face; designed: a box corner (see `design`). */
  kind?: "sharp" | "round" | "blunt" | "cut" | "designed";
  /** The distance in from the edge over which it closes, metres (default 0.25). */
  r?: number;
  /** blunt: the share of the local thickness kept as a wall at the edge (default 0.4). */
  wall?: number;
  /** designed: the section across the edge (a pod's side): shoulder, corners, side. */
  design?: DesignEdge | null;
}

/**
 * A designed edge: the top closes over `r` (the corner above the shoulder, superellipse `n`),
 * the bottom over `r_bottom` (`n_bottom`), meeting at the shoulder (0 bottom, 1 top) in a flat
 * side `side` high (shares of the local height).
 */
export interface DesignEdge {
  shoulder: number;
  n: number;
  n_bottom: number;
  side: number;
  /** Corner widths in from the edge, metres (the edge's `r` is the larger). */
  r_top: number;
  r_bottom: number;
}

/** A span station's lengthwise profile, ready to evaluate: middle and half thickness at z. */
export interface StationProfile {
  name: string;
  x: number;
  tangent: "smooth" | "flat" | "crease";
  /** Weight of the front/rear envelope at this station (0 holds the profile as it is). */
  views: number;
  /** null outside its length. */
  at(z: number): { m: number; h: number } | null;
  /** z range where the profile is defined. */
  z0: number;
  z1: number;
  /** Profile top and bottom lines (for the reply): only for outline profiles. */
  kind: "outline" | "wing";
}

export interface FeatureLine {
  name: string;
  pts: V2[];
}

export interface Ridge extends FeatureLine {
  /** Height added on top along the line (negative: a groove), metres. */
  rise: number;
  width: number;
  surface: "top" | "bottom";
}

export interface SpineBand extends FeatureLine {
  /** Half width of the flat top, metres. */
  width: number;
  /** Width of each sloping flank, metres. */
  flank: number;
  /** Absolute top height at z (from a side outline), or null when `height` is above the surface. */
  topAt: ((z: number) => number | null) | null;
  height: number;
}

export interface StepLine extends FeatureLine {
  height: number;
  /** +1: the raised side is to the left of the line's direction (seen from above, +x right... see sideOf); -1 the other. */
  side: 1 | -1;
  width: number;
  /**
   * A character line: the raised side falls back to the skin over this distance beyond the step
   * (and past the line's ends), so the step stays local; unset: the whole side is raised.
   */
  fade?: number;
}

const smooth = (t: number) => {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
};

/** Distance across a polyline and how far past its ends a point lies (0 alongside it). */
function across(p: V2, pts: V2[]): { d: number; beyond: number } {
  let best = Infinity;
  let out = Infinity;
  let beyond = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const L = Math.hypot(dx, dz) || 1e-12;
    const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (L * L);
    const d = segDist(p, a, b);
    if (d < best) {
      best = d;
      const perp = Math.abs(dx * (p[1] - a[1]) - dz * (p[0] - a[0])) / L;
      const past = (i === 0 && t < 0) || (i === pts.length - 2 && t > 1);
      beyond = past ? Math.sqrt(Math.max(0, d * d - perp * perp)) : 0;
      out = past ? perp : d;
    }
  }
  return { d: out, beyond };
}

/** The end of a polyline nearer to p. */
function nearestEnd(p: V2, pts: V2[]): V2 {
  const a = pts[0];
  const b = pts[pts.length - 1];
  return Math.hypot(p[0] - a[0], p[1] - a[1]) <=
    Math.hypot(p[0] - b[0], p[1] - b[1])
    ? a
    : b;
}

/** A hollow (depth > 0) or raised panel (depth < 0) inside a closed plan loop. */
export interface Hollow {
  name: string;
  loop: V2[];
  /** Into the skin, metres (negative: stands out). */
  depth: number;
  /** The rim falls over this distance in from the loop. */
  width: number;
  /** A crease at the loop and the floor's edge (else smooth at both). */
  hard: boolean;
  surface: "top" | "bottom";
  /** Per loop segment: it lies on the centre line (no rim there; the mirror carries the shape on). */
  centre?: boolean[];
}

function inLoop(q: V2, p: V2[]): boolean {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const A = p[i];
    const B = p[j];
    if (A[1] > q[1] !== B[1] > q[1]) {
      const x = A[0] + ((q[1] - A[1]) * (B[0] - A[0])) / (B[1] - A[1]);
      if (x > q[0]) c = !c;
    }
  }
  return c;
}

export interface BorderSeg {
  a: V2;
  b: V2;
  edge: Required<EdgeSection>;
  /** The cut's name for a cut stretch. */
  cut?: string;
}

export interface Agreement {
  xs: number[];
  /** Per x: scale of the thickness and the lower line to map onto (null: no target). */
  s: number[];
  lb: number[];
  lt: number[];
  w: number[];
}

/** How far inside a cut end its section is taken, metres. */
const CUT_HOLD = 0.04;

const DEFAULT_EDGE: Required<EdgeSection> = {
  kind: "round",
  r: 0.25,
  wall: 0.4,
  design: null,
};

export function edgeOf(
  e: EdgeSection | undefined,
  base = DEFAULT_EDGE,
): Required<EdgeSection> {
  const kind = e?.kind ?? base.kind;
  return {
    kind,
    r: Math.max(1e-3, e?.r ?? base.r),
    wall: Math.min(1, Math.max(0, e?.wall ?? base.wall)),
    design: kind === "designed" ? (e?.design ?? base.design ?? null) : null,
  };
}

/** Superellipse quadrant: 0 at t 0, 1 at t 1, vertical start (n 2 a circle, larger squarer). */
function quadrant(t: number, n: number): number {
  const u = Math.min(1, Math.max(0, t));
  return Math.pow(Math.max(0, 1 - Math.pow(1 - u, n)), 1 / n);
}

/**
 * Top and bottom at distance d in from a designed edge, from the unclosed top and bottom. `wall`
 * (a fraction of each corner's width): the corner is taken no nearer the edge than that, so the
 * side stands as a wall up to where the corner turns (a faceted build: the near-vertical start of
 * a square corner is the side, not a strip of thin panels).
 */
export function closeDesigned(
  top: number,
  bot: number,
  d: number,
  g: DesignEdge,
  wall = 0,
): { top: number; bot: number } {
  const H = Math.max(0, top - bot);
  const side = Math.min(g.side, 2 * Math.min(g.shoulder, 1 - g.shoulder));
  const hi = bot + H * (g.shoulder + side / 2);
  const lo = bot + H * (g.shoulder - side / 2);
  return {
    top: hi + (top - hi) * quadrant(Math.max(d / g.r_top, wall), g.n),
    bot: lo - (lo - bot) * quadrant(Math.max(d / g.r_bottom, wall), g.n_bottom),
  };
}

/** Distance from p to segment ab. */
export function segDist(p: V2, a: V2, b: V2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const L = dx * dx + dz * dz;
  let t = L > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
}

/** Distance to a polyline and the signed side (+1 left of its direction in (x, z)). */
export function lineDist(p: V2, pts: V2[]): { d: number; side: number } {
  let best = Infinity;
  let side = 1;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const d = segDist(p, a, b);
    if (d < best) {
      best = d;
      const c = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
      side = c >= 0 ? 1 : -1;
    }
  }
  return { d: best, side };
}

function edgeFactor(d: number, e: Required<EdgeSection>): number {
  if (e.kind === "cut") return 1;
  const t = Math.min(1, d / e.r);
  if (t >= 1) return 1;
  if (e.kind === "sharp") return t * (2 - t);
  const ell = Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t)));
  if (e.kind === "round" || e.kind === "designed") return ell;
  return e.wall + (1 - e.wall) * ell;
}

/** Hermite blend of station values at x with each station's tangent rule. */
export function spanBlend(
  xs: number[],
  vs: number[],
  tang: StationProfile["tangent"][],
  x: number,
): number {
  const n = xs.length;
  if (n === 1 || x <= xs[0]) return vs[0];
  if (x >= xs[n - 1]) return vs[n - 1];
  let i = 0;
  while (i < n - 2 && x > xs[i + 1]) i++;
  const sec = (k: number) =>
    (vs[k + 1] - vs[k]) / Math.max(1e-9, xs[k + 1] - xs[k]);
  // slope on the right of station k (out) and on its left (in)
  const slope = (k: number, out: boolean): number => {
    if (tang[k] === "flat") return 0;
    const L = k > 0 ? sec(k - 1) : null;
    const R = k < n - 1 ? sec(k) : null;
    if (tang[k] === "crease") return (out ? R : L) ?? (out ? L : R) ?? 0;
    if (L === null) return R ?? 0;
    if (R === null) return L;
    if (L * R <= 0) return 0;
    const h0 = xs[k] - xs[k - 1];
    const h1 = xs[k + 1] - xs[k];
    const w1 = 2 * h1 + h0;
    const w2 = h1 + 2 * h0;
    return (w1 + w2) / (w1 / L + w2 / R);
  };
  const h = xs[i + 1] - xs[i];
  const t = (x - xs[i]) / h;
  const m0 = slope(i, true) * h;
  const m1 = slope(i + 1, false) * h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * vs[i] +
    (t3 - 2 * t2 + t) * m0 +
    (-2 * t3 + 3 * t2) * vs[i + 1] +
    (t3 - t2) * m1
  );
}

/** Symmetric NACA four-digit thickness, scaled to 1 at its thickest. */
export function wingThickness(u: number): number {
  const v = Math.max(0, Math.min(1, u));
  const y =
    0.2969 * Math.sqrt(v) -
    0.126 * v -
    0.3516 * v * v +
    0.2843 * v ** 3 -
    0.1036 * v ** 4;
  return Math.max(0, y / 0.15);
}

export class PlanField {
  stations: StationProfile[];
  border: BorderSeg[];
  ridges: Ridge[] = [];
  spines: SpineBand[] = [];
  steps: StepLine[] = [];
  hollows: Hollow[] = [];
  agree: Agreement | null = null;
  /** The border runs counter-clockwise (inside on the left); null: the thicker side is inside. */
  ccw: boolean | null = true;
  /** Least half thickness inside the plan, metres. */
  hMin = 0.004;
  /** Designed edges: the corner taken no nearer than this fraction of its width (see closeDesigned). */
  designWall = 0;
  private xs: number[];
  private tang: StationProfile["tangent"][];

  constructor(stations: StationProfile[], border: BorderSeg[]) {
    this.stations = [...stations].sort((a, b) => a.x - b.x);
    this.border = border;
    this.xs = this.stations.map((s) => s.x);
    this.tang = this.stations.map((s) => s.tangent);
  }

  /** Middle and half thickness from the stations alone (before the views and the edge). */
  raw(x: number, z: number): { m: number; h: number } {
    const ms: number[] = [];
    const hs: number[] = [];
    for (const s of this.stations) {
      const v = s.at(z);
      if (v) {
        ms.push(v.m);
        hs.push(v.h);
      } else {
        // closed outside its length: no thickness, the middle at its nearer end
        const e = s.at(z < s.z0 ? s.z0 : s.z1);
        ms.push(e ? e.m : 0);
        hs.push(0);
      }
    }
    return {
      m: spanBlend(this.xs, ms, this.tang, x),
      h: Math.max(0, spanBlend(this.xs, hs, this.tang, x)),
    };
  }

  /** The front/rear mapping at x: y -> y + w ((lt + (y - lb) s) - y). */
  private mapAt(
    x: number,
  ): { s: number; lb: number; lt: number; w: number } | null {
    const a = this.agree;
    if (!a) return null;
    const n = a.xs.length;
    if (x <= a.xs[0]) return { s: a.s[0], lb: a.lb[0], lt: a.lt[0], w: a.w[0] };
    if (x >= a.xs[n - 1])
      return { s: a.s[n - 1], lb: a.lb[n - 1], lt: a.lt[n - 1], w: a.w[n - 1] };
    const step = a.xs[1] - a.xs[0];
    const k = Math.min(n - 2, Math.floor((x - a.xs[0]) / step));
    const t = (x - a.xs[k]) / step;
    const l = (u: number[]) => u[k] + (u[k + 1] - u[k]) * t;
    return { s: l(a.s), lb: l(a.lb), lt: l(a.lt), w: l(a.w) };
  }

  /** Middle and half thickness after the front/rear envelope. */
  mapped(x: number, z: number): { m: number; h: number } {
    const r = this.raw(x, z);
    const g = this.mapAt(x);
    if (!g || g.w <= 0) return r;
    const m = r.m + g.w * (g.lt + (r.m - g.lb) * g.s - r.m);
    const h = r.h * (1 + g.w * (g.s - 1));
    return { m, h: Math.max(0, h) };
  }

  /** Distance to the plan's edge (centre line excluded) and the edge factor there. */
  edge(x: number, z: number): { d: number; e: number; cut?: string } {
    const p: V2 = [x, z];
    let e = 1;
    let dMin = Infinity;
    let cut: string | undefined;
    for (const s of this.border) {
      const d = segDist(p, s.a, s.b);
      if (d < dMin) {
        dMin = d;
        cut = s.cut;
      }
      if (d < s.edge.r) e = Math.min(e, edgeFactor(d, s.edge));
    }
    return { d: dMin, e, cut };
  }

  /** Top and bottom heights at (x, z), every statement applied. */
  /**
   * The point whose section a plan point takes: near a cut end, the section held CUT_HOLD inside
   * the cut (traced side views end a pixel or two short or chamfered: the cut face would close to a
   * lip there).
   */
  private held(x: number, z: number): V2 {
    const p: V2 = [x, z];
    let best: BorderSeg | null = null;
    let bd = Infinity;
    for (const s of this.border) {
      const d = segDist(p, s.a, s.b);
      // at a cut's corner (as near the cut as the edge beside it) the cut holds
      if (d < bd - 1e-9 || (s.cut && !best?.cut && d <= bd + 1e-9))
        ((bd = d), (best = s));
    }
    if (!best?.cut || bd >= CUT_HOLD) return p;
    const dx = best.b[0] - best.a[0];
    const dz = best.b[1] - best.a[1];
    const L = Math.hypot(dx, dz) || 1;
    const k = CUT_HOLD - bd;
    // the body's inside is on the left of every border segment (outer loop counter-clockwise,
    // holes clockwise); before, the thicker side was taken, which at a corner could lie outside
    const q1: V2 = [x - (dz / L) * k, z + (dx / L) * k];
    const q2: V2 = [x + (dz / L) * k, z - (dx / L) * k];
    if (this.ccw !== null) return this.ccw ? q1 : q2;
    return this.raw(q1[0], q1[1]).h >= this.raw(q2[0], q2[1]).h ? q1 : q2;
  }

  /** Top and bottom before ridges, spines, steps and hollows (the skin those stand on). */
  baseHeights(x: number, z: number): { top: number; bot: number } {
    const [hx, hz] = this.held(x, z);
    const { m, h } = this.mapped(hx, hz);
    const { top, bot } = this.close([x, z], m, h);
    return { top: Math.max(top, bot), bot };
  }

  heights(x: number, z: number): { top: number; bot: number; d: number } {
    const [hx, hz] = this.held(x, z);
    const { m, h } = this.mapped(hx, hz);
    const p: V2 = [x, z];
    let { top, bot, d, e } = this.close(p, m, h);
    for (const r of this.ridges) {
      const { d: dc } = lineDist(p, r.pts);
      if (dc >= r.width) continue;
      // a crease at the line, fading smoothly to nothing at the width (and at a closing edge, so
      // top and bottom still meet there)
      const k = r.rise * (1 - dc / r.width) ** 2 * e;
      if (r.surface === "top") top += k;
      else bot -= k;
    }
    for (const s of this.spines) {
      // a square end: past the line's ends the top ends on a line across it and falls over the
      // flank's width as one sloped face (the flanks meet that face along a hip line)
      const a = across(p, s.pts);
      if (a.d >= s.width + s.flank || a.beyond >= s.flank) continue;
      const end = a.beyond > 0 ? nearestEnd(p, s.pts) : null;
      const zt = end ? end[1] : z;
      const H = s.topAt ? s.topAt(zt) : this.spineBase(s, zt) + s.height;
      if (H === null || H <= top) continue;
      const k = Math.min(
        a.d <= s.width ? 1 : 1 - (a.d - s.width) / s.flank,
        1 - a.beyond / s.flank,
      );
      top = top + (H - top) * k;
    }
    for (const s of this.steps) {
      const { d: dl, side } = lineDist(p, s.pts);
      if (side !== s.side) continue;
      if (s.fade === undefined) {
        top += s.height * Math.min(1, dl / s.width) * e;
        continue;
      }
      // a character line: raised next to the line, back to the skin over the fade beyond the step
      // and past the line's ends
      const a = across(p, s.pts);
      const f = s.fade;
      const k =
        Math.min(1, a.d / s.width) *
        (1 - smooth((a.d - s.width) / f)) *
        (1 - smooth(a.beyond / f));
      top += s.height * k * e;
    }
    for (const o of this.hollows) {
      // (an outline closing on the centre line holds the centre line itself)
      const pc: V2 = o.centre ? [Math.max(p[0], 1e-7), p[1]] : p;
      if (!inLoop(pc, o.loop)) continue;
      let dl = Infinity;
      for (let i = 0; i < o.loop.length; i++)
        if (!o.centre?.[i])
          dl = Math.min(
            dl,
            segDist(p, o.loop[i], o.loop[(i + 1) % o.loop.length]),
          );
      const t = Math.min(1, dl / Math.max(1e-6, o.width));
      const k = (o.hard ? t : t * t * (3 - 2 * t)) * o.depth * e;
      if (o.surface === "top") top -= k;
      else bot += k;
    }
    if (top < bot) top = bot;
    return { top, bot, d };
  }

  /** Top and bottom of the stations alone (no views, no features) after the edge closes them. */
  closedRaw(x: number, z: number): { top: number; bot: number } {
    const { m, h } = this.raw(x, z);
    return this.close([x, z], m, h);
  }

  /**
   * Symmetric edges close the half thickness; designed edges (a box side) close top and bottom to
   * their shoulder, each by its own corner; the most closed wins. `e`: the symmetric factor.
   */
  private close(
    p: V2,
    m: number,
    h: number,
  ): { top: number; bot: number; d: number; e: number } {
    let e = 1;
    let d = Infinity;
    let top = Infinity;
    let bot = -Infinity;
    for (const s of this.border) {
      const ds = segDist(p, s.a, s.b);
      d = Math.min(d, ds);
      if (ds >= s.edge.r) continue;
      if (s.edge.kind === "designed" && s.edge.design) {
        const c = closeDesigned(
          m + h,
          m - h,
          ds,
          s.edge.design,
          this.designWall,
        );
        top = Math.min(top, c.top);
        bot = Math.max(bot, c.bot);
      } else e = Math.min(e, edgeFactor(ds, s.edge));
    }
    let ht = h * e;
    const least = this.hMin * Math.min(1, d / 0.05);
    if (ht < least) ht = least;
    top = Math.min(top, m + ht);
    bot = Math.max(bot, m - ht);
    if (Number.isFinite(top) && top < bot) top = bot = (top + bot) / 2;
    return { top, bot, d, e };
  }

  /** The surface height on a spine's line at z (for a spine stated by its height above it). */
  private spineBase(s: SpineBand, z: number): number {
    let best: V2 = s.pts[0];
    let bd = Infinity;
    for (const q of s.pts)
      if (Math.abs(q[1] - z) < bd) {
        bd = Math.abs(q[1] - z);
        best = q;
      }
    const { m, h } = this.mapped(best[0], z);
    return m + h * this.edge(best[0], z).e;
  }
}
