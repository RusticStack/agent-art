// Skins stated THROUGH lifted lines (3D polylines, metres): each section's corners are where the
// lines cross the station plane (z = station), mirrored to the other side for lines off the
// centre plane; what one view cannot show (the underside) is added by a stated rule. The section
// corners are named after the lines, so the chines of the skin run on the lines.
// Plates are in plate.ts.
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
