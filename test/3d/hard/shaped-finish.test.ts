// Shaped pieces through the union and the finish: a pillowed grip piece with a swell and a
// ridged pillowed foregrip on a block, joined and finished part by part (outer chamfer): one
// closed solid, the join guard passed, no vertex looser than the finish allows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
type S = { id: string; kind: string; inputs?: string[]; params: unknown };
const STAGE: Record<string, string> = {
  profile: "form",
  union: "features",
  finish: "finish",
};
const docOf = (steps: S[]) =>
  addOps(
    createDoc({ name: "sf", solids: [{ name: "w", kind: "exact" }] }).doc,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (STAGE[s.kind] ?? "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;

const steps: S[] = [
  {
    id: "frame",
    kind: "profile",
    params: {
      plane: "left",
      width: 0.02,
      outline: {
        start: [-0.08, 0.002],
        segments: [
          { to: [0.06, 0.002] },
          { to: [0.06, 0.03] },
          { to: [-0.08, 0.03] },
        ],
        close: true,
      },
    },
  },
  {
    id: "grip",
    kind: "profile",
    params: {
      plane: "left",
      width: 0.03,
      outline: {
        start: [0, 0.006],
        segments: [
          { to: [0.032, 0.006], name: "top" },
          { to: [0.05, -0.035], name: "back" },
          { to: [0.2, -0.05], name: "strut_top" },
          { to: [0.2, -0.066], name: "strut_end" },
          { to: [0.075, -0.08], name: "strut_low" },
          { to: [0.055, -0.1], name: "foot_back" },
          { to: [0.02, -0.108], name: "foot_low" },
          { to: [0.012, -0.098], name: "toe" },
        ],
        close: true,
        corners: [
          { at: "back", fillet: 0.015 },
          { at: "strut_low", fillet: 0.008 },
        ],
      },
      swell: [
        { at: 0.04, width: 0.03 },
        { at: 0.1, width: 0.016 },
      ],
      across: { pillow: { edge: 0.016, reach: 0.008 } },
    },
  },
  {
    id: "fore",
    kind: "profile",
    params: {
      plane: "left",
      width: 0.022,
      outline: {
        start: [-0.075, 0.006],
        segments: [
          { to: [-0.03, 0.006], name: "top" },
          { to: [-0.03, -0.07], name: "back" },
          { to: [-0.062, -0.07], name: "low" },
          { to: [-0.075, 0.006], through: [-0.08, -0.032], name: "front" },
        ],
      },
      across: { pillow: { edge: 0.013, reach: 0.006 } },
      ridges: {
        side: "front",
        count: 7,
        width: 0.004,
        height: 0.0025,
        length: [0.011, 0.006],
      },
    },
  },
  {
    id: "all",
    kind: "union",
    inputs: ["frame", "grip", "fore"],
    params: { union: "all" },
  },
  {
    id: "fin",
    kind: "finish",
    inputs: ["all"],
    params: { clamp: true, rules: [{ chamfer: 0.0006, edges: "outer" }] },
  },
];

test("a pillowed piece and a ridged foregrip join and take the finish: one closed solid", async () => {
  const b = new HardBuilder(cad);
  const r = await b.build(docOf(steps));
  const lines = buildReply(r);
  assert.ok(r.ok, lines.join("\n"));
  const p = r.results.get("fin") as Part;
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1, JSON.stringify(m));
  assert.ok(cad.isValid(p.shape));
  const tol = cad.tolerance(p.shape);
  // the finish refuses a vertex looser than half its size (0.3 mm here); P2.26's offset-ring
  // pillow leaves 0.11 mm on the grip piece (P2.25's miter pillow under 0.1 mm)
  assert.ok(tol.vertex < 3e-4, `loosest vertex ${tol.vertex} m at ${tol.at}`);
  assert.ok(
    !lines.some((l) => /finished the joined part/.test(l)),
    lines.join("\n"),
  );
  b.dispose();
});
