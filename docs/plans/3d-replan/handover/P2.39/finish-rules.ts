// P2.39 item 4: mesh rules reach the finish's chamfer and round strips. Two plates joined, a
// finish chamfering and rounding their edges; meshed without rules, then with a rule keeping
// the strips coarse. Prints the reply's per-body line each time.
//   node docs/plans/3d-replan/handover/P2.39/finish-rules.ts
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import {
  HardBuilder,
  buildReply,
} from "../../../../../src/core3d/hard/build.ts";
import type { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshDocument } from "../../../../../src/core3d/place/mesh.ts";

const cad = await loadCad();
const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const steps = [
  {
    id: "plate",
    kind: "profile",
    stage: "form",
    params: { outline: rect(0, 0, 0.2, 0.04), plane: "left", width: 0.02 },
  },
  {
    id: "block",
    kind: "profile",
    stage: "form",
    params: {
      outline: rect(0.05, 0.03, 0.12, 0.07),
      plane: "left",
      width: 0.012,
    },
  },
  {
    id: "all",
    kind: "union",
    stage: "features",
    inputs: ["plate", "block"],
    params: {},
  },
  {
    id: "fin",
    kind: "finish",
    stage: "finish",
    inputs: ["all"],
    params: {
      clamp: true,
      rules: [
        { chamfer: 0.001, edges: "outer" },
        { fillet: 0.003, edges: { face: "*:side_left" } },
      ],
    },
  },
];
const doc = addOps(
  createDoc({ name: "fr", solids: [{ name: "w", kind: "exact" }] }).doc,
  steps.map((s) => ({
    id: s.id,
    kind: s.kind,
    solid: "w",
    stage: s.stage as never,
    params: s.params as unknown as JsonObject,
    inputs: s.inputs ?? [],
    names: [],
  })),
).doc;
const b = new HardBuilder(cad, {});
const r = await b.build(doc);
const p = r.results.get("fin") as Part;
if (!p) throw new Error(buildReply(r).join("\n"));
if (process.env.REPLY) console.log(buildReply(r).join("\n"));
console.log(
  "faces:",
  [...new Set(p.names())]
    .filter((n) => n.startsWith("fin:"))
    .slice(0, 6)
    .join(", "),
);
const show = (label: string, bodies?: object[], t = 0.0002, a = 0.3) => {
  const m = meshDocument(cad, p, doc, {
    tolerance: t,
    angle: a,
    ...(bodies ? { bodies: bodies as never } : {}),
  });
  // edges used by one triangle only: gaps where settings meet
  const n = new Map<string, number>();
  const T = m.mesh.triangles;
  for (let i = 0; i < T.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const x = T[i + k]!;
      const y = T[i + ((k + 1) % 3)]!;
      const e = x < y ? `${x},${y}` : `${y},${x}`;
      n.set(e, (n.get(e) ?? 0) + 1);
    }
  const open = [...n.values()].filter((c) => c === 1).length;
  console.log(`${label}: ${m.lines.join(" | ")}; ${open} open edges`);
};
show("no rule");
show("no rule, all at 2 mm, 1.2 rad", undefined, 0.002, 1.2);
show('rule "*/round" 2 mm, 1.2 rad', [
  { match: "*/round", tolerance: 0.002, angle: 1.2 },
]);
show('rule "block" fine, "*/chamfer" coarse', [
  { match: "block", tolerance: 0.0001, angle: 0.1 },
  { match: "*/chamfer", tolerance: 0.003, angle: 1.5 },
]);
b.dispose();
