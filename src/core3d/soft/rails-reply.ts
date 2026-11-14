// The numbers of a rails body (soft/rails.ts) for its reply: cells (merged where two rails run
// together, vanished where both ends of a cell meet), panels flat and split, the least face angle
// outside merged cells (and the merged cells apart), the largest and smallest panel, the dihedral
// along each rail as built, and where rails run together.
// Axes: metres, Y up, the body faces +Z, its left is +X.
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { faceAngles } from "../kernel/mesh/face-angles.ts";
import type { RailsTri } from "./rails.ts";

export interface RailsMeasure {
  /** Station cells a side with area (quads and merged triangles), merged, vanished, flat, split. */
  cells: number;
  quads: number;
  merged: number;
  vanished: number;
  /** Cells left out where the body shares a rail (both open sides). */
  dropped: number;
  flat: number;
  split: number;
  /** Least flat-face angle outside merged cells (degrees) and where. */
  least: number;
  leastAt: Vec3;
  /** Merged cells: least angle and how many under 10 degrees. */
  mergedLeast: number;
  mergedUnder10: number;
  /** Faces under 10 degrees outside merged cells. */
  under10: number;
  largest: { area: number; at: Vec3 };
  smallest: { area: number; at: Vec3 };
  /** Per rail: dihedral least / median / most along it (degrees), its edges. */
  dihedral: {
    rail: string;
    least: number;
    median: number;
    most: number;
    edges: number;
  }[];
  together: string[];
  lines: string[];
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r1 = (v: number) => Math.round(v * 10) / 10;

export function measureRails(a: {
  op: string;
  names: string[];
  folds: ("sharp" | "soft")[];
  mirror: boolean;
  rings: Vec3[][];
  first: number;
  zs: number[];
  /** This body's triangles (the +x half when mirrored), dropped ones flagged. */
  tris: RailsTri[];
  kept: (t: RailsTri) => boolean;
  pos: (v: number) => Vec3;
  id: (p: Vec3) => number;
  mesh: RegionMesh;
}): RailsMeasure {
  const R = a.names.length;
  const strips = a.mirror ? R - 1 : R;
  const S = a.zs.length - 1;
  const rowsLo = a.first;
  const rowsHi = a.first + S - 1;
  // per station cell: its triangles
  const byCell = new Map<string, RailsTri[]>();
  for (const t of a.tris) {
    if (t.strip === undefined || t.row === undefined) continue;
    if (t.row < rowsLo || t.row > rowsHi) continue;
    const k = `${t.strip},${t.row}`;
    const l = byCell.get(k);
    if (l) l.push(t);
    else byCell.set(k, [t]);
  }
  let quads = 0;
  let merged = 0;
  let dropped = 0;
  let flat = 0;
  let split = 0;
  for (const l of byCell.values()) {
    if (l.some((t) => t.drop)) dropped++;
    if (l.some((t) => t.merged)) merged++;
    else {
      quads++;
      if (l[0].flat) flat++;
      else split++;
    }
  }
  const total = strips * S;
  const vanished = total - quads - merged;
  // panels: a flat quad is one, a split quad two, a merged cell one
  const area = (t: RailsTri) => {
    const [p, q, r] = t.v.map(a.pos);
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const w = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    return (
      Math.hypot(
        u[1] * w[2] - u[2] * w[1],
        u[2] * w[0] - u[0] * w[2],
        u[0] * w[1] - u[1] * w[0],
      ) / 2
    );
  };
  const mid = (ts: RailsTri[]): Vec3 => {
    const c: Vec3 = [0, 0, 0];
    let n = 0;
    for (const t of ts)
      for (const v of t.v) {
        const p = a.pos(v);
        for (let k = 0; k < 3; k++) c[k] += p[k];
        n++;
      }
    return c.map((x) => r3(x / n)) as Vec3;
  };
  let largest = { area: -1, at: [0, 0, 0] as Vec3 };
  let smallest = { area: Infinity, at: [0, 0, 0] as Vec3 };
  const panel = (ts: RailsTri[]) => {
    const A = ts.reduce((s, t) => s + area(t), 0);
    if (A > largest.area) largest = { area: A, at: mid(ts) };
    if (A < smallest.area) smallest = { area: A, at: mid(ts) };
  };
  for (const l of byCell.values()) {
    if (l.some((t) => t.drop)) continue;
    if (l[0].flat || l.some((t) => t.merged)) panel(l);
    else for (const t of l) panel([t]);
  }
  if (!Number.isFinite(smallest.area)) smallest = { area: 0, at: [0, 0, 0] };
  // least face angles: outside merged cells, and the merged ones apart
  const P = a.mesh.positions;
  const outside: number[] = [];
  const inMerged: number[] = [];
  for (const t of a.tris) {
    if (!a.kept(t)) continue;
    (t.merged ? inMerged : outside).push(...t.v);
  }
  const fo = faceAngles(P, outside);
  const fm = inMerged.length ? faceAngles(P, inMerged) : null;
  // dihedral along each rail (station rows), on the finished mesh
  const owner = new Map<string, number[]>();
  const T = a.mesh.triangles;
  const ek = (x: number, y: number) => (x < y ? `${x},${y}` : `${y},${x}`);
  for (let t = 0; t < T.length / 3; t++)
    for (let e = 0; e < 3; e++) {
      const k = ek(T[t * 3 + e], T[t * 3 + ((e + 1) % 3)]);
      const l = owner.get(k);
      if (l) l.push(t);
      else owner.set(k, [t]);
    }
  const normal = (t: number): Vec3 => {
    const p = [0, 1, 2].map((k) => {
      const v = T[t * 3 + k];
      return [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
    });
    const u = [0, 1, 2].map((k) => p[1][k] - p[0][k]);
    const w = [0, 1, 2].map((k) => p[2][k] - p[0][k]);
    const n: Vec3 = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ];
    const l = Math.hypot(...n) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  const dihedral: RailsMeasure["dihedral"] = [];
  for (let r = 0; r < R; r++) {
    const ds: number[] = [];
    for (let k = rowsLo; k <= rowsHi; k++) {
      const v0 = a.id(a.rings[k][r]);
      const v1 = a.id(a.rings[k + 1][r]);
      if (v0 === v1) continue;
      const l = owner.get(ek(v0, v1));
      if (!l || l.length !== 2) continue;
      const n1 = normal(l[0]);
      const n2 = normal(l[1]);
      ds.push(
        (Math.acos(
          Math.max(
            -1,
            Math.min(1, n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]),
          ),
        ) *
          180) /
          Math.PI,
      );
    }
    if (!ds.length) continue;
    ds.sort((x, y) => x - y);
    dihedral.push({
      rail: a.names[r],
      least: r1(ds[0]),
      median: r1(ds[Math.floor(ds.length / 2)]),
      most: r1(ds[ds.length - 1]),
      edges: ds.length,
    });
  }
  // rails running together: neighbours sharing their point at stations, and rings at one point
  const together: string[] = [];
  const st = (k: number) => a.zs[k - a.first];
  for (let i = 0; i < strips; i++) {
    const j = (i + 1) % R;
    const at: number[] = [];
    for (let k = a.first; k <= a.first + S; k++)
      if (a.id(a.rings[k][i]) === a.id(a.rings[k][j])) at.push(k);
    if (!at.length) continue;
    // runs of neighbouring stations
    const runs: [number, number][] = [];
    for (const k of at) {
      const last = runs[runs.length - 1];
      if (last && last[1] === k - 1) last[1] = k;
      else runs.push([k, k]);
    }
    together.push(
      `${a.names[i]} with ${a.names[j]} ${runs
        .map(([x, y]) =>
          x === y ? `at z ${r3(st(x))}` : `z ${r3(st(x))} to ${r3(st(y))}`,
        )
        .join(", ")}`,
    );
  }
  for (let k = a.first; k <= a.first + S; k++) {
    const ids = new Set(a.rings[k].map(a.id));
    if (ids.size === 1)
      together.push(`all rails meet at z ${r3(st(k))} (a point)`);
  }
  const lines = [
    `panels: ${quads} quads (${flat} flat, one panel each; ${split} split along the diagonal their strip agrees on), ${merged} merged cells (triangles); largest ${r3(largest.area)} m2 at [${largest.at.join(", ")}], smallest ${r3(smallest.area)} m2 at [${smallest.at.join(", ")}]`,
    `least face angle ${r1(fo.least)} deg at [${fo.at.map(r3).join(", ")}], ${fo.under10} faces under 10 deg (outside merged cells)${fm ? `; merged cells: least ${r1(fm.least)} deg, ${fm.under10} under 10 deg` : ""}`,
    `folds (dihedral along each rail, least / median / most): ${dihedral
      .map(
        (d) =>
          `${d.rail}${a.folds[a.names.indexOf(d.rail)] === "soft" ? " (soft)" : ""} ${d.least} / ${d.median} / ${d.most} deg`,
      )
      .join("; ")}`,
  ];
  return {
    cells: quads + merged,
    quads,
    merged,
    vanished,
    dropped,
    flat,
    split,
    least: fo.least,
    leastAt: fo.at,
    mergedLeast: fm?.least ?? 180,
    mergedUnder10: fm?.under10 ?? 0,
    under10: fo.under10,
    largest,
    smallest,
    dihedral,
    together,
    lines,
  };
}
