// P2.11 probe: build one swelled bar and count its faces and the display-mesh edges that have
// no twin (cracks). Run from the repo root:
//   node docs/plans/3d-replan/handover/P2.11/swell-probe.ts [round|chamfer|flat] [out.json]
import fs from "node:fs";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import {
  Rebuilder,
  addOps,
  createDoc,
} from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";
import { exactNormals } from "../../../../../src/core3d/look/normals.ts";

const mode = process.argv[2] ?? "round";
const across =
  mode === "round"
    ? { round: 0.003 }
    : mode === "chamfer"
      ? { chamfer: 0.002 }
      : "flat";
const d0 = createDoc({ name: "p", solids: [{ name: "w", kind: "exact" }] }).doc;
const doc = addOps(d0, [
  {
    id: "stock",
    kind: "profile",
    solid: "w",
    stage: "form" as never,
    inputs: [],
    names: [],
    params: {
      outline: {
        start: [0.14, 0.004],
        segments: [
          { to: [0.3, 0.004] },
          { to: [0.3, 0.04] },
          { to: [0.14, 0.04] },
        ],
        close: true,
      },
      plane: "left",
      width: 0.03,
      across,
      swell: [
        { at: 0.15, width: 0.03 },
        { at: 0.22, width: 0.016 },
        { at: 0.29, width: 0.026 },
      ],
    } as JsonObject,
  },
]).doc;
const cad = await loadCad();
const t0 = performance.now();
const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
const p = r.results.get("stock");
if (!(p instanceof Part)) {
  console.log("error", r.error?.message);
  process.exit(1);
}
console.log(`built in ${Math.round(performance.now() - t0)} ms`);
const names = p.names();
const count = new Map<string, number>();
for (const n of names) count.set(n, (count.get(n) ?? 0) + 1);
console.log(
  "faces",
  names.length,
  [...count].map(([k, v]) => `${k}x${v}`).join(" "),
);
const angArg = process.env.ANG ? Number(process.env.ANG) : 0;
const m0 = partMesh(cad, p, 0.0001);
const m = angArg
  ? (() => {
      const c = p.mesh(0.0001, angArg);
      return {
        ...m0,
        positions: c.positions,
        triangles: c.triangles,
        region: Uint32Array.from(c.faceOfTriangle, (f) =>
          m0.regions.findIndex((r) => r.name === p.names()[Math.max(0, f)]),
        ),
      };
    })()
  : m0;
const ec = new Map<string, number>();
const T = m.triangles.length / 3;
for (let t = 0; t < T; t++)
  for (let k = 0; k < 3; k++) {
    const a = m.triangles[t * 3 + k],
      b = m.triangles[t * 3 + ((k + 1) % 3)];
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    ec.set(key, (ec.get(key) ?? 0) + 1);
  }
let open = 0;
for (const v of ec.values()) if (v !== 2) open++;
console.log(
  "surfaces",
  p
    .faces()
    .items.map((f) => `${f.name}=${f.surface}`)
    .join(" "),
);
console.log(
  `triangles ${T}, vertices ${m.positions.length / 3}, edges without twin ${open}`,
);
console.log("measure", JSON.stringify(p.measure()));
// the largest bend between two triangles of one face, and how many inner edges bend over 20 degrees
const P = m.positions;
const nrm = (t: number) => {
  const [a, b, c] = [0, 1, 2].map((k) => m.triangles[t * 3 + k]);
  const e1 = [0, 1, 2].map((k) => P[b * 3 + k] - P[a * 3 + k]);
  const e2 = [0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k]);
  const n = [
    e1[1] * e2[2] - e1[2] * e2[1],
    e1[2] * e2[0] - e1[0] * e2[2],
    e1[0] * e2[1] - e1[1] * e2[0],
  ];
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  return n.map((x) => x / l);
};
const owner = new Map<string, number[]>();
for (let t = 0; t < T; t++)
  for (let k = 0; k < 3; k++) {
    const a = m.triangles[t * 3 + k],
      b = m.triangles[t * 3 + ((k + 1) % 3)];
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    owner.set(key, [...(owner.get(key) ?? []), t]);
  }
const worst = new Map<string, { max: number; over: number }>();
for (const ts of owner.values()) {
  if (ts.length !== 2 || m.region[ts[0]] !== m.region[ts[1]]) continue;
  const [n1, n2] = [nrm(ts[0]), nrm(ts[1])];
  const ang =
    (Math.acos(
      Math.max(-1, Math.min(1, n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2])),
    ) *
      180) /
    Math.PI;
  const name = m.regions[m.region[ts[0]]].name;
  const w = worst.get(name) ?? { max: 0, over: 0 };
  w.max = Math.max(w.max, ang);
  if (ang > 20) w.over++;
  worst.set(name, w);
}
console.log(
  "inner bends:",
  [...worst]
    .map(([k, v]) => `${k} max ${v.max.toFixed(1)} deg, ${v.over} over 20`)
    .join("; "),
);
if (process.argv[3])
  fs.writeFileSync(
    process.argv[3],
    JSON.stringify({
      ...meshToJSON(m),
      ...(process.env.FLAT ? {} : { normals: Array.from(exactNormals(p, m)) }),
    }),
  );
