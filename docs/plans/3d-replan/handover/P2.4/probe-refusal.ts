// Probe: shapes on which the size check passes but the CAD library refuses a finish set.
// Prints the finish reply for each case. Run: node docs/plans/3d-replan/handover/P2.4/probe-refusal.ts
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import { formKinds } from "../../../../../src/core3d/hard/forms.ts";
import {
  finishDetails,
  finishLine,
  finishReport,
  runFinish,
} from "../../../../../src/core3d/hard/finish.ts";

const cad = await loadCad();
const forms = formKinds(cad);
const stack = (outline: unknown, depth = 0.04) => {
  const params = { blocks: [{ name: "k", outline, plane: "left", depth }] };
  return forms.stack({
    op: {
      id: "b",
      kind: "stack",
      solid: "s",
      stage: "form",
      params: params as JsonObject,
      inputs: [],
      names: [],
    },
    params: params as JsonObject,
    inputs: [],
  }).value;
};

const cases: [string, unknown, unknown][] = [
  [
    "kinked top, chamfer 1 mm",
    {
      start: [-0.05, 0],
      segments: [
        { to: [0.05, 0] },
        { to: [0.05, 0.03] },
        { to: [0, 0.0317] },
        { to: [-0.05, 0.03] },
      ],
      close: true,
    },
    { rules: [{ chamfer: 0.001 }] },
  ],
  [
    "kinked top, fillet 3 mm",
    {
      start: [-0.05, 0],
      segments: [
        { to: [0.05, 0] },
        { to: [0.05, 0.03] },
        { to: [0, 0.0317] },
        { to: [-0.05, 0.03] },
      ],
      close: true,
    },
    { rules: [{ fillet: 0.003 }] },
  ],
  [
    "box, fillet 14.9 mm on up edges and 2 mm chamfer on the rest",
    { rect: [0.1, 0.03], centre: [0, 0.015] },
    { rules: [{ chamfer: 0.002 }, { fillet: 0.0149, edges: "up" }] },
  ],
  [
    "box, fillet 9.9 mm on top face edges and on up edges",
    { rect: [0.1, 0.03], centre: [0, 0.015] },
    {
      rules: [
        { fillet: 0.0099, edges: "b:k.top" },
        { fillet: 0.0199, edges: "up" },
      ],
    },
  ],
];
for (const [label, outline, spec] of cases) {
  const b = stack(outline);
  try {
    const p = runFinish(cad, "fin", b, spec);
    const r = finishReport(p)!;
    console.log(label, "->", finishLine(r), finishDetails(r).join(" | "));
    p.dispose();
  } catch (e) {
    console.log(label, "-> refused:", (e as Error).message);
  }
  b.dispose();
}
