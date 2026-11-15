// Forms on a rails body (soft/rails.ts) stated without hand-made rails: a sunk `channel`, a raised
// `step` (its twin) and a `bulge` (a hood, a shoulder over a wing) on a band between two
// neighbouring rails or at an offset from one. Each is made by adding rails inside that band only:
// over the band's length (from, to, faded over `fade` at each end) the added rails stand apart in
// the form's section; at the fade's outer end they meet in one point on the surface (a true point
// of the form), and outside it they run together with the nearer of the two band rails, so the
// rest of the body keeps its cells. Channel and step walls go along one direction per form (the
// band's mean outward normal), so every wall cell between two stations is one flat panel.
// Also: the section-order check (rails that cross at a station, named before meshing).
// Axes: metres, Y up, the body faces +Z, its left is +X.
import type { Vec3 } from "../kernel/mesh/types.ts";

export interface RailsForm {
  kind: "channel" | "step" | "bulge";
  /** Prefix of the added rails' names (default `<kind><n>`). */
  name?: string;
  /** The band: two neighbouring rails, in either order. */
  between?: [string, string];
  /** Or at an offset (metres across the surface) from one rail toward its neighbour `toward`. */
  rail?: string;
  offset?: number;
  toward?: string;
  /** Between: where the form's middle lies across the band, 0 at the first rail, 1 at the second. */
  at?: number;
  /** Along the body: the full form from z `from` to `to` (metres). */
  from: number;
  to: number;
  /** Over this length beyond each end the form fades to a point on the surface (default 0.3 m). */
  fade?: number;
  /** Channel, step: width at the surface (default 0.1 m; a bulge between two rails: the band). */
  width?: number;
  /** Channel: how deep it is sunk (default 0.04 m). */
  depth?: number;
  /** Step: how high the band stands proud (default 0.03 m; negative: sunk, as a channel). */
  height?: number;
  /** Bulge: the rise at its crest (metres, negative: a hollow). */
  rise?: number;
  /** Bulge: the profile across the band: round (default), flat (a broad top), or factors 0..1. */
  across?: "round" | "flat" | number[];
  /** Bulge: along the body: flat (default: full from..to, faded), round, or [[z, factor], ...]. */
  along?: "flat" | "round" | [number, number][];
  /** Bulge: rails added across the band (default 3). */
  rails?: number;
  /** Stations added inside from..to (default 0 for channel and step, 2 for a round bulge). */
  stations?: number;
  /** A material for the form's cells (a name of the body's materials or a preset). */
  material?: string;
}

/** What one applied form left for the reply and the face count. */
export interface FormInfo {
  label: string;
  rails: string[];
  /** The points where the added rails meet (true points of the form). */
  points: Vec3[];
  words: string;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
  const l = len(a);
  return l > 1e-15 ? mul(a, 1 / l) : [0, 0, 0];
};

export class FormError extends Error {
  place: string;
  retry: string;
  constructor(cause: string, place: string, retry: string) {
    super(cause);
    this.place = place;
    this.retry = retry;
  }
}

const fadeOf = (f: RailsForm) => Math.max(0, f.fade ?? 0.3);
/**
 * A bulge's profile along the body: as stated; unstated, `flat` for a rise and `round` for a dip
 * (a negative rise is a soft dip, deepest at its middle, not a trench; state "flat" for a trench).
 */
export const alongEff = (f: RailsForm): NonNullable<RailsForm["along"]> =>
  f.along ?? (f.kind === "bulge" && (f.rise ?? 0.1) < 0 ? "round" : "flat");
const smooth = (t: number) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

/** 0 outside the faded form, 1 over from..to, smooth over each fade. */
function ramp(f: RailsForm, z: number): number {
  const a = Math.min(f.from, f.to);
  const b = Math.max(f.from, f.to);
  const L = fadeOf(f);
  if (z >= a - 1e-9 && z <= b + 1e-9) return 1;
  if (L <= 0) return 0;
  if (z < a) return smooth((z - (a - L)) / L);
  return smooth((b + L - z) / L);
}

/** Stations a form needs (its ends, its fades' ends, and those inside a round bulge). */
export function formStations(forms: RailsForm[] | undefined): number[] {
  const out: number[] = [];
  for (const f of forms ?? []) {
    const a = Math.min(f.from, f.to);
    const b = Math.max(f.from, f.to);
    const L = fadeOf(f);
    out.push(a, b);
    if (L > 0) out.push(a - L, b + L);
    const n =
      f.stations ?? (f.kind === "bulge" && alongEff(f) !== "flat" ? 2 : 0);
    for (let k = 1; k <= n; k++) out.push(a + ((b - a) * k) / (n + 1));
    if (Array.isArray(f.along))
      for (const [z] of f.along) if (z > a && z < b) out.push(z);
  }
  return out;
}

/**
 * Stations with the forms' own added: a form's z replaces a station within 3 cm of it (no thin
 * rows); only z inside the body's length count.
 */
export function withFormStations(
  zs: number[],
  forms: RailsForm[] | undefined,
): {
  zs: number[];
  added: number[];
} {
  const z0 = zs[0];
  const z1 = zs[zs.length - 1];
  const out = [...zs];
  const added: number[] = [];
  for (const z of formStations(forms)) {
    if (z <= z0 + 0.03 || z >= z1 - 0.03) continue;
    const near = out.findIndex((q) => Math.abs(q - z) < 0.03);
    if (near >= 0) {
      if (Math.abs(out[near] - z) < 1e-9) continue;
      // a stated station within 3 cm: the form's z takes its place
      out[near] = z;
      added.push(z);
      continue;
    }
    out.push(z);
    added.push(z);
  }
  out.sort((a, b) => a - b);
  return { zs: out.filter((z, i) => i === 0 || z - out[i - 1] > 1e-9), added };
}

function alongOf(f: RailsForm, z: number): number {
  const a = Math.min(f.from, f.to);
  const b = Math.max(f.from, f.to);
  const al = alongEff(f);
  if (al === "flat") return ramp(f, z);
  if (al === "round") {
    if (z <= a || z >= b) return 0;
    const v = (z - a) / (b - a);
    return 1 - (2 * v - 1) ** 2;
  }
  const t = [...al].sort((p, q) => p[0] - q[0]);
  if (!t.length || z <= t[0][0] || z >= t[t.length - 1][0])
    return t.length && Math.abs(z - t[0][0]) < 1e-9 ? t[0][1] : 0;
  let k = 0;
  while (k + 1 < t.length && t[k + 1][0] < z) k++;
  const [za, fa] = t[k];
  const [zb, fb] = t[k + 1];
  return fa + ((z - za) / (zb - za || 1)) * (fb - fa);
}

function acrossOf(f: RailsForm, u: number): number {
  const ac = f.across ?? "round";
  if (ac === "round") return Math.sin(Math.PI * u);
  if (ac === "flat") return 1 - Math.abs(2 * u - 1) ** 4;
  if (!ac.length) return 0;
  const x = u * (ac.length - 1);
  const k = Math.min(ac.length - 2, Math.floor(x));
  if (ac.length === 1) return ac[0];
  return ac[k] + (x - k) * (ac[k + 1] - ac[k]);
}

/**
 * Apply the forms to a body's station rings: each adds rails (through `insert`, which puts them in
 * the body's rails, names and rings at `pos`). Reads `names` and `P` live.
 */
export function applyForms(
  op: string,
  body: { names: string[]; P: Vec3[][]; zs: number[]; mirror: boolean },
  forms: RailsForm[],
  insert: (
    pos: number,
    name: string,
    q: Vec3[],
    fold: "sharp" | "soft",
  ) => void,
): {
  infos: FormInfo[];
  paint: { material: string; from: string; to: string }[];
} {
  const infos: FormInfo[] = [];
  const paint: { material: string; from: string; to: string }[] = [];
  forms.forEach((f, n) => {
    const label = f.name ?? `${f.kind}${n + 1}`;
    const place = `${op}: form ${label}`;
    const names = body.names;
    const R = names.length;
    if (!["channel", "step", "bulge"].includes(f.kind))
      throw new FormError(
        `rails ${op}: form ${label} is "${f.kind}"; a form is channel, step or bulge`,
        place,
        '{ "kind": "channel", "between": ["a", "b"], "from": -2, "to": 3, "width": 0.12, "depth": 0.05 }',
      );
    if (!Number.isFinite(f.from) || !Number.isFinite(f.to) || f.to === f.from)
      throw new FormError(
        `rails ${op}: form ${label} needs "from" and "to" (two different z, metres)`,
        place,
        '"from": -2, "to": 3',
      );
    const idx = (nm: string | undefined, what: string) => {
      const i = nm === undefined ? -1 : names.indexOf(nm);
      if (i < 0)
        throw new FormError(
          `rails ${op}: form ${label} names ${what} "${nm}", which is not one of ${names.join(", ")}`,
          place,
          `name a rail of ${op}`,
        );
      return i;
    };
    const next = (i: number, j: number) =>
      Math.abs(i - j) === 1 ||
      (!body.mirror && ((i === 0 && j === R - 1) || (j === 0 && i === R - 1)));
    let ia: number;
    let ib: number;
    let tc0: number | null = null; // the form's middle across the band, a fraction
    let off: number | null = null; // or metres from rail ia
    if (f.between) {
      ia = idx(f.between[0], "rail");
      ib = idx(f.between[1], "rail");
      tc0 = f.at ?? 0.5;
    } else {
      ia = idx(f.rail, "rail");
      ib = idx(f.toward ?? names[ia + 1] ?? names[ia - 1], "toward");
      off = f.offset ?? 0;
    }
    if (!next(ia, ib))
      throw new FormError(
        `rails ${op}: form ${label} lies between ${names[ia]} and ${names[ib]}, which are not neighbours (rails between them: ${names.slice(Math.min(ia, ib) + 1, Math.max(ia, ib)).join(", ")})`,
        place,
        `"between": ["${names[ia]}", "${names[ia + 1 < R ? ia + 1 : ia - 1]}"]`,
      );
    // the band runs from rail lo to rail hi in the body's order; insertion goes after lo
    const wrap = !body.mirror && Math.abs(ia - ib) > 1;
    const lo = wrap ? Math.max(ia, ib) : Math.min(ia, ib);
    const hi = wrap ? Math.min(ia, ib) : Math.max(ia, ib);
    const flip = ia !== lo; // fractions were stated from the other rail
    if (tc0 !== null && flip) tc0 = 1 - tc0;
    const S = body.zs.length;
    const P = body.P;
    // per station: the band's two rails, across vector and length
    const A = (s: number) => P[s][lo];
    const B = (s: number) => P[s][hi];
    // the surface's outward normal of the band at a station
    const normalAt = (s: number): Vec3 => {
      const s0 = Math.max(0, s - 1);
      const s1 = Math.min(S - 1, s + 1);
      const g = add(sub(A(s1), A(s0)), sub(B(s1), B(s0)));
      const e = sub(B(s), A(s));
      let nn = unit(cross(g, e));
      // outward: away from the middle of the station's ring
      const ring = P[s];
      const c: Vec3 = [0, 0, 0];
      for (const p of ring)
        for (let k = 0; k < 3; k++) c[k] += p[k] / ring.length;
      if (body.mirror) c[0] = 0;
      const mid = mul(add(A(s), B(s)), 0.5);
      if (dot(nn, sub(mid, c)) < 0) nn = mul(nn, -1);
      return nn;
    };
    const inForm = (s: number) => ramp(f, body.zs[s]) > 1e-9;
    const used = [...Array(S).keys()].filter(inForm);
    if (!used.length)
      throw new FormError(
        `rails ${op}: form ${label} (z ${r3(f.from)} to ${r3(f.to)}) lies outside the body (z ${r3(body.zs[0])} to ${r3(body.zs[S - 1])})`,
        place,
        `"from" and "to" inside z ${r3(body.zs[0])} to ${r3(body.zs[S - 1])}`,
      );
    // one wall direction for the form: the band's mean outward normal over its stations
    let nAvg: Vec3 = [0, 0, 0];
    for (const s of used) nAvg = add(nAvg, normalAt(s));
    nAvg = unit(nAvg);
    // the form's middle across the band, a fraction, per station
    const mid = (s: number): number => {
      const L = len(sub(B(s), A(s)));
      if (tc0 !== null) return tc0;
      const t = L > 1e-12 ? off! / L : 0;
      return flip ? 1 - t : t;
    };
    const surf = (s: number, t: number): Vec3 =>
      add(A(s), mul(sub(B(s), A(s)), t));
    const nearer = (s: number) => (mid(s) <= 0.5 ? lo : hi);
    const on = (s: number) => s >= 0 && s < S && ramp(f, body.zs[s]) > 1e-9;
    // a station of the form: on it, or the station just past its fade (its rails meet there)
    const active = (s: number) => on(s) || on(s - 1) || on(s + 1);
    // the true points: the form's tips, where its rails meet on the surface
    const tips = () => {
      const out: Vec3[] = [];
      for (let s = 0; s < S; s++)
        if (!on(s) && active(s)) out.push(surf(s, mid(s)));
      return out;
    };
    const points: Vec3[] = [];
    const added: { name: string; q: Vec3[]; fold: "sharp" | "soft" }[] = [];
    if (f.kind === "channel" || f.kind === "step") {
      const width = f.width ?? 0.1;
      const drop =
        f.kind === "channel" ? (f.depth ?? 0.04) : -(f.height ?? 0.03);
      if (!(width > 0))
        throw new FormError(
          `rails ${op}: form ${label} needs a width over 0`,
          place,
          '"width": 0.1',
        );
      const q = [[], [], [], []] as Vec3[][];
      let worstFit = 0;
      let worstZ = 0;
      for (let s = 0; s < S; s++) {
        const k = ramp(f, body.zs[s]);
        if (!active(s)) {
          // outside: run together with the nearer band rail
          const p = P[s][nearer(s)];
          for (const l of q) l.push([...p] as Vec3);
          continue;
        }
        const L = len(sub(B(s), A(s)));
        const tc = mid(s);
        const hw = (0.5 * width * k) / (L || 1);
        const t0 = tc - hw;
        const t1 = tc + hw;
        if (t0 < 0.02 || t1 > 0.98) {
          const need = Math.max(0.02 - t0, t1 - 0.98) * L;
          if (need > worstFit) ((worstFit = need), (worstZ = body.zs[s]));
        }
        const pin = surf(s, Math.max(0.02, t0));
        const pout = surf(s, Math.min(0.98, t1));
        const d = drop * k;
        q[0].push(pin);
        q[1].push(sub(pin, mul(nAvg, d)));
        q[2].push(sub(pout, mul(nAvg, d)));
        q[3].push(pout);
      }
      // flat panels, cell by cell from the form's first station: the next station's edge point
      // moved into the plane of the side cell's other three corners (off the surface by that
      // cell's twist only), the floor point under it with it, and the outer floor point moved along
      // the wall direction into the floor's plane (so the wall stays flat). A tip is not moved.
      const flatten = (p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 | null => {
        const nn = unit(cross(sub(b, a), sub(c, a)));
        if (len(nn) < 0.5) return null;
        const off = dot(sub(p, a), nn);
        return Math.abs(off) > 0.02 ? null : sub(p, mul(nn, off));
      };
      for (let s = 0; s + 1 < S; s++) {
        if (!active(s) || !on(s + 1)) continue;
        const d1 = drop * ramp(f, body.zs[s + 1]);
        const i1 = flatten(q[0][s + 1], A(s), q[0][s], A(s + 1));
        if (i1) ((q[0][s + 1] = i1), (q[1][s + 1] = sub(i1, mul(nAvg, d1))));
        const o1 = flatten(q[3][s + 1], B(s), q[3][s], B(s + 1));
        if (o1) ((q[3][s + 1] = o1), (q[2][s + 1] = sub(o1, mul(nAvg, d1))));
        // the floor: FO(s+1) = O(s+1) - n t with t that puts it in the plane of FI(s), FO(s), FI(s+1)
        const a = q[1][s];
        const nn = unit(cross(sub(q[2][s], a), sub(q[1][s + 1], a)));
        const den = dot(nAvg, nn);
        if (len(nn) > 0.5 && Math.abs(den) > 0.1) {
          const t = dot(sub(q[3][s + 1], a), nn) / den;
          if (Math.abs(t - d1) < 0.02)
            q[2][s + 1] = sub(q[3][s + 1], mul(nAvg, t));
        }
      }
      if (worstFit > 1e-6)
        throw new FormError(
          `rails ${op}: form ${label} (${r3(width)} m wide) does not fit between ${names[lo]} and ${names[hi]} at z ${r3(worstZ)}: it needs ${r3(worstFit)} m more room`,
          place,
          `a narrower form ("width": ${r3(Math.max(0.01, width - 2 * worstFit))}), its middle further in ("at" or "offset"), or another band`,
        );
      points.push(...tips());
      const parts = ["edge_in", "floor_in", "floor_out", "edge_out"];
      q.forEach((l, k) =>
        added.push({ name: `${label}_${parts[k]}`, q: l, fold: "sharp" }),
      );
    } else {
      const rise = f.rise ?? 0.1;
      const nR = Math.max(1, Math.round(f.rails ?? 3));
      const q = Array.from({ length: nR }, () => [] as Vec3[]);
      for (let s = 0; s < S; s++) {
        const k = ramp(f, body.zs[s]);
        const z = body.zs[s];
        if (!active(s) && alongOf(f, z) <= 1e-9) {
          const p = P[s][nearer(s)];
          for (const l of q) l.push([...p] as Vec3);
          continue;
        }
        // the band across: the whole cell between two rails, or `width` round the offset
        const L = len(sub(B(s), A(s)));
        const tc = mid(s);
        const hw =
          f.between && f.width === undefined
            ? 0.5 * k
            : (0.5 * (f.width ?? 0.4) * k) / (L || 1);
        const ta =
          f.between && f.width === undefined ? tc - hw * 2 * tc : tc - hw;
        const tb =
          f.between && f.width === undefined ? tc + hw * 2 * (1 - tc) : tc + hw;
        const nn = normalAt(s);
        const al = alongOf(f, z);
        for (let j = 0; j < nR; j++) {
          const u = (j + 1) / (nR + 1);
          const t = Math.max(0, Math.min(1, ta + (tb - ta) * u));
          q[j].push(add(surf(s, t), mul(nn, rise * al * acrossOf(f, u))));
        }
      }
      // flat panels where the bulge's twist allows (under 1 cm off its profile): each added rail's
      // next point moved into the plane of the strip before it; the last strip takes the rest
      for (let s = 0; s + 1 < S; s++) {
        if (!active(s) || !on(s + 1)) continue;
        for (let j = 0; j < nR; j++) {
          const pa = j === 0 ? A(s) : q[j - 1][s];
          const pc = j === 0 ? A(s + 1) : q[j - 1][s + 1];
          const nn = unit(cross(sub(q[j][s], pa), sub(pc, pa)));
          if (len(nn) < 0.5) continue;
          const off = dot(sub(q[j][s + 1], pa), nn);
          if (Math.abs(off) < 0.01)
            q[j][s + 1] = sub(q[j][s + 1], mul(nn, off));
        }
      }
      points.push(...tips());
      q.forEach((l, j) =>
        added.push({ name: `${label}_${j + 1}`, q: l, fold: "soft" }),
      );
    }
    // added between lo and hi, in order from lo
    const loName = names[lo];
    const hiName = names[hi];
    const pos = wrap ? R : lo + 1;
    added.forEach((a, k) => insert(pos + k, a.name, a.q, a.fold));
    if (f.material)
      paint.push({
        material: f.material,
        from: added[0].name,
        to: added[added.length - 1].name,
      });
    const what =
      f.kind === "bulge"
        ? `${(f.rise ?? 0.1) < 0 ? `a dip ${r3(-(f.rise ?? 0))} m deep` : `a bulge rising ${r3(f.rise ?? 0.1)} m`} (across ${Array.isArray(f.across) ? "as stated" : (f.across ?? "round")}, along ${Array.isArray(f.along) ? "as stated" : alongEff(f)}${(f.rise ?? 0.1) < 0 && f.along === undefined ? ': a soft dip, deepest at its middle; state "along": "flat" for a trench of one depth' : ""})`
        : f.kind === "channel"
          ? `a channel ${r3(f.width ?? 0.1)} m wide, ${r3(f.depth ?? 0.04)} m deep, its floor flat`
          : `a step ${r3(f.width ?? 0.1)} m wide standing ${r3(f.height ?? 0.03)} m proud`;
    infos.push({
      label,
      rails: added.map((a) => a.name),
      points,
      words: `form ${label}: ${what} between ${loName} and ${hiName}${tc0 === null ? ` at ${r3(off!)} m from ${f.rail}` : f.at !== undefined ? ` at ${r3(f.at)} across` : ""}, z ${r3(Math.min(f.from, f.to))} to ${r3(Math.max(f.from, f.to))}, faded over ${r3(fadeOf(f))} m; rails added: ${added.map((a) => a.name).join(", ")} (outside it they run together with ${loName} or ${hiName}, whichever is nearer)`,
    });
  });
  return { infos, paint };
}

/** One place where two rails pass each other in section order at a station. */
export interface RailCrossing {
  a: string;
  b: string;
  z: number;
  at: Vec3;
  other: Vec3;
  /**
   * A fold (the section turning back at rail `a`, `turn` degrees): the narrowest place of that
   * section, a rail lying `gap` metres from a side it is not on (the real cause: a side laid
   * nearly on another).
   */
  fold?: {
    prev: string;
    turn: number;
    rail: string;
    side: [string, string];
    /** The end of that side nearer to the rail. */
    near: string;
    gap: number;
    p: Vec3;
    q: Vec3;
  };
}

/**
 * Of the rails `only` (a fold's rail and its two neighbours), the one lying nearest to a side of
 * the section it is not on (rails together skipped).
 */
function narrowest(
  ring: Vec3[],
  mirror: boolean,
  only: number[],
): { j: number; a: number; b: number; gap: number; q: Vec3 } | null {
  const R = ring.length;
  const segs: [number, number][] = [];
  for (let i = 0; i + 1 < R; i++) segs.push([i, i + 1]);
  if (!mirror && R > 2) segs.push([R - 1, 0]);
  const d2 = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  let best: { j: number; a: number; b: number; gap: number; q: Vec3 } | null =
    null;
  for (const j of only) {
    const p = ring[j];
    for (const [a, b] of segs) {
      if (a === j || b === j) continue;
      const A = ring[a];
      const B = ring[b];
      if (d2(A, p) < 1e-9 || d2(B, p) < 1e-9 || d2(A, B) < 1e-9) continue;
      const dx = B[0] - A[0];
      const dy = B[1] - A[1];
      const t = Math.max(
        0,
        Math.min(
          1,
          ((p[0] - A[0]) * dx + (p[1] - A[1]) * dy) / (dx * dx + dy * dy),
        ),
      );
      const q: Vec3 = [A[0] + t * dx, A[1] + t * dy, A[2]];
      const g = d2(p, q);
      if (!best || g < best.gap) best = { j, a, b, gap: g, q };
    }
  }
  return best;
}

/**
 * Where the section folds over itself at a station: the half section (mirrored) or the ring, in
 * rail order, crossing itself. `a` comes before `b` in the order and lies past it.
 */
export function sectionCrossings(
  names: string[],
  P: Vec3[][],
  zs: number[],
  mirror: boolean,
  /** Rails where the fold test is not made at a station (a shared rail whose side is left out). */
  skipFold?: (rail: number, s: number) => boolean,
): RailCrossing[] {
  const out: RailCrossing[] = [];
  const R = names.length;
  P.forEach((ring, s) => {
    if (mirror)
      for (let r = 1; r + 1 < R; r++)
        if (ring[r][0] < -1e-6)
          out.push({
            a: names[r],
            b: "the centre line",
            z: zs[s],
            at: ring[r],
            other: [0, ring[r][1], ring[r][2]],
          });
    // a fold: the section turns back on itself at a rail (its two sides over 150 deg apart), so
    // that rail lies past the next one in section order
    const same = (i: number, j: number) =>
      Math.hypot(ring[i][0] - ring[j][0], ring[i][1] - ring[j][1]) < 1e-9;
    for (let k = 0; k < R; k++) {
      if (mirror && (k === 0 || k === R - 1)) continue;
      if (skipFold?.(k, s)) continue;
      let p = k - 1;
      while (p >= (mirror ? 0 : k - R) && same((p + R) % R, k)) p--;
      let n = k + 1;
      while (n <= (mirror ? R - 1 : k + R) && same(n % R, k)) n++;
      if (mirror && (p < 0 || n > R - 1)) continue;
      const pi = (p + R) % R;
      const ni = n % R;
      if (pi === ni || same(pi, k) || same(ni, k)) continue;
      const u = [ring[k][0] - ring[pi][0], ring[k][1] - ring[pi][1]];
      const v = [ring[ni][0] - ring[k][0], ring[ni][1] - ring[k][1]];
      const c =
        (u[0] * v[0] + u[1] * v[1]) /
        (Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]));
      if (c < Math.cos((150 * Math.PI) / 180)) {
        const nw = narrowest(ring, mirror, [pi, k, ni]);
        out.push({
          a: names[k],
          b: names[ni],
          z: zs[s],
          at: ring[k],
          other: ring[ni],
          ...(nw
            ? {
                fold: {
                  prev: names[pi],
                  turn: (Math.acos(Math.max(-1, c)) * 180) / Math.PI,
                  rail: names[nw.j],
                  side: [names[nw.a], names[nw.b]] as [string, string],
                  near:
                    Math.hypot(
                      ring[nw.a][0] - ring[nw.j][0],
                      ring[nw.a][1] - ring[nw.j][1],
                    ) <=
                    Math.hypot(
                      ring[nw.b][0] - ring[nw.j][0],
                      ring[nw.b][1] - ring[nw.j][1],
                    )
                      ? names[nw.a]
                      : names[nw.b],
                  gap: nw.gap,
                  p: ring[nw.j],
                  q: nw.q,
                },
              }
            : {}),
        });
      }
    }
    // segments of the section in the plane across the body (x, y)
    const segs: [number, number][] = [];
    for (let i = 0; i + 1 < R; i++) segs.push([i, i + 1]);
    if (!mirror && R > 2) segs.push([R - 1, 0]);
    const p2 = (i: number) => [ring[i][0], ring[i][1]] as [number, number];
    for (let m = 0; m < segs.length; m++)
      for (let k = m + 2; k < segs.length; k++) {
        if (!mirror && m === 0 && k === segs.length - 1) continue;
        const [i0, i1] = segs[m];
        const [j0, j1] = segs[k];
        const a = p2(i0);
        const b = p2(i1);
        const c = p2(j0);
        const d = p2(j1);
        const r = [b[0] - a[0], b[1] - a[1]];
        const q = [d[0] - c[0], d[1] - c[1]];
        const den = r[0] * q[1] - r[1] * q[0];
        if (Math.abs(den) < 1e-14) continue;
        if (Math.hypot(r[0], r[1]) < 1e-9 || Math.hypot(q[0], q[1]) < 1e-9)
          continue;
        const t = ((c[0] - a[0]) * q[1] - (c[1] - a[1]) * q[0]) / den;
        const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
        const e = 1e-6;
        if (t > e && t < 1 - e && u > e && u < 1 - e) {
          // the rails inside the crossing pair have changed places
          out.push({
            a: names[i1],
            b: names[j0],
            z: zs[s],
            at: ring[i1],
            other: ring[j0],
          });
        }
      }
  });
  return out;
}

/** The refusal text for crossings (grouped per pair of rails; the z where they cross). */
export function crossingWords(
  op: string,
  cr: RailCrossing[],
): {
  cause: string;
  place: string;
  retry: string;
} {
  const groups = new Map<string, RailCrossing[]>();
  for (const c of cr) {
    const k = `${c.a}|${c.b}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const pt = (p: Vec3) => `x ${r3(p[0])}, y ${r3(p[1])}`;
  // a fold whose narrowest place is another rail: that rail and side are the cause, named first
  const elsewhere = (c: RailCrossing) =>
    !!c.fold && c.fold.rail !== c.a && c.fold.rail !== c.b;
  const parts = [...groups.values()].slice(0, 3).map((g) => {
    const c = g[0];
    const zs = g.map((x) => r3(x.z));
    if (c.fold && elsewhere(c))
      return `at the station${zs.length > 1 ? "s" : ""} z ${zs.join(", ")} the section turns back ${Math.round(c.fold.turn)} deg at ${c.a} (from ${c.fold.prev} to ${c.b}); the pair too close is ${c.fold.rail} and the side ${c.fold.side[0]} to ${c.fold.side[1]}: ${c.fold.rail} lies only ${r3(c.fold.gap)} m from it (at z ${r3(c.z)} ${c.fold.rail} is at ${pt(c.fold.p)}, that side at ${pt(c.fold.q)}), so the section is a sliver that folds there`;
    if (c.fold)
      return `rails ${c.a} and ${c.b} cross at the station${zs.length > 1 ? "s" : ""} z ${zs.join(", ")}: at z ${r3(c.z)} ${c.a} is at x ${r3(c.at[0])}, y ${r3(c.at[1])} and ${c.b} at x ${r3(c.other[0])}, y ${r3(c.other[1])}; in section order ${c.a} comes before ${c.b}, so the section folds over itself there (the narrowest place: ${c.fold.rail} ${r3(c.fold.gap)} m from the side ${c.fold.side[0]} to ${c.fold.side[1]})`;
    return c.b === "the centre line"
      ? `rail ${c.a} lies past the centre line at the station${zs.length > 1 ? "s" : ""} z ${zs.join(", ")} (x ${r3(c.at[0])} at z ${r3(c.z)})`
      : `rails ${c.a} and ${c.b} cross at the station${zs.length > 1 ? "s" : ""} z ${zs.join(", ")}: at z ${r3(c.z)} ${c.a} is at x ${r3(c.at[0])}, y ${r3(c.at[1])} and ${c.b} at x ${r3(c.other[0])}, y ${r3(c.other[1])}; in section order ${c.a} comes before ${c.b}, so the section folds over itself there`;
  });
  const c = cr[0];
  const g = groups.get(`${c.a}|${c.b}`)!;
  const z0 = Math.min(...g.map((x) => x.z));
  const z1 = Math.max(...g.map((x) => x.z));
  if (elsewhere(c)) {
    const f = c.fold!;
    return {
      cause: `rails ${op}: ${parts.join("; ")}${groups.size > 3 ? `; and ${groups.size - 3} more pairs` : ""}`,
      place: `${op}: rail ${f.rail} at z ${r3(c.z)}`,
      retry: `keep ${f.rail} at least 0.05 m off the side ${f.side[0]} to ${f.side[1]} at z ${r3(c.z)} (now ${r3(f.gap)} m), close the body before that station, or run it together with ${f.near} there: { "name": "${f.rail}", "with": [{ "rail": "${f.near}", "from": ${r3(z0)}, "to": ${r3(z1)} }] }`,
    };
  }
  return {
    cause: `rails ${op}: ${parts.join("; ")}${groups.size > 3 ? `; and ${groups.size - 3} more pairs` : ""}`,
    place: `${op}: rail ${c.a} at z ${r3(c.z)}`,
    retry:
      c.b === "the centre line"
        ? `keep ${c.a}'s x at 0 or more there`
        : `move ${c.a} back inside ${c.b} at z ${r3(c.z)} (x between its neighbours), or run them together there: { "name": "${c.a}", "with": [{ "rail": "${c.b}", "from": ${r3(z0)}, "to": ${r3(z1)} }] }`,
  };
}
