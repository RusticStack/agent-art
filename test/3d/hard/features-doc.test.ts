// Features as recipe steps: a patch of depth, slope and position rebuilds to the same part as a
// fresh build of the patched recipe, with the same names; a patch of the parent (longer, the
// raked face tilted) keeps every feature where its relations put it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import {
  addOps,
  createDoc,
  patchOps,
  Rebuilder,
} from "../../../src/core3d/doc/index.ts";
import type { Evaluator } from "../../../src/core3d/doc/rebuild.ts";
import type { AssetDoc, JsonObject } from "../../../src/core3d/doc/types.ts";
import {
  featureKinds,
  featureReply,
} from "../../../src/core3d/hard/features.ts";
import { exactEvaluator } from "../../../src/core3d/kernel/exact/evaluator.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { BLOCK, blockSection } from "./features-bodies.ts";
import type { BlockSize } from "./features-bodies.ts";

const cad = await loadCad();
const evaluator = (): Evaluator<Part> => ({
  kinds: { ...exactEvaluator(cad).kinds, ...featureKinds(cad) },
  release: (p) => {
    p.dispose();
  },
});
const close = (a: number, b: number, what: string, tol = 1e-6) =>
  assert.ok(Math.abs(a - b) < tol, `${what}: ${a} vs ${b}`);
const BACK = "block:side.3|block:side.close";
const RAKE_LOW = "block:side.1|block:side.2";

function doc(s: BlockSize): AssetDoc {
  const d = createDoc({
    name: "featured",
    solids: [{ name: "b", kind: "exact" }],
  }).doc;
  const step = (id: string, kind: string, input: string, params: object) => ({
    id,
    kind,
    solid: "b",
    stage: id === "block" ? ("form" as const) : ("features" as const),
    params: params as JsonObject,
    inputs: input ? [input] : [],
    names: [],
  });
  return addOps(d, [
    step("block", "extrude", "", {
      section: blockSection(s),
      distance: [s.width / 2, s.width / 2],
    }),
    step("p1", "pocket", "block", {
      face: "block:side.3",
      outline: { rect: [0.03, 0.04] },
      depth: 0.008,
      slope: 8,
      at: [
        { rel: "centred_on", edge: BACK },
        { rel: "inset_from", edge: BACK, by: 0.02 },
      ],
    }),
    step("s1", "panel", "p1", {
      face: "block:side.2",
      outline: { rect: [0.03, 0.02] },
      depth: 0.003,
      gap: 0.002,
      at: [
        { rel: "centred_on", edge: RAKE_LOW },
        { rel: "inset_from", edge: RAKE_LOW, by: 0.006 },
      ],
    }),
    step("b1", "boss", "s1", {
      face: "p1:floor",
      outline: { circle: 0.01 },
      height: 0.004,
    }),
    step("g1", "boss", "b1", {
      face: "block:cap.end",
      outline: { rounded: [0.03, 0.012, 0.003] },
      height: 0.002,
      at: [{ rel: "centred_on", face: "block:cap.end" }],
    }),
  ]).doc;
}

const facts = (p: Part) => {
  const m = p.measure();
  return {
    volume: m.volume,
    faces: m.faces,
    names: [...p.names()].sort(),
    closed: m.closed,
  };
};
const same = (
  a: ReturnType<typeof facts>,
  b: ReturnType<typeof facts>,
  what: string,
) => {
  close(a.volume, b.volume, `${what}: volume`, 1e-12);
  assert.deepEqual(a.names, b.names, `${what}: names`);
  assert.equal(a.faces, b.faces, `${what}: faces`);
};

test("patch depth, slope and position: equals a fresh build, names stable", async () => {
  const rb = new Rebuilder(evaluator(), { keep: 2 });
  const d0 = doc(BLOCK);
  const r0 = await rb.rebuild(d0);
  assert.ok(r0.ok, r0.error?.message ?? "");
  const before = facts(r0.results.get("g1")!);
  assert.ok(before.closed);
  assert.match(
    featureReply(r0.results.get("p1")!)!,
    /^pocket p1 on block:side\.3/,
  );
  const d1 = patchOps(d0, [
    {
      id: "p1",
      params: {
        depth: 0.011,
        slope: 12,
        at: [
          { rel: "centred_on", edge: BACK },
          { rel: "inset_from", edge: BACK, by: 0.035 },
        ] as unknown as JsonObject[],
      },
    },
  ]).doc;
  const r1 = await rb.rebuild(d1);
  assert.ok(r1.ok, r1.error?.message ?? "");
  assert.deepEqual(r1.ran, ["p1", "s1", "b1", "g1"]);
  const patched = facts(r1.results.get("g1")!);
  const fresh = await new Rebuilder(evaluator()).rebuild(d1);
  same(patched, facts(fresh.results.get("g1")!), "patched vs fresh");
  assert.deepEqual(patched.names, before.names, "names stable over the patch");
  const g = r1.results.get("g1")!;
  close(g.faceMeasure("p1:floor").centre[1], 0.05 - 0.011, "new depth");
  // inset 0.035 from the back end (Z = -0.15), the pocket's 0.04 along Z
  close(
    g.faceMeasure("p1:floor").centre[2],
    -0.15 + 0.035 + 0.02,
    "new position",
  );
  close(
    g.faceMeasure("b1:top").centre[1],
    0.05 - 0.011 + 0.004,
    "boss follows the floor",
  );
});

test("parent patch (longer, raked face tilted): every feature stays where its relations say", async () => {
  const rb = new Rebuilder(evaluator());
  for (const s of [
    BLOCK,
    { ...BLOCK, length: 0.42, slantLow: 0.012, slantBack: 0.1 },
  ]) {
    const r = await rb.rebuild(doc(s));
    assert.ok(r.ok, r.error?.message ?? "");
    const g = r.results.get("g1")!;
    assert.ok(g.measure().closed);
    const L = s.length / 2;
    close(
      g.faceMeasure("p1:floor").centre[2],
      -L + 0.02 + 0.02,
      `p1 inset from the back, length ${s.length}`,
    );
    // the panel: its lower side 0.006 m up the raked face from its low edge
    const rake = [0, -s.slantLow + s.height, -s.slantBack]; // from the low edge up the face (Y, Z)
    const len = Math.hypot(rake[1]!, rake[2]!);
    const up = [0, rake[1]! / len, rake[2]! / len];
    const low = [0, s.slantLow, L];
    const top = g.faceMeasure("s1:top");
    const along =
      (top.centre[1] - low[1]!) * up[1]! + (top.centre[2] - low[2]!) * up[2]!;
    close(
      along,
      0.006 + 0.01,
      `panel inset up the raked face, length ${s.length}`,
      2e-6,
    );
    close(g.faceMeasure("g1:top.left").centre[0], 0.032, "plate on the side");
    close(g.faceMeasure("g1:top.right").centre[0], -0.032, "its twin");
  }
});
