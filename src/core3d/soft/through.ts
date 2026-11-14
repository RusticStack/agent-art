// Skins stated THROUGH lifted lines (3D polylines, metres): each section's corners are where the
// lines cross the station plane (z = station), mirrored to the other side for lines off the
// centre plane; what one view cannot show (the underside) is added by a stated rule. The section
// corners are named after the lines, so the chines of the skin run on the lines.
// Plates are in plate.ts.
import { KernelError } from "../kernel/exact/errors.ts";
import type { Vec3 } from "../kernel/mesh/types.ts";
import { metres } from "./geom.ts";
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
  /** corners_from: a point within this distance of a line station takes that station, metres (default 10 % of the body's length). */
  snap?: number;
  /** corners_from: points whose z differ by less than this are one station, metres (default: found from the gaps along z). */
  group?: number;
  /** The top bulges by this height over its highest corners: one more corner line on the centre, named "crown". */
  crown?: number;
  /** More corner lines on each side: a fraction of the way down the section (0 top, 1 bottom) and a distance out, metres; named "flank1_l", "flank1_r", ... */
  flank?: { at: number; out: number }[];
}

/** The section's outer x on its left (+x) side at height y, from the corners in angle order. */
function outerAt(cs: Corner[], y: number): number | null {
  const c: V2 = [
    cs.reduce((a, q) => a + q.at[0], 0) / cs.length,
    cs.reduce((a, q) => a + q.at[1], 0) / cs.length,
  ];
  const ring = cs
    .slice()
    .sort(
      (a, b) =>
        Math.atan2(a.at[1] - c[1], a.at[0] - c[0]) -
        Math.atan2(b.at[1] - c[1], b.at[0] - c[0]),
    );
  let best: number | null = null;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i].at;
    const b = ring[(i + 1) % ring.length].at;
    if ((a[1] - y) * (b[1] - y) > 0 || a[1] === b[1]) continue;
    const x = a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]);
    if (best === null || x > best) best = x;
  }
  return best;
}

/** Crown and flank corners added to a station's corners (see ThroughSpec). */
function addShape(
  cs: Corner[],
  crown: number | undefined,
  flank: { at: number; out: number }[],
  mirror: boolean,
  op: string,
): string | null {
  let skipped: string | null = null;
  const top = Math.max(...cs.map((q) => q.at[1]));
  const bottom = Math.min(...cs.map((q) => q.at[1]));
  const flanks: Corner[] = [];
  flank.forEach((f, i) => {
    if (!(f.at > 0 && f.at < 1) || !Number.isFinite(f.out))
      throw fail(
        `flank ${i + 1}: "at" is a fraction of the way down between 0 and 1 (not either end), "out" metres`,
        op,
        "flank: [{ at: 0.4, out: 0.1 }]",
      );
    const y = top - f.at * (top - bottom);
    const x = outerAt(cs, y);
    if (x === null) return;
    const at: V2 = [Math.max(0, x) + f.out, y];
    const nm = `flank${i + 1}`;
    flanks.push({
      name: mirror ? `${nm}_l` : nm,
      at,
      assumed: `flank ${f.at} down, ${f.out} m out`,
    });
    if (mirror)
      flanks.push({
        name: `${nm}_r`,
        at: [-at[0], y],
        assumed: `flank ${f.at} down, ${f.out} m out (mirrored)`,
      });
  });
  if (crown !== undefined) {
    if (!(crown > 0))
      throw fail("crown is a height above 0 m", op, "crown: 0.15");
    if (!mirror)
      throw fail(
        "a crown lies on the centre plane: only for a body mirrored about it",
        op,
        "leave crown out for a body off the centre plane (mirror: false)",
      );
    const onTop = cs.find(
      (q) => Math.abs(q.at[0]) < 1e-3 && q.at[1] >= top - 1e-6,
    );
    if (onTop) skipped = onTop.name;
    else
      cs.push({
        name: "crown",
        at: [0, top + crown],
        assumed: `crown ${crown} m`,
      });
  }
  cs.push(...flanks);
  return skipped;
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

/**
 * Stations at every point of every line (so no span between stations cuts a line's corner) and
 * where the lines bend, merged where they lie within 2 % of the span of each other.
 */
export function autoStations(lines: Vec3[][]): number[] {
  const zs: number[] = [];
  let lo = Infinity;
  let hi = -Infinity;
  for (const l of lines) {
    for (const p of l) {
      lo = Math.min(lo, p[2]);
      hi = Math.max(hi, p[2]);
      zs.push(p[2]);
    }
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
  // clusters no wider than the tolerance (no drift along a densely traced line); the ends exact
  const groups: number[][] = [];
  for (const z of zs) {
    const g = groups[groups.length - 1];
    if (g && z - g[0] <= tol) g.push(z);
    else groups.push([z]);
  }
  const out = groups.map((g) =>
    g[0] === lo
      ? lo
      : g[g.length - 1] === hi
        ? hi
        : g.reduce((a, b) => a + b, 0) / g.length,
  );
  if (out.length) {
    out[0] = lo;
    out[out.length - 1] = hi;
  }
  return out;
}

type Corner = { name: string; at: V2; assumed?: string };

/**
 * Single points grouped into stations along z: neighbours closer than `tol` are one station.
 * Without `tol` it is found from the gaps: the gaps are sorted and the station gap is the first
 * one at least twice the next smaller (a natural break), and never under 5 % of the span. Returns
 * each station (the mean z of its points), its points and spread, the tolerance used, and the
 * points that lie between two stations (farther from their station's mean than a third of the way
 * to the next one).
 */
export function groupStations(
  pts: { name: string; z: number }[],
  tol?: number,
): {
  groups: { z: number; names: string[]; spread: number }[];
  tol: number;
  found: boolean;
  between: {
    name: string;
    z: number;
    from: number;
    to: number;
    alone?: boolean;
  }[];
} {
  const s = pts.slice().sort((a, b) => a.z - b.z);
  if (!s.length)
    return { groups: [], tol: tol ?? 0, found: tol === undefined, between: [] };
  const span = s[s.length - 1].z - s[0].z;
  let t = tol;
  if (t === undefined) {
    const gaps = s
      .slice(1)
      .map((p, i) => p.z - s[i].z)
      .sort((a, b) => b - a);
    t = 0.05 * span;
    for (let i = 0; i + 1 < gaps.length; i++)
      if (gaps[i] >= 2 * Math.max(gaps[i + 1], 1e-6)) {
        // split at gaps over the break: the tolerance is just under it
        t = Math.max(t, (gaps[i] + gaps[i + 1]) / 2);
        break;
      }
  }
  const cl: { name: string; z: number }[][] = [[s[0]]];
  for (const p of s.slice(1)) {
    const c = cl[cl.length - 1];
    if (p.z - c[c.length - 1].z <= t) c.push(p);
    else cl.push([p]);
  }
  const groups = cl.map((c) => {
    const z = c.reduce((a, p) => a + p.z, 0) / c.length;
    return {
      z,
      names: c.map((p) => p.name),
      spread: Math.max(...c.map((p) => Math.abs(p.z - z))),
    };
  });
  const between: {
    name: string;
    z: number;
    from: number;
    to: number;
    alone?: boolean;
  }[] = [];
  const many = groups.filter((g) => g.names.length > 1).length >= 2;
  groups.forEach((g, i) => {
    // a lone point between stations of several points: a station of its own, said so
    if (many && g.names.length === 1 && groups[i - 1] && groups[i + 1]) {
      between.push({
        name: g.names[0],
        z: g.z,
        from: groups[i - 1].z,
        to: groups[i + 1].z,
        alone: true,
      });
      return;
    }
    for (const n of g.names) {
      const z = s.find((p) => p.name === n)!.z;
      const nb = z < g.z ? groups[i - 1] : groups[i + 1];
      if (!nb) continue;
      if (Math.abs(z - g.z) > Math.abs(nb.z - g.z) / 3)
        between.push({ name: n, z, from: g.z, to: nb.z });
    }
  });
  return { groups, tol: t, found: tol === undefined, between };
}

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
  const report: string[] = [];
  const crownSkipped = new Set<string>();
  let S: number[];
  if (spec.stations) S = spec.stations.slice().sort((a, b) => a - b);
  else {
    const withKeel = keel ? [...lines, keel] : lines;
    const base = withKeel.length ? autoStations(withKeel) : [];
    // single points snap to the nearest line station within `snap` (default 10 % of the body's
    // length); the others are clustered within 5 % of their span into stations of their own
    let lo = Infinity;
    let hi = -Infinity;
    for (const z of [...base, ...singles.map((p) => p.at[2])]) {
      lo = Math.min(lo, z);
      hi = Math.max(hi, z);
    }
    const snap = spec.snap ?? 0.1 * (hi - lo);
    const own: number[] = [];
    const snapped: string[] = [];
    for (const p of singles) {
      if (!base.length) {
        own.push(p.at[2]);
        continue;
      }
      const near = base.reduce((a, b) =>
        Math.abs(b - p.at[2]) < Math.abs(a - p.at[2]) ? b : a,
      );
      const d = Math.abs(near - p.at[2]);
      if (d <= snap) {
        if (d > 1e-3) snapped.push(`${p.name} ${metres(d)}`);
      } else own.push(p.at[2]);
    }
    const ownPts = singles.filter((p) => own.includes(p.at[2]));
    const G = groupStations(
      ownPts.map((p) => ({ name: p.name, z: p.at[2] })),
      spec.group,
    );
    S = [...base, ...G.groups.map((g) => g.z)].sort((a, b) => a - b);
    void clusterZ;
    if (singles.length && base.length)
      report.push(
        `corners_from: points snap to the nearest station within ${metres(snap)}${spec.snap === undefined ? " (10 % of the body's length; snap: m to change)" : ""}${snapped.length ? `; snapped ${snapped.join(", ")}` : ""}${own.length ? `; ${own.length} farther made stations of their own` : ""}.`,
      );
    if (G.groups.length)
      report.push(
        `corners_from: ${G.groups.length} station${G.groups.length > 1 ? "s" : ""} from ${ownPts.length} points (points within ${metres(G.tol)} along z are one station${G.found ? ", found from the gaps; group: m to state it" : ", stated"}): ${G.groups.map((g) => `z ${g.z.toFixed(2)} m: ${g.names.join(", ")}${g.names.length > 1 ? ` (spread ${metres(g.spread)})` : ""}`).join("; ")}.`,
        ...G.between.map(
          (b) =>
            `corners_from: ${b.name} at z ${b.z.toFixed(2)} m lies between the stations at ${b.from.toFixed(2)} and ${b.to.toFixed(2)} m: ${b.alone ? "made a station of its own" : `taken at ${b.from.toFixed(2)}`}; state group: m, or move or drop the point.`,
        ),
      );
  }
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
  // corners closer than this are one point: a station where every line meets is a point end
  const meetTol = Math.max(2e-3, 0.005 * (S[S.length - 1] - S[0]));
  const buildAt = (s: number, si: number): { sec: SkinSection; meet?: V2 } => {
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
    {
      const all = [...cs.map((c) => c.at)];
      if (keel) {
        const kp = crossAt(keel, s) ?? endNear(keel, s);
        all.push([0, kp[1]]);
      }
      if (
        all.length >= 2 &&
        all.every(
          (q) => Math.hypot(q[0] - all[0][0], q[1] - all[0][1]) <= meetTol,
        )
      ) {
        const m: V2 = [
          all.reduce((a, q) => a + q[0], 0) / all.length,
          all.reduce((a, q) => a + q[1], 0) / all.length,
        ];
        return { sec: { name: `st${si + 1}`, at: s }, meet: m };
      }
    }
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
    // more shape between the lines: a crown on the centre and flank corners on both sides
    if (spec.crown !== undefined || spec.flank?.length) {
      const on = addShape(cs, spec.crown, spec.flank ?? [], mirror, op);
      if (on) crownSkipped.add(on);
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
    return { sec: { name: `st${si + 1}`, at: s, offset: off, points: pts } };
  };
  const built = S.map(buildAt);
  // stations where every line meets in one point: point ends made by the tool
  const ends: { start?: EndSpec; end?: EndSpec } = { ...(spec.ends ?? {}) };
  const inner = built.findIndex(
    (b, i) => b.meet && i > 0 && i < built.length - 1,
  );
  if (inner >= 0)
    throw fail(
      `every line meets in one point at station ${inner + 1} (z ${S[inner].toFixed(3)} m), inside the body: a skin cannot pass through a point`,
      op,
      "make two bodies that meet there, or end the lines before that station",
    );
  let keep = built;
  const pointEnd = (
    which: "start" | "end",
    b: (typeof built)[0],
    next: (typeof built)[0],
  ) => {
    const len = Math.abs((b.sec.at as number) - (next.sec.at as number));
    if (spec.ends?.[which] !== undefined)
      report.push(
        `the stated ${which === "end" ? "end" : "start"} is replaced: the lines meet in one point there.`,
      );
    ends[which] = { kind: "point", length: len, apex: b.meet! };
    report.push(
      `${which === "end" ? "front" : "rear"} station at z ${(b.sec.at as number).toFixed(3)} m: every line meets at (${b.meet!.map((x) => x.toFixed(3)).join(", ")}) m, made a point end ${metres(len)} long.`,
    );
  };
  if (keep.length > 2 && keep[keep.length - 1].meet) {
    pointEnd("end", keep[keep.length - 1], keep[keep.length - 2]);
    keep = keep.slice(0, -1);
  }
  if (keep.length === 2 && keep[0].meet && !keep[1].meet && built.length > 2) {
    // both ends are points round one station: a second station halfway to the rear point
    const a = keep[0].sec.at as number;
    const b = keep[1].sec.at as number;
    const mid = buildAt((a + b) / 2, -1);
    if (!mid.meet) keep = [keep[0], mid, keep[1]];
  }
  if (keep.length > 2 && keep[0].meet) {
    pointEnd("start", keep[0], keep[1]);
    keep = keep.slice(1);
  }
  if (keep.some((b) => b.meet))
    throw fail(
      "the lines meet in one point at both of only two stations",
      op,
      "give a station between, stations: [z0, z1, z2]",
    );
  if (crownSkipped.size)
    report.push(
      `crown left out where ${[...crownSkipped].join(", ")} already lies on the centre at the top (a traced line is kept as traced; leave ${[...crownSkipped].join(", ")} out of through to have a crown).`,
    );
  const s0 = keep[0].sec.at as number;
  const sL = keep[keep.length - 1].sec.at as number;
  const sections = keep.map((b) => ({
    ...b.sec,
    at: (b.sec.at as number) - s0,
  }));
  return {
    spec: {
      spine: {
        start: [0, 0, s0],
        dir: [0, 0, 1],
        length: sL - s0,
      },
      sections,
      between: spec.between,
      ends,
      // default spacing from the body's own size (its widest section about its own middle and
      // its length), so a small part is not meshed as finely as the craft it belongs to
      detail: spec.detail ?? ownDetail(sections, sL - s0),
    },
    report,
  };
}

/** A twenty-fourth of a body's own size: its widest section (about its own middle) or its length. */
function ownDetail(
  sections: { points?: unknown }[],
  length: number,
): number | undefined {
  let ext = length;
  for (const s of sections) {
    const pts = (s.points ?? []) as (
      { at: [number, number] } | [number, number]
    )[];
    const xy = pts.map((p) => (Array.isArray(p) ? p : p.at));
    if (!xy.length) continue;
    const xs = xy.map((p) => p[0]);
    const ys = xy.map((p) => p[1]);
    ext = Math.max(
      ext,
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
    );
  }
  return ext > 0 ? ext / 24 : undefined;
}
