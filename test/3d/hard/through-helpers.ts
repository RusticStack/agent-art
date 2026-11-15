// Helpers for the through-opening tests: a document of statements, a ray against a part's mesh,
// and the genus of its surface (welded mesh, Euler characteristic).
import type { Cad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";

export type Vec3 = [number, number, number];
export type S = {
  id: string;
  kind: string;
  params: unknown;
  inputs?: string[];
};

/** A document: each statement takes the one before it unless it names its inputs. */
export function docOf(steps: S[]) {
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  return addOps(
    d0,
    steps.map((s, i, all) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (i === 0 || s.inputs?.length === 0
        ? "form"
        : s.kind === "finish"
          ? "finish"
          : "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? (i === 0 ? [] : [all[i - 1]!.id]),
      names: [],
    })),
  ).doc;
}

/** Distances along o + t d (t in [t0, t1]) where the ray crosses the part's surface. */
export function rayHits(
  cad: Cad,
  p: Part,
  o: Vec3,
  d: Vec3,
  t0 = -1,
  t1 = 1,
): number[] {
  const m = partMesh(cad, p);
  const P = m.positions;
  const T = m.triangles;
  const out: number[] = [];
  const v = (i: number): Vec3 => [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!];
  const sub = (a: Vec3, b: Vec3): Vec3 => [
    a[0] - b[0],
    a[1] - b[1],
    a[2] - b[2],
  ];
  const cross = (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (let t = 0; t < T.length / 3; t++) {
    const a = v(T[t * 3]!);
    const e1 = sub(v(T[t * 3 + 1]!), a);
    const e2 = sub(v(T[t * 3 + 2]!), a);
    const pv = cross(d, e2);
    const det = dot(e1, pv);
    if (Math.abs(det) < 1e-18) continue;
    const s = sub(o, a);
    const u = dot(s, pv) / det;
    if (u < 0 || u > 1) continue;
    const q = cross(s, e1);
    const w = dot(d, q) / det;
    if (w < 0 || u + w > 1) continue;
    const k = dot(e2, q) / det;
    if (k >= t0 && k <= t1) out.push(k);
  }
  return out.sort((x, y) => x - y);
}

/** The genus of the part's surface: 1 - (V - E + F) / 2 on its mesh welded at 1e-7 m. */
export function genus(cad: Cad, p: Part): number {
  const m = partMesh(cad, p);
  const P = m.positions;
  const key = new Map<string, number>();
  const id: number[] = [];
  for (let i = 0; i < P.length / 3; i++) {
    const k = [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!]
      .map((x) => Math.round(x * 1e7))
      .join(",");
    if (!key.has(k)) key.set(k, key.size);
    id.push(key.get(k)!);
  }
  const edges = new Set<string>();
  let F = 0;
  const T = m.triangles;
  for (let t = 0; t < T.length / 3; t++) {
    const a = id[T[t * 3]!]!;
    const b = id[T[t * 3 + 1]!]!;
    const c = id[T[t * 3 + 2]!]!;
    if (a === b || b === c || c === a) continue;
    F++;
    for (const [x, y] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const)
      edges.add(x < y ? `${x}_${y}` : `${y}_${x}`);
  }
  const used = new Set<number>();
  for (let t = 0; t < T.length; t++) used.add(id[T[t]!]!);
  return 1 - (used.size - edges.size + F) / 2;
}

// ---------- a welding union of bevelled parts (the finish tests and proof) ----------

const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const profile = (id: string, o: unknown, width: number, round = 0): S => ({
  id,
  kind: "profile",
  inputs: [],
  params: {
    outline: o,
    plane: "left",
    width,
    ...(round ? { across: { chamfer: round } } : {}),
  },
});

/** 2n + 3 parts: the base, 2n blocks into its top (two rows), two blocks 0.5 mm over it. */
export function weldSteps(lastTop = 0.05, finish = true, n = 15): S[] {
  const parts: S[] = [profile("base", rect(0, 0, 0.32, 0.04), 0.05, 0.002)];
  for (let k = 0; k < n; k++)
    for (const [row, w] of [
      [0, 0.012],
      [1, 0.03],
    ] as const)
      parts.push(
        profile(
          `b${row}_${k}`,
          rect(
            0.01 + k * 0.02,
            0.038,
            0.022 + k * 0.02,
            row ? 0.046 : k === n - 1 ? lastTop : 0.05,
          ),
          w,
          0.001,
        ),
      );
  // over the base by 0.5 mm: the weld closes the gap
  parts.push(profile("g0", rect(0.05, -0.012, 0.09, -0.0005), 0.02, 0.001));
  parts.push(profile("g1", rect(0.2, -0.012, 0.24, -0.0005), 0.02, 0.001));
  return [
    ...parts,
    {
      id: "all",
      kind: "union",
      inputs: parts.map((p) => p.id),
      params: { weld: 0.0008, union: "all" },
    },
    ...(finish
      ? [
          {
            id: "fin",
            kind: "finish",
            inputs: ["all"],
            params: {
              clamp: true,
              rules: [{ chamfer: 0.0006, edges: "outer" }],
            },
          },
        ]
      : []),
  ];
}
