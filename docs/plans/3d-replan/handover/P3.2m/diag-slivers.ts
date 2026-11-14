// Where the slivers are: for the generated hull, pod and their join, every triangle under the
// limit after faceting, with its region and the size of the flat patch it lies in.
// node docs/plans/3d-replan/handover/P3.2m/diag-slivers.ts
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../../../src/core3d/soft/join.ts";
import { weldMap } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../../../src/core3d/kernel/mesh/types.ts";
import {
  cross,
  dot,
  len,
  sub,
  norm,
} from "../../../../../src/core3d/soft/geom.ts";

const k = await MeshKernel.load();
const hull = buildSkin("hull", {
  sections: [
    { at: 0, w: 1.6, h: 0.8, round: 0.05 },
    { at: 2.5, w: 0.6, h: 0.4, round: 0.05 },
  ],
  ends: { end: { kind: "point", length: 1 } },
});
const side = buildSkin("pod", {
  spine: { start: [0.75, -0.1, 0.3] },
  sections: [
    { at: 0, w: 0.4, h: 0.35, round: 0.06 },
    { at: 1.4, w: 0.45, h: 0.4, round: 0.08 },
  ],
  ends: { start: "dome" },
});
const ship = joinBodies(k, "ship", [
  { name: "hull", body: hull },
  { name: "pod", body: side, mirror: true },
]);

function ang(a: Vec3, b: Vec3, c: Vec3) {
  const f = (p: Vec3, q: Vec3, r: Vec3) => {
    const u = sub(q, p);
    const w = sub(r, p);
    return (
      (Math.acos(
        Math.max(-1, Math.min(1, dot(u, w) / (len(u) * len(w) || 1))),
      ) *
        180) /
      Math.PI
    );
  };
  return [f(a, b, c), f(b, c, a), f(c, a, b)];
}

export function sliverReport(name: string, m: RegionMesh, rowsMax = 40) {
  const w = weldMap(m);
  const T = m.triangles.length / 3;
  const P = (v: number): Vec3 => [
    m.positions[v * 3],
    m.positions[v * 3 + 1],
    m.positions[v * 3 + 2],
  ];
  const nrm = (t: number) =>
    norm(
      cross(
        sub(P(m.triangles[t * 3 + 1]), P(m.triangles[t * 3])),
        sub(P(m.triangles[t * 3 + 2]), P(m.triangles[t * 3])),
      ),
    );
  const et = new Map<string, number[]>();
  for (let t = 0; t < T; t++)
    for (let i = 0; i < 3; i++) {
      const a = w[m.triangles[t * 3 + i]];
      const b = w[m.triangles[t * 3 + ((i + 1) % 3)]];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      (et.get(key) ?? et.set(key, []).get(key)!).push(t);
    }
  const nb: number[][] = Array.from({ length: T }, () => []);
  for (const ts of et.values())
    if (ts.length === 2) {
      nb[ts[0]].push(ts[1]);
      nb[ts[1]].push(ts[0]);
    }
  const patch = new Int32Array(T).fill(-1);
  const sizes: number[] = [];
  for (let t = 0; t < T; t++) {
    if (patch[t] >= 0) continue;
    const id = sizes.length;
    let n = 0;
    const st = [t];
    patch[t] = id;
    const n0 = nrm(t);
    while (st.length) {
      const x = st.pop()!;
      n++;
      for (const y of nb[x])
        if (
          patch[y] < 0 &&
          m.region[y] === m.region[x] &&
          dot(nrm(y), n0) > Math.cos((0.5 * Math.PI) / 180)
        ) {
          patch[y] = id;
          st.push(y);
        }
    }
    sizes.push(n);
  }
  const rows: string[] = [];
  let bad = 0;
  let smallest = 180;
  for (let t = 0; t < T; t++) {
    const a = ang(
      P(m.triangles[t * 3]),
      P(m.triangles[t * 3 + 1]),
      P(m.triangles[t * 3 + 2]),
    );
    const mn = Math.min(...a);
    smallest = Math.min(smallest, mn);
    if (mn < 5) {
      bad++;
      if (rows.length < rowsMax)
        rows.push(
          `  ${m.regions[m.region[t]].name} patch ${sizes[patch[t]]} angles ${a.map((x) => x.toFixed(1)).join("/")} at ${P(m.triangles[t * 3]).map((x) => x.toFixed(3))}`,
        );
    }
  }
  console.log(
    `${name}: ${T} tris, ${bad} under 5 deg, smallest ${smallest.toFixed(2)}`,
  );
  for (const r of rows) console.log(r);
}

// with a mesh file (meshToJSON form): the report on that mesh only
const file = process.argv[2];
if (file) {
  const fs = await import("node:fs");
  const { meshFromJSON } =
    await import("../../../../../src/core3d/kernel/mesh/types.ts");
  sliverReport(
    file,
    meshFromJSON(JSON.parse(fs.readFileSync(file, "utf8"))),
    Number(process.argv[3] ?? 60),
  );
} else if (process.argv[1]?.endsWith("diag-slivers.ts"))
  for (const size of [0.4, 0.15]) {
    for (const [n, b] of [
      ["hull", hull],
      ["pod", side],
      ["ship", ship],
    ] as const) {
      const f = facetBody(k, b, { size });
      sliverReport(`${n} @${size}`, f.mesh);
      const sl = f.report.find((l) => l.startsWith("slivers:"));
      if (sl) console.log("  " + sl);
    }
  }
