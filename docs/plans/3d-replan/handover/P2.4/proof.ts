// P2.4 proof: a receiver-like part (a stack of six blocks with steps and a raked nose) finished
// in one statement: a 0.5 mm chamfer on every outer edge except two named edges, and 2 mm
// fillets on the grip's four vertical edges. Then one too-large request, whose reply is printed.
// Run from the worktree: node docs/plans/3d-replan/handover/P2.4/proof.ts <out dir>
// Writes <out>/recv.json and <out>/finished.json (mesh, a colour per named face; finish faces
// light, the rest grey) and prints the replies.
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import {
  addOps,
  createDoc,
  patchOps,
  Rebuilder,
} from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import { exactEvaluator } from "../../../../../src/core3d/kernel/exact/evaluator.ts";
import type { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { formKinds, formLine } from "../../../../../src/core3d/hard/forms.ts";
import {
  finishDetails,
  finishKinds,
  finishLine,
  finishReport,
} from "../../../../../src/core3d/hard/finish.ts";

const out = process.argv[2] ?? "evidence/P2.4";
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();

// left plane: u along the length (nose at u < 0), v up
const stack = {
  blocks: [
    {
      name: "base",
      outline: { rect: [0.3, 0.05], centre: [0, 0.025] },
      plane: "left",
      depth: 0.04,
    },
    {
      name: "cover",
      outline: {
        start: [-0.12, 0],
        segments: [
          { to: [0.12, 0], name: "bottom" },
          { to: [0.12, 0.028], name: "rear" },
          { to: [-0.08, 0.028], name: "top" },
          { to: [-0.12, 0], name: "rake" },
        ],
      },
      depth: 0.034,
      seat: "base.top",
    },
    {
      name: "strip",
      on: "cover.top",
      outline: { rect: [0.016, 0.12] },
      offset: [0, 0.02],
      height: 0.004,
    },
    {
      name: "nose",
      outline: {
        start: [-0.15, 0.004],
        segments: [
          { to: [-0.15, 0.046], name: "back" },
          { to: [-0.19, 0.04], name: "top" },
          { to: [-0.215, 0.018], name: "rake" },
          { to: [-0.205, 0.004], name: "chin" },
        ],
        close: true,
      },
      depth: 0.03,
      seat: "base.left",
    },
    {
      name: "rear",
      outline: { rect: [0.03, 0.04], centre: [0.165, 0.025] },
      depth: 0.036,
      seat: "base.right",
    },
    {
      name: "grip",
      outline: { rect: [0.04, 0.09], centre: [0.07, -0.045] },
      depth: 0.03,
      seat: "base.bottom",
    },
  ],
};

const ev = {
  kinds: {
    ...exactEvaluator(cad).kinds,
    ...formKinds(cad),
    ...finishKinds(cad),
  } as never,
  release: (p: Part) => {
    p.dispose();
  },
};
const r = new Rebuilder<Part>(ev);
const formOnly = addOps(
  createDoc({ name: "receiver", solids: [{ name: "s", kind: "exact" }] }).doc,
  [
    {
      id: "recv",
      kind: "stack",
      solid: "s",
      stage: "form",
      params: stack as unknown as JsonObject,
    },
  ],
).doc;
const rep0 = await r.rebuild(formOnly);
if (!rep0.ok) throw new Error(rep0.error?.message);
const recv = rep0.results.get("recv")!;
console.log(formLine("recv", recv));

// two exceptions by name: where the strip meets the cover top (the strip's two long foot edges)
const exceptions = recv
  .edges({ between: ["recv:strip.*", "recv:cover.top*"] })
  .items.filter((e) => e.length > 0.1)
  .map((e) => e.name);
console.log(`exceptions: ${exceptions.join(", ")}`);
const rules = {
  rules: [
    { chamfer: 0.0005, edges: "outer", except: { or: exceptions } },
    { fillet: 0.002, edges: { face: "recv:grip.*", along: "up" } },
  ],
};
const doc = addOps(formOnly, [
  {
    id: "fin",
    kind: "finish",
    solid: "s",
    stage: "finish",
    inputs: ["recv"],
    params: rules as unknown as JsonObject,
  },
]).doc;
console.log(`finish step: ${JSON.stringify(rules)}`);
const t0 = performance.now();
const rep = await r.rebuild(doc);
if (!rep.ok) throw new Error(rep.error?.message);
const fin = rep.results.get("fin")!;
const fr = finishReport(fin)!;
console.log(`${finishLine(fr)} (${(performance.now() - t0).toFixed(0)} ms)`);
for (const l of finishDetails(fr)) console.log(l);
console.log(
  `fillets: ${fr.done
    .filter((d) => d.kind === "fillet")
    .map((d) => d.edge)
    .join(", ")}`,
);
console.log(formLine("fin", fin));

// a too-large request: a 3 mm fillet on the strip's edges (the strip stands 4 mm)
const big = patchOps(doc, [
  {
    id: "fin",
    params: {
      rules: [
        ...rules.rules,
        { fillet: 0.003, edges: "recv:strip.top" },
      ] as unknown as JsonObject[],
    },
  },
]).doc;
const rep2 = await r.rebuild(big);
console.log(`too large: ${rep2.ok ? "accepted" : rep2.error?.message}`);
const clamped = patchOps(big, [{ id: "fin", params: { clamp: true } }]).doc;
const rep3 = await r.rebuild(clamped);
if (rep3.ok) {
  const c = finishReport(rep3.results.get("fin")!)!;
  console.log(`with clamp: ${finishLine(c)}`);
  for (const l of finishDetails(c, 4)) console.log(l);
} else console.log(`with clamp: ${rep3.error?.message}`);

function write(id: string, part: Part, tol: number) {
  const { shape, names } = part.regions();
  const m = cad.mesh(shape, tol, 0.1);
  const colour = (n: string): [number, number, number] =>
    n.startsWith("fin:fillet")
      ? [0.95, 0.75, 0.3]
      : n.startsWith("fin:chamfer")
        ? [0.85, 0.88, 0.95]
        : [0.55, 0.57, 0.6];
  const faceColors: number[] = [];
  for (const f of m.faceOfTriangle) faceColors.push(...colour(names[f]));
  fs.writeFileSync(
    path.join(out, `${id}.json`),
    JSON.stringify({
      positions: Array.from(m.positions),
      indices: Array.from(m.triangles),
      faceColors,
    }),
  );
  // region form with hard edges: borders between named faces that bend by more than 10 degrees
  const P = m.positions;
  const T = m.triangles;
  const normal = (t: number) => {
    const [a, b, c] = [0, 1, 2].map((k) => T[t * 3 + k] * 3);
    const u = [0, 1, 2].map((k) => P[b + k] - P[a + k]);
    const v = [0, 1, 2].map((k) => P[c + k] - P[a + k]);
    const n = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    return n.map((x) => x / l);
  };
  const seen = new Map<string, number>();
  const hard: number[] = [];
  for (let t = 0; t < T.length / 3; t++)
    for (let k = 0; k < 3; k++) {
      const a = T[t * 3 + k];
      const b = T[t * 3 + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const o = seen.get(key);
      if (o === undefined) {
        seen.set(key, t);
        continue;
      }
      if (m.faceOfTriangle[o] === m.faceOfTriangle[t]) continue;
      const n1 = normal(o);
      const n2 = normal(t);
      if (
        n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2] <
        Math.cos(Math.PI / 18)
      )
        hard.push(a, b);
    }
  fs.writeFileSync(
    path.join(out, `${id}-regions.json`),
    JSON.stringify({
      positions: Array.from(P),
      triangles: Array.from(T),
      region: Array.from(m.faceOfTriangle),
      regions: names.map((name) => ({ name })),
      hardEdges: hard,
    }),
  );
}
write("recv", recv, 0.0001);
write("finished", fin, 0.00002);
r.dispose();
