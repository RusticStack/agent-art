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

/**
 * The skin spec through lifted lines: per station the corners found, mirrored, and the underside
 * by its rule. Returns the resolved spec and one report line per station.
 */
export function resolveThrough(
  op: string,
  spec: ThroughSpec,
): { spec: SkinSpec; report: string[] } {
  const names = spec.through;
  if (!Array.isArray(names) || !names.length)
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
  const S = (spec.stations ?? autoStations(keel ? [...lines, keel] : lines))
    .slice()
    .sort((a, b) => a - b);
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

/** A plate through a closed lifted outline: a skin of three sections along the outline's normal. */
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
  let t: Vec3 = [n[0] / nl, n[1] / nl, n[2] / nl];
  if (t[1] < 0) t = [-t[0], -t[1], -t[2]];
  // the skin's own section frame (as skin.ts builds it)
  const up: Vec3 = Math.abs(t[1]) > 0.95 ? [0, 0, -Math.sign(t[1])] : [0, 1, 0];
  const d = up[0] * t[0] + up[1] * t[1] + up[2] * t[2];
  let v: Vec3 = [up[0] - t[0] * d, up[1] - t[1] * d, up[2] - t[2] * d];
  const vl = Math.hypot(v[0], v[1], v[2]);
  v = [v[0] / vl, v[1] / vl, v[2] / vl];
  const u: Vec3 = [
    v[1] * t[2] - v[2] * t[1],
    v[2] * t[0] - v[0] * t[2],
    v[0] * t[1] - v[1] * t[0],
  ];
  const flat: V2[] = O.map((q) => {
    const w = [q[0] - c[0], q[1] - c[1], q[2] - c[2]];
    return [
      w[0] * u[0] + w[1] * u[1] + w[2] * u[2],
      w[0] * v[0] + w[1] * v[1] + w[2] * v[2],
    ];
  });
  const taper = p.taper ?? 0;
  const inset = (pts: V2[], k: number): V2[] => {
    if (k <= 0) return pts;
    let a2 = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      a2 += a[0] * b[1] - b[0] * a[1];
    }
    const s = a2 > 0 ? 1 : -1; // inward normal of an edge (dx, dy) is s * (-dy, dx)
    return pts.map((q, i) => {
      const a = pts[(i - 1 + pts.length) % pts.length];
      const b = pts[(i + 1) % pts.length];
      const n1 = norm2([-(q[1] - a[1]) * s, (q[0] - a[0]) * s]);
      const n2 = norm2([-(b[1] - q[1]) * s, (b[0] - q[0]) * s]);
      const m = norm2([n1[0] + n2[0], n1[1] + n2[1]]);
      const cosh = Math.max(0.35, m[0] * n1[0] + m[1] * n1[1]);
      return [q[0] + (m[0] * k) / cosh, q[1] + (m[1] * k) / cosh];
    });
  };
  const sec = (at: number, pts: V2[]): SkinSection => ({
    at,
    points: pts.map((q, i) => ({ at: q, name: `p${i}` })),
  });
  const h = p.thickness;
  const back = p.face === "top" ? h : p.face === "bottom" ? 0 : h / 2;
  const start: Vec3 = [
    c[0] - t[0] * back,
    c[1] - t[1] * back,
    c[2] - t[2] * back,
  ];
  return {
    spine: { start, dir: t, length: h },
    sections:
      taper > 0
        ? [
            sec(0, inset(flat, taper)),
            sec(h / 2, flat),
            sec(h, inset(flat, taper)),
          ]
        : [sec(0, flat), sec(h, flat)],
    detail: p.detail,
  };
}

function norm2(a: V2): V2 {
  const l = Math.hypot(a[0], a[1]) || 1;
  return [a[0] / l, a[1] / l];
}
