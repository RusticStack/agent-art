// A raised band round an opening, by ref: a boss whose outline is the opening grown outward
// (ring: true). The opening stays open, the band may carry a section across (round or chamfer
// of its top edges: a lining bead in one statement), and where the band runs past the face
// (off_face: true) it is clipped to the face.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { featureReply } from "../../../src/core3d/hard/features.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { ORIGIN_PX, tracedBody } from "./traced-body.ts";

const cad = await loadCad();
type S = { id: string; kind: string; inputs?: string[]; params: unknown };
async function build(steps: S[]) {
  const d0 = createDoc({
    name: "f",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (s.kind === "profile" ? "form" : "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
  return new Rebuilder<HardValue>(
    buildEvaluator(cad, { refs: tracedBody(), origin_px: ORIGIN_PX }),
  ).rebuild(doc);
}
// the guard: 32.5 x 22.5 mm, 26 mm across; its opening 23.75 x 15 mm, 3.75 to 5 mm from the border
const guard = {
  id: "guard",
  kind: "profile",
  params: {
    outline: { ref: "guard" },
    holes: [{ ref: "guard_opening" }],
    width: 0.026,
  },
};
const band = (extra: Record<string, unknown>) => ({
  id: "lining",
  kind: "boss",
  inputs: ["guard"],
  params: {
    face: "guard:side_left",
    outline: { ref: "guard_opening", offset: 0.002, ring: true },
    height: 0.0012,
    ...extra,
  },
});

/** Ray down along -X at (y, z): the first x hit (null when the ray passes through). */
function topX(p: Part, y: number, z: number): number | null {
  const m = p.mesh(0.0001, 0.2);
  const P = m.positions;
  const T = m.triangles;
  let best: number | null = null;
  for (let t = 0; t < T.length / 3; t++) {
    const v = [0, 1, 2].map((k) => T[t * 3 + k]!);
    const a = v.map((i) => [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!]);
    // barycentric in (y, z)
    const [A, B, C] = a as [number[], number[], number[]];
    const d =
      (B[1]! - A[1]!) * (C[2]! - A[2]!) - (C[1]! - A[1]!) * (B[2]! - A[2]!);
    if (Math.abs(d) < 1e-14) continue;
    const u =
      ((y - A[1]!) * (C[2]! - A[2]!) - (C[1]! - A[1]!) * (z - A[2]!)) / d;
    const w =
      ((B[1]! - A[1]!) * (z - A[2]!) - (y - A[1]!) * (B[2]! - A[2]!)) / d;
    if (u < -1e-9 || w < -1e-9 || u + w > 1 + 1e-9) continue;
    const x = A[0]! + u * (B[0]! - A[0]!) + w * (C[0]! - A[0]!);
    if (best === null || x > best) best = x;
  }
  return best;
}

test("a raised band round an opening: the opening stays open, the band stands on the ring", async () => {
  const r = await build([guard, band({})]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const b = r.results.get("lining") as Part;
  const g = r.results.get("guard") as Part;
  assert.ok(b.measure().closed);
  assert.ok(b.measure().volume > g.measure().volume, "the band added material");
  assert.match(featureReply(b) ?? "", /boss lining .*band round the opening/);
  // the opening centre (picture (537.5, 375) -> y -0.01875, z -0.015625) still goes through
  const yc = -(375 - 300) * 0.00025;
  const zc = -(537.5 - 600) * 0.00025;
  assert.equal(topX(b, yc, zc), null, "the opening is open");
  // on the band (1 mm outside the opening's top edge): the band's top 1.2 mm over the side
  const yb = -(345 - 300) * 0.00025 + 0.001;
  const xb = topX(b, yb, zc)!;
  assert.ok(Math.abs(xb - (0.013 + 0.0012)) < 2e-4, `band top at x ${xb}`);
  // outside the band (3 mm out of the opening): the side itself
  const xs = topX(b, yb + 0.002, zc)!;
  assert.ok(Math.abs(xs - 0.013) < 2e-4, `side at x ${xs}`);
  assert.ok(b.faces({}).items.some((f) => f.base.startsWith("lining:inner")));
});

test("a band with a round across: the top edges of the band are rounded (a bead in one statement)", async () => {
  const r = await build([guard, band({ across: { round: 0.0008 } })]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const b = r.results.get("lining") as Part;
  assert.ok(b.measure().closed);
  assert.match(featureReply(b) ?? "", /round 0\.0008 m across the band/);
  assert.ok(b.faces({}).items.some((f) => f.base.startsWith("lining:across")));
});

test("a band with inner: its inner edge is the opening grown by inner (a band off a rounded opening edge)", async () => {
  const r = await build([
    guard,
    band({
      outline: {
        ref: "guard_opening",
        offset: 0.003,
        ring: true,
        inner: 0.0015,
      },
    }),
  ]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const b = r.results.get("lining") as Part;
  const zc = -(537.5 - 600) * 0.00025;
  const y0 = -(345 - 300) * 0.00025; // the opening's top edge
  // 1 mm out of the opening: under inner, so the side itself; 2 mm out: the band
  assert.ok(Math.abs(topX(b, y0 + 0.001, zc)! - 0.013) < 2e-4);
  assert.ok(Math.abs(topX(b, y0 + 0.002, zc)! - 0.0142) < 2e-4);
});

test("a band past the face: refused naming off_face; with off_face it is clipped to the face", async () => {
  const r0 = await build([
    guard,
    band({ outline: { ref: "guard_opening", offset: 0.005, ring: true } }),
  ]);
  assert.ok(r0.error);
  const msg = r0.error!.message;
  assert.match(msg, /off_face: true \(the band is clipped to the face there\)/);
  const r = await build([
    guard,
    band({
      outline: { ref: "guard_opening", offset: 0.005, ring: true },
      off_face: true,
      across: { round: 0.0005 },
    }),
  ]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const b = r.results.get("lining") as Part;
  assert.ok(b.measure().closed);
  assert.match(featureReply(b) ?? "", /clipped to the face there \(off_face\)/);
  // nothing above the guard's top border (picture y 330 -> y -0.0075) beyond the side
  const bb = b.bounds();
  const gb = (r.results.get("guard") as Part).bounds();
  assert.ok(bb.max[1] <= gb.max[1] + 1e-6, "the band stays inside the face");
  assert.ok(bb.max[0] > gb.max[0] + 0.001, "the band stands out of the face");
});

test("off_face on a plate is refused without naming off_face as the fix", async () => {
  const r = await build([
    { ...guard, params: { outline: { ref: "guard" }, width: 0.026 } },
    {
      id: "pl",
      kind: "plate",
      inputs: ["guard"],
      params: {
        face: "guard:side_left",
        outline: { rect: [0.04, 0.01] },
        height: 0.001,
        gap: 0.0005,
        off_face: true,
      },
    },
  ]);
  assert.ok(r.error);
  const m = r.error!.message;
  assert.match(m, /off_face has no effect on a plate/);
  assert.doesNotMatch(m, /give off_face/);
});
