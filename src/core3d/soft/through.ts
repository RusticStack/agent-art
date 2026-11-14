// Skins stated THROUGH lifted lines (3D polylines, metres): each section's corners are where the
// lines cross the station plane (z = station), mirrored to the other side for lines off the
// centre plane; what one view cannot show (the underside) is added by a stated rule. The section
// corners are named after the lines, so the chines of the skin run on the lines.
// Plates: a thin body through a closed lifted outline, with a thickness and an edge taper.
import { KernelError } from "../kernel/exact/errors.ts";
import type { Vec3 } from "../kernel/mesh/types.ts";
import type { V2 } from "./geom.ts";
import type { PolyPoint } from "./outline.ts";
import type { EndSpec, SkinSection, SkinSpec } from "./skin.ts";

/** What lies below the traced lines: "mirror_top" (the part above the widest corner mirrored
 * under it), "flat" (closed straight across under the lowest corners), a keel line on the centre
 * plane, or a depth in metres under the lowest corners. */
export type UnderSpec = "mirror_top" | "flat" | { keel: string } | number;

export interface ThroughSpec {
  /** Lifted lines by name (from the trace tool's lifted file), metres. */
  lines: Record<string, Vec3[]>;
  through: string[];
  /** Station positions along z, metres; default: the lines' ends and where they bend. */
  stations?: number[];
  under?: UnderSpec;
  /** false: the lines are the whole section (a body off the centre plane, mirrored as a body). */
  mirror?: boolean;
  between?: "ruled" | "smooth";
  ends?: { start?: EndSpec; end?: EndSpec };
  detail?: number;
  /** Single lifted points that give a corner at their nearest station (mirrored as lines are). */
  corners_from?: string[];
  /** Lifted points by name (from the lifted file), metres. */
  points?: Record<string, Vec3>;
}

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("skin.through", cause, place, retry);

/** Where a polyline crosses the plane z = s, or null outside its z range. */
function crossAt(line: Vec3[], s: number): V2 | null {
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i];
    const b = line[i + 1];
    const lo = Math.min(a[2], b[2]);
    const hi = Math.max(a[2], b[2]);
    if (s < lo - 1e-9 || s > hi + 1e-9) continue;
    const t = b[2] === a[2] ? 0 : (s - a[2]) / (b[2] - a[2]);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
  return null;
}

/** Nearer end of a line to z = s. */
function endNear(line: Vec3[], s: number): V2 {
  const a = line[0];
  const b = line[line.length - 1];
  const p = Math.abs(a[2] - s) <= Math.abs(b[2] - s) ? a : b;
  return [p[0], p[1]];
}

/** Stations where the lines end and bend (turn over 8 degrees), merged within 2 % of the span. */
export function autoStations(lines: Vec3[][]): number[] {
  const zs: number[] = [];
  let lo = Infinity;
  let hi = -Infinity;
  for (const l of lines) {
    for (const p of l) {
      lo = Math.min(lo, p[2]);
      hi = Math.max(hi, p[2]);
    }
    zs.push(l[0][2], l[l.length - 1][2]);
    // bends: compare directions over a few points so pixel noise does not count
    const k = Math.max(1, Math.floor(l.length / 12));
    for (let i = k; i + k < l.length; i += k) {
      const a = l[i - k];
      const b = l[i];
      const c = l[i + k];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
      const nu = Math.hypot(u[0], u[1], u[2]);
      const nv = Math.hypot(v[0], v[1], v[2]);
      if (!nu || !nv) continue;
      const cos = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (nu * nv);
      if (cos < Math.cos((8 * Math.PI) / 180)) zs.push(b[2]);
    }
  }
  zs.sort((a, b) => a - b);
  const tol = 0.02 * (hi - lo);
  const out: number[] = [];
  for (const z of zs)
    if (!out.length || z - out[out.length - 1] > tol) out.push(z);
    else out[out.length - 1] = (out[out.length - 1] + z) / 2;
  if (out.length) {
    out[0] = Math.max(out[0], lo);
    out[out.length - 1] = Math.min(out[out.length - 1], hi);
  }
  return out;
}

type Corner = { name: string; at: V2; assumed?: string };

/** Values clustered where neighbours lie within `frac` of the whole span; the mean of each. */
function clusterZ(zs: number[], frac: number): number[] {
  if (!zs.length) return [];
  const s = zs.slice().sort((a, b) => a - b);
  const tol = frac * (s[s.length - 1] - s[0]);
  const out: number[][] = [[s[0]]];
  for (const z of s.slice(1)) {
    const c = out[out.length - 1];
    if (z - c[c.length - 1] <= tol) c.push(z);
    else out.push([z]);
  }
  return out.map((c) => c.reduce((a, b) => a + b, 0) / c.length);
}

/**
 * The skin spec through lifted lines: per station the corners found, mirrored, and the underside
 * by its rule. Returns the resolved spec and one report line per station.
 */
export function resolveThrough(
  op: string,
  spec: ThroughSpec,
): { spec: SkinSpec; report: string[] } {
  const names = spec.through ?? [];
  const singles = (spec.corners_from ?? []).map((n) => {
    const p = spec.points?.[n];
    if (!p)
      throw fail(
        `no lifted point "${n}" for corners_from`,
        op,
        `points: { "${n}": [x,y,z] } from the trace tool's lifted file; known: ${Object.keys(
          spec.points ?? {},
        )
          .slice(0, 30)
          .join(", ")}`,
      );
    return { name: n, at: p };
  });
  if ((!Array.isArray(names) || !names.length) && !singles.length)
    throw fail(
      "through names no line",
      op,
      'through: ["chine", "spine"] with lines: { chine: [[x,y,z], ...] }',
    );
  const lines = names.map((n) => {
    const l = spec.lines?.[n];
    if (!l || l.length < 2)
      throw fail(
        `no lifted line "${n}" (at least 2 points)`,
        op,
        `lines: { "${n}": [[x,y,z], ...] } from the trace tool's lifted file; known: ${Object.keys(spec.lines ?? {}).join(", ")}`,
      );
    return l;
  });
  const keelName = typeof spec.under === "object" ? spec.under.keel : null;
  const keel = keelName ? spec.lines?.[keelName] : null;
  if (keelName && !keel)
    throw fail(
      `no keel line "${keelName}"`,
      op,
      `lines: { "${keelName}": [[0,y,z], ...] }`,
    );
  const S = (
    spec.stations ??
    autoStations([
      ...(keel ? [...lines, keel] : lines),
      // single points count as line ends, clustered within 5 % of their span (lifted points of
      // one station differ by a few centimetres)
      ...clusterZ(
        singles.map((s) => s.at[2]),
        0.05,
      ).map((z): Vec3[] => [
        [0, 0, z],
        [0, 0, z],
      ]),
    ])
  )
    .slice()
    .sort((a, b) => a - b);
  // each single point gives a corner at its nearest station
  const singleAt = singles.map((p) =>
    S.reduce(
      (best, s, i) =>
        Math.abs(s - p.at[2]) < Math.abs(S[best] - p.at[2]) ? i : best,
      0,
    ),
  );
  if (S.length < 2)
    throw fail(
      "the lines give fewer than 2 stations",
      op,
      "give stations: [z0, z1, ...] in metres",
    );
  const mirror = spec.mirror ?? true;
  const report: string[] = [];
  const sections: SkinSection[] = S.map((s, si) => {
    const cs: Corner[] = [];
    lines.forEach((l, i) => {
      const n = names[i];
      let p = crossAt(l, s);
      let assumed: string | undefined;
      if (!p) {
        p = endNear(l, s);
        assumed = "line ends before this station: its end taken";
      }
      const onPlane = Math.abs(p[0]) < 1e-3;
      if (!mirror || !onPlane)
        cs.push({ name: mirror ? `${n}_l` : n, at: p, assumed });
      else cs.push({ name: n, at: [0, p[1]], assumed });
      if (mirror && !onPlane)
        cs.push({
          name: `${n}_r`,
          at: [-p[0], p[1]],
          assumed: assumed ?? "mirrored",
        });
    });
    singles.forEach((p, k) => {
      if (singleAt[k] !== si) return;
      const off = p.at[2] - s;
      const assumed =
        Math.abs(off) > 1e-3
          ? `point ${off > 0 ? "ahead of" : "behind"} this station by ${Math.abs(off).toFixed(3)} m: taken here`
          : undefined;
      const onPlane = Math.abs(p.at[0]) < 1e-3;
      if (!mirror || !onPlane)
        cs.push({
          name: mirror ? `${p.name}_l` : p.name,
          at: [p.at[0], p.at[1]],
          assumed,
        });
      else cs.push({ name: p.name, at: [0, p.at[1]], assumed });
      if (mirror && !onPlane)
        cs.push({
          name: `${p.name}_r`,
          at: [-p.at[0], p.at[1]],
          assumed: assumed ?? "mirrored",
        });
    });
    const u = spec.under;
    if (u === "mirror_top") {
      const wide = cs.reduce((a, b) =>
        Math.abs(b.at[0]) > Math.abs(a.at[0]) ? b : a,
      );
      const yw = wide.at[1];
      for (const c of cs.slice())
        if (c.at[1] > yw + 1e-6)
          cs.push({
            name: `${c.name}_under`,
            at: [c.at[0], 2 * yw - c.at[1]],
            assumed: "mirror_top",
          });
    } else if (typeof u === "number") {
      // a flat bottom `u` under the lowest corner, below the two outermost corners
      const low = Math.min(...cs.map((c) => c.at[1]));
      const ext = [
        cs.reduce((a, b) => (b.at[0] < a.at[0] ? b : a)),
        cs.reduce((a, b) => (b.at[0] > a.at[0] ? b : a)),
      ];
      for (const c of ext)
        cs.push({
          name: `${c.name}_under`,
          at: [c.at[0], low - u],
          assumed: `depth ${u} m`,
        });
    } else if (keel) {
      let p = crossAt(keel, s);
      let assumed = `keel ${keelName}`;
      if (!p) {
        p = endNear(keel, s);
        assumed += " (its end)";
      }
      cs.push({ name: keelName!, at: [0, p[1]], assumed });
    }
    // order round the section's centre; keep corners apart (a body cannot close to a line here)
    const c0: V2 = [
      cs.reduce((a, c) => a + c.at[0], 0) / cs.length,
      cs.reduce((a, c) => a + c.at[1], 0) / cs.length,
    ];
    cs.sort(
      (a, b) =>
        Math.atan2(a.at[1] - c0[1], a.at[0] - c0[0]) -
        Math.atan2(b.at[1] - c0[1], b.at[0] - c0[0]),
    );
    for (let i = 0; i < cs.length; i++) {
      const a = cs[i];
      const b = cs[(i + 1) % cs.length];
      if (Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) < 1e-3)
        b.at = [b.at[0] + (b.at[0] >= 0 ? 1e-3 : -1e-3), b.at[1]];
    }
    const lo: V2 = [
      Math.min(...cs.map((c) => c.at[0])),
      Math.min(...cs.map((c) => c.at[1])),
    ];
    const hi: V2 = [
      Math.max(...cs.map((c) => c.at[0])),
      Math.max(...cs.map((c) => c.at[1])),
    ];
    const off: V2 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2];
    const pts: PolyPoint[] = cs.map((c) => ({
      at: [c.at[0] - off[0], c.at[1] - off[1]] as V2,
      name: c.name,
    }));
    const found = cs.filter((c) => !c.assumed).map((c) => c.name);
    const ass = cs
      .filter((c) => c.assumed)
      .map((c) => `${c.name} (${c.assumed})`);
    report.push(
      `station ${si + 1} at z ${s.toFixed(3)} m: found ${found.join(", ") || "none"}${ass.length ? `; assumed ${ass.join(", ")}` : ""}.`,
    );
    return { name: `st${si + 1}`, at: s - S[0], offset: off, points: pts };
  });
  return {
    spec: {
      spine: {
        start: [0, 0, S[0]],
        dir: [0, 0, 1],
        length: S[S.length - 1] - S[0],
      },
      sections,
      between: spec.between,
      ends: spec.ends,
      detail: spec.detail,
    },
    report,
  };
}

export interface PlateSpec {
  /** A closed lifted outline, metres (the plate's mid surface). */
  outline: Vec3[];
  /** Full thickness, metres. */
  thickness: number;
  /** How far the top and bottom faces are inset from the outline, metres (0: square edges). */
  taper?: number;
  /** Which face the outline lies on: "mid" (default), "top" or "bottom" (along the normal that points up). */
  face?: "mid" | "top" | "bottom";
  detail?: number;
}

/**
 * A plate through a closed lifted outline, built along the outline's long axis: at each station
 * (the outline's corners projected on that axis) the section is the chord across the outline,
 * given the thickness along the plate's normal, with its two edges tapered. Flat caps stay small
 * however long and thin the plate is.
 */
export function plateSpec(op: string, p: PlateSpec): SkinSpec {
  const O = p.outline;
  if (!Array.isArray(O) || O.length < 3)
    throw fail(
      "a plate needs a closed outline of at least 3 points",
      op,
      "outline: [[x,y,z], ...]",
    );
  if (!(p.thickness > 0))
    throw fail("a plate needs a thickness above 0 m", op, "thickness: 0.2");
  const c: Vec3 = [0, 1, 2].map(
    (k) => O.reduce((a, q) => a + q[k], 0) / O.length,
  ) as Vec3;
  // Newell normal
  const n: Vec3 = [0, 0, 0];
  for (let i = 0; i < O.length; i++) {
    const a = O[i];
    const b = O[(i + 1) % O.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const nl = Math.hypot(n[0], n[1], n[2]);
  if (!(nl > 0))
    throw fail(
      "the outline has no area",
      op,
      "give a closed outline that encloses an area",
    );
  let N: Vec3 = [n[0] / nl, n[1] / nl, n[2] / nl];
  if (N[1] < 0) N = [-N[0], -N[1], -N[2]];
  // two in-plane axes, then the long one by the spread of the points
  const any: Vec3 = Math.abs(N[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const e1 = unit3(sub3(any, mul3(N, dot3(any, N))));
  const e2 = cross3(N, e1);
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const q of O) {
    const w = sub3(q, c);
    const x = dot3(w, e1);
    const y = dot3(w, e2);
    sxx += x * x;
    syy += y * y;
    sxy += x * y;
  }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let A = unit3(add3(mul3(e1, Math.cos(th)), mul3(e2, Math.sin(th))));
  if (A[2] < 0 || (A[2] === 0 && A[0] < 0)) A = mul3(A, -1);
  const along = O.map((q) => dot3(sub3(q, c), A));
  const lo = Math.min(...along);
  const hi = Math.max(...along);
  const L = hi - lo;
  const eps = 0.01 * L;
  const S = [...new Set([lo + eps, ...along, hi - eps])]
    .filter((s) => s >= lo + eps - 1e-9 && s <= hi - eps + 1e-9)
    .sort((a, b) => a - b)
    .filter((s, i, a) => i === 0 || s - a[i - 1] > 0.02 * L);
  if (S.length < 2)
    throw fail(
      "the outline is too short along its long axis",
      op,
      "give a larger outline",
    );
  /** The two points where the plane across A at s cuts the outline. */
  const chord = (s: number): [Vec3, Vec3] => {
    const hits: Vec3[] = [];
    for (let i = 0; i < O.length; i++) {
      const a = O[i];
      const b = O[(i + 1) % O.length];
      const da = along[i] - s;
      const db = along[(i + 1) % O.length] - s;
      if ((da <= 0 && db > 0) || (da >= 0 && db < 0)) {
        const t = da / (da - db);
        hits.push(add3(a, mul3(sub3(b, a), t)));
      }
    }
    if (hits.length < 2)
      throw fail(
        "the outline is not convex across its long axis",
        op,
        "give a convex outline, or split the plate in two",
      );
    hits.sort((a, b) => dot3(a, cross3(A, N)) - dot3(b, cross3(A, N)));
    return [hits[0], hits[hits.length - 1]];
  };
  const h = p.thickness;
  const mid = p.face === "top" ? -h / 2 : p.face === "bottom" ? h / 2 : 0;
  const taper = p.taper ?? 0;
  // the skin's section frame for a spine along A (as skin.ts builds it)
  const up: Vec3 = Math.abs(A[1]) > 0.95 ? [0, 0, -Math.sign(A[1])] : [0, 1, 0];
  const V = unit3(sub3(up, mul3(A, dot3(up, A))));
  const U = cross3(V, A);
  const start = add3(add3(c, mul3(A, S[0])), mul3(N, mid));
  const sections: SkinSection[] = S.map((s, si) => {
    const [P1, P2] = chord(s);
    const o = add3(c, mul3(A, s));
    const w = Math.hypot(...sub3(P2, P1));
    const k = Math.min(taper, 0.4 * w);
    const dir = unit3(sub3(P2, P1));
    const edge = 0.3 * h * (taper > 0 ? 1 : 10 / 3);
    const pts: Vec3[] =
      taper > 0
        ? [
            add3(P1, mul3(N, edge / 2)),
            add3(add3(P1, mul3(dir, k)), mul3(N, h / 2)),
            add3(add3(P2, mul3(dir, -k)), mul3(N, h / 2)),
            add3(P2, mul3(N, edge / 2)),
            add3(P2, mul3(N, -edge / 2)),
            add3(add3(P2, mul3(dir, -k)), mul3(N, -h / 2)),
            add3(add3(P1, mul3(dir, k)), mul3(N, -h / 2)),
            add3(P1, mul3(N, -edge / 2)),
          ]
        : [
            add3(P1, mul3(N, h / 2)),
            add3(P2, mul3(N, h / 2)),
            add3(P2, mul3(N, -h / 2)),
            add3(P1, mul3(N, -h / 2)),
          ];
    const base = add3(o, mul3(N, mid));
    return {
      name: `st${si + 1}`,
      at: s - S[0],
      points: pts.map((q, i) => {
        const r = sub3(q, base);
        return { at: [dot3(r, U), dot3(r, V)] as V2, name: `p${i}` };
      }),
    };
  });
  return {
    spine: { start, dir: A, length: S[S.length - 1] - S[0] },
    sections,
    detail: p.detail,
  };
}

const add3 = (a: Vec3, b: Vec3): Vec3 => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
];
const sub3 = (a: Vec3, b: Vec3): Vec3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
const mul3 = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit3 = (a: Vec3): Vec3 =>
  mul3(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));
