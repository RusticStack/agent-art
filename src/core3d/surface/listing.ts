// What the surface statements can name, in one reply: bodies, the operations (parts) of each with
// their kind and form, and regions with their kind and role, counted and sized, filtered by the
// same selector the statements take. Short by default (`limit` lines).
//
// Forms are measured on each operation's top face (the regions whose role is `top`; of a two-sided
// part, the larger side): round when 4 pi area / perimeter² is 0.9 or more, the diameter of the
// circle of the same area, the long and short side, and a recess when a pocket, hole or opening
// is placed on that part's own faces.

import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { V3 } from "./topology.ts";
import { topology } from "./topology.ts";
import type { Topology } from "./topology.ts";
import {
  bodyOf,
  kindOf,
  nearestNames,
  opOfName,
  resolve,
  roleOf,
} from "./select.ts";
import type { Form, Selector } from "./select.ts";

/** Roundness from which an outline counts as round (a square is 0.785, a 24-gon 0.99). */
export const ROUND = 0.9;

type Op = {
  id: string;
  kind: string;
  stage?: string;
  inputs: string[];
  params?: unknown;
};

/** The form of every operation that has a top face (round, diameter, size, recess). */
export function formsOf(
  mesh: RegionMesh,
  ops: Op[],
  topo?: Topology,
): Map<string, Form> {
  const t = topo ?? topology(mesh);
  const names = mesh.regions.map((g) => g.name);
  // top faces grouped per operation and per face (pieces `#N` together)
  const faceOf = (n: string) => n.replace(/#\d+$/, "");
  const group = new Map<string, Map<string, Set<number>>>();
  names.forEach((n, r) => {
    if (roleOf(n) !== "top") return;
    const op = opOfName(n);
    let g = group.get(op);
    if (!g) group.set(op, (g = new Map()));
    const f = faceOf(n);
    let s = g.get(f);
    if (!s) g.set(f, (s = new Set()));
    s.add(r);
  });
  const recessed = new Set<string>();
  for (const o of ops) {
    if (!/pocket|hole|opening|recess|socket|slot/.test(o.kind)) continue;
    const face = (o.params as { face?: unknown } | undefined)?.face;
    if (typeof face === "string" && face.includes(":"))
      recessed.add(opOfName(face));
  }
  // triangles per region
  const T = mesh.triangles.length / 3;
  const tris: number[][] = names.map(() => []);
  for (let k = 0; k < T; k++) tris[mesh.region[k]].push(k);
  const P = mesh.positions,
    tr = mesh.triangles;
  const out = new Map<string, Form>();
  for (const [op, faces] of group) {
    let best: { A: number; L: number; size: [number, number] } | null = null;
    for (const set of faces.values()) {
      let A = 0,
        L = 0;
      const n: V3 = [0, 0, 0];
      const list: number[] = [];
      for (const r of set) list.push(...tris[r]);
      for (const k of list) {
        A += t.area[k];
        for (let q = 0; q < 3; q++) n[q] += t.normal[k * 3 + q] * t.area[k];
        for (let e = 0; e < 3; e++) {
          const q = t.nb[k * 3 + e];
          if (q >= 0 && set.has(mesh.region[q])) continue;
          const a = tr[k * 3 + e] * 3,
            c = tr[k * 3 + ((e + 1) % 3)] * 3;
          L += Math.hypot(
            P[a] - P[c],
            P[a + 1] - P[c + 1],
            P[a + 2] - P[c + 2],
          );
        }
      }
      if (!(A > 0) || !(L > 0)) continue;
      // extent in the face's plane along its two main directions
      const nl = Math.hypot(...n) || 1;
      const nn = n.map((v) => v / nl) as V3;
      const ref: V3 = Math.abs(nn[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const d = ref[0] * nn[0] + ref[1] * nn[1] + ref[2] * nn[2];
      const u0 = ref.map((v, q) => v - d * nn[q]) as V3;
      const ul = Math.hypot(...u0) || 1;
      const u = u0.map((v) => v / ul) as V3;
      const w: V3 = [
        nn[1] * u[2] - nn[2] * u[1],
        nn[2] * u[0] - nn[0] * u[2],
        nn[0] * u[1] - nn[1] * u[0],
      ];
      const pts: [number, number][] = [];
      for (const k of list)
        for (let q = 0; q < 3; q++) {
          const v = tr[k * 3 + q] * 3;
          pts.push([
            P[v] * u[0] + P[v + 1] * u[1] + P[v + 2] * u[2],
            P[v] * w[0] + P[v + 1] * w[1] + P[v + 2] * w[2],
          ]);
        }
      // the smallest box over 90 turns of 2 degrees: its sides
      let box: [number, number] = [Infinity, Infinity];
      for (let a = 0; a < 90; a += 2) {
        const c = Math.cos((a * Math.PI) / 180),
          s = Math.sin((a * Math.PI) / 180);
        let x0 = Infinity,
          x1 = -Infinity,
          y0 = Infinity,
          y1 = -Infinity;
        for (const [x, y] of pts) {
          const X = x * c + y * s,
            Y = -x * s + y * c;
          if (X < x0) x0 = X;
          if (X > x1) x1 = X;
          if (Y < y0) y0 = Y;
          if (Y > y1) y1 = Y;
        }
        if ((x1 - x0) * (y1 - y0) < box[0] * box[1]) box = [x1 - x0, y1 - y0];
      }
      const size: [number, number] = [
        Math.max(...box) * 1000,
        Math.min(...box) * 1000,
      ];
      // roundness and diameter from the outline's hull: a recess cut into the top leaves them as they are
      const hull = hull2(pts);
      let HA = 0,
        HL = 0;
      for (let i = 0; i < hull.length; i++) {
        const p = hull[i],
          q = hull[(i + 1) % hull.length];
        HA += p[0] * q[1] - q[0] * p[1];
        HL += Math.hypot(q[0] - p[0], q[1] - p[1]);
      }
      HA = Math.abs(HA) / 2;
      if (!best || A > best.A) best = { A: HA, L: HL, size };
    }
    if (!best) continue;
    const roundness = Math.min(1, (4 * Math.PI * best.A) / best.L ** 2);
    out.set(op, {
      roundness,
      round: roundness >= ROUND,
      diameter_mm: 2 * Math.sqrt(best.A / Math.PI) * 1000,
      size_mm: best.size,
      recess: recessed.has(op),
    });
  }
  return out;
}

/** Convex hull of 2D points (monotone chain). */
function hull2(p: [number, number][]): [number, number][] {
  const s = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (s.length < 3) return s;
  const cr = (o: number[], a: number[], b: number[]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [],
    up: [number, number][] = [];
  for (const q of s) {
    while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0)
      lo.pop();
    lo.push(q);
  }
  for (let i = s.length - 1; i >= 0; i--) {
    const q = s[i];
    while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0)
      up.pop();
    up.push(q);
  }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

/** A form in words: `round 4.5 mm` or `9.5 x 2.6 mm`, with `, recess`. */
export function formText(f: Form | undefined): string {
  if (!f) return "";
  const s = f.round
    ? `round ${f.diameter_mm.toFixed(1)} mm`
    : `${f.size_mm[0].toFixed(1)} x ${f.size_mm[1].toFixed(1)} mm`;
  return f.recess ? `${s}, recess` : s;
}

export interface ListOptions extends Selector {
  /** What one line is: a body, an operation (a part, with its form) or a region. */
  by?: "body" | "op" | "region";
  /** Lines at most (default 20). */
  limit?: number;
}

export interface ListRow {
  name: string;
  body: string;
  kind: string;
  role?: string;
  regions: number;
  pieces?: number;
  /** mm². */
  area: number;
  /** World box, metres. */
  min: V3;
  max: V3;
  form?: Form;
}

/**
 * Bodies, operations or regions of the mesh with counts, areas and boxes, filtered by a selector
 * (body, region, face, kind, role, name, round, diameter_mm, recess). Default: by body without a
 * filter, by operation with a body, kind or form filter, by region with a role or name filter.
 */
export function listSurface(
  mesh: RegionMesh,
  ctx: {
    owners?: Map<string, string>;
    kinds?: Map<string, string>;
    forms?: Map<string, Form>;
  },
  opts: ListOptions = {},
): { rows: ListRow[]; total: number; text: string } {
  const { by: byOpt, limit = 20, ...sel } = opts;
  const names = mesh.regions.map((g) => g.name);
  const filtered = Object.values(sel).some((v) => v !== undefined);
  let keep: Set<number>;
  let unmatched: string[] = [];
  if (filtered) {
    const r = resolve(names, sel, ctx);
    if (r.missing.length && !r.regions.size)
      return {
        rows: [],
        total: 0,
        text: `list: nothing matches ${r.missing.join(", ")}`,
      };
    keep = r.regions;
    unmatched = r.missing;
  } else keep = new Set(names.map((_, i) => i));
  const by =
    byOpt ??
    (!filtered
      ? "body"
      : sel.role !== undefined ||
          sel.name !== undefined ||
          sel.region !== undefined ||
          sel.face !== undefined
        ? "region"
        : "op");
  // area and box per region
  const R = names.length;
  const area = new Float64Array(R);
  const lo = names.map(() => [Infinity, Infinity, Infinity] as V3);
  const hi = names.map(() => [-Infinity, -Infinity, -Infinity] as V3);
  const P = mesh.positions,
    tr = mesh.triangles;
  for (let k = 0; k < tr.length / 3; k++) {
    const r = mesh.region[k];
    if (!keep.has(r)) continue;
    const a = tr[k * 3] * 3,
      b = tr[k * 3 + 1] * 3,
      c = tr[k * 3 + 2] * 3;
    const ux = P[b] - P[a],
      uy = P[b + 1] - P[a + 1],
      uz = P[b + 2] - P[a + 2];
    const wx = P[c] - P[a],
      wy = P[c + 1] - P[a + 1],
      wz = P[c + 2] - P[a + 2];
    area[r] +=
      Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
    for (const v of [a, b, c])
      for (let q = 0; q < 3; q++) {
        if (P[v + q] < lo[r][q]) lo[r][q] = P[v + q];
        if (P[v + q] > hi[r][q]) hi[r][q] = P[v + q];
      }
  }
  const rows = new Map<string, ListRow>();
  for (const r of keep) {
    const n = names[r];
    const body = bodyOf(n, ctx.owners);
    const op = opOfName(n);
    const key =
      by === "body" ? body : by === "op" ? op : n.replace(/#\d+$/, "");
    let row = rows.get(key);
    if (!row)
      rows.set(
        key,
        (row = {
          name: key,
          body,
          kind:
            by === "body"
              ? ""
              : by === "op"
                ? (ctx.kinds?.get(op) ?? kindOf(n, ctx.kinds))
                : kindOf(n, ctx.kinds),
          role: by === "region" ? roleOf(n) : undefined,
          regions: 0,
          pieces: by === "region" ? 0 : undefined,
          area: 0,
          min: [Infinity, Infinity, Infinity],
          max: [-Infinity, -Infinity, -Infinity],
          form: by === "op" ? ctx.forms?.get(op) : undefined,
        }),
      );
    row.regions++;
    if (row.pieces !== undefined) row.pieces++;
    row.area += area[r] * 1e6;
    for (let q = 0; q < 3; q++) {
      row.min[q] = Math.min(row.min[q], lo[r][q]);
      row.max[q] = Math.max(row.max[q], hi[r][q]);
    }
  }
  const all = [...rows.values()].sort(
    (a, b) => b.area - a.area || (a.name < b.name ? -1 : 1),
  );
  const mm = (v: number) => (v * 1000).toFixed(1);
  const boxText = (r: ListRow) =>
    `${mm(r.max[0] - r.min[0])} x ${mm(r.max[1] - r.min[1])} x ${mm(r.max[2] - r.min[2])} mm at [${[0, 1, 2].map((q) => mm((r.min[q] + r.max[q]) / 2)).join(", ")}] mm`;
  const areaText = (a: number) =>
    a >= 100 ? `${(a / 100).toFixed(1)} cm²` : `${a.toFixed(1)} mm²`;
  const shown = all.slice(0, limit);
  const what = by === "body" ? "bodies" : by === "op" ? "parts" : "regions";
  const filterText = filtered
    ? ` matching ${Object.entries(sel)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${k} ${JSON.stringify(v)}`)
        .join(", ")}`
    : "";
  const lines = [
    `list: ${all.length} ${what}${filterText}, largest first${all.length > limit ? `; ${limit} shown (limit)` : ""}`,
  ];
  // names of the filter that match nothing (the others are listed)
  for (const m of unmatched)
    lines.push(
      `  ${m} matches nothing (near by spelling: ${nearestNames(names, m.slice(m.indexOf('"') + 1, -1), 3).join(", ")})`,
    );
  for (const r of shown) {
    if (by === "body")
      lines.push(
        `  ${r.name} | ${r.regions} regions | ${areaText(r.area)} | ${boxText(r)}`,
      );
    else if (by === "op")
      lines.push(
        `  ${r.name} | ${r.kind} on ${r.body} | ${r.regions} regions | ${areaText(r.area)}${r.form ? ` | ${formText(r.form)}` : ""} | ${boxText(r)}`,
      );
    else
      lines.push(
        `  ${r.name}${r.pieces && r.pieces > 1 ? ` (${r.pieces} pieces)` : ""} | ${r.kind}, role ${r.role || "-"} on ${r.body} | ${areaText(r.area)} | ${boxText(r)}`,
      );
  }
  if (all.length > limit)
    lines.push(
      `  ... ${all.length - limit} more: filter (body, kind, role, name, round, diameter_mm) or raise limit`,
    );
  else if (by === "body")
    lines.push(`next: list { body: "<name>" } for its parts and their forms`);
  return { rows: all, total: all.length, text: lines.join("\n") };
}
