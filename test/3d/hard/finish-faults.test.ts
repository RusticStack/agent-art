// A finish step always returns: on a joined body with rods and bosses through other bodies it
// ends closed with every refusal placed; a library exception on one edge is refused at that
// edge (the set is split down to it); a library instance that stops is said by name and the
// document is rebuilt on a new instance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import type { Cad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { AssetDoc, JsonObject } from "../../../src/core3d/doc/index.ts";
import {
  buildEvaluator,
  rebuildHard,
} from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { finishReport, runFinish } from "../../../src/core3d/hard/finish.ts";
import { KernelError } from "../../../src/core3d/kernel/exact/errors.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();

const rect = (w: number, h: number, cx = 0, cy = 0) => ({
  start: [cx - w / 2, cy - h / 2],
  segments: [
    { to: [cx + w / 2, cy - h / 2] },
    { to: [cx + w / 2, cy + h / 2] },
    { to: [cx - w / 2, cy + h / 2] },
  ],
  close: true,
});
const rodX = (id: string, u: number, v: number, half: number, r: number) => ({
  id,
  kind: "body",
  stage: "form",
  params: {
    along: "x",
    stations: [
      {
        at: -half,
        name: "a",
        section: { circle: { center: [u, v], radius: r } },
      },
      {
        at: half,
        name: "b",
        section: { circle: { center: [u, v], radius: r } },
      },
    ],
  },
});

/** A housing and a plate joined, three rods and a boss ring through both, then a finish. */
function doc(finish = true): AssetDoc {
  const steps = [
    {
      id: "housing",
      kind: "profile",
      stage: "form",
      params: {
        outline: rect(0.12, 0.04),
        plane: "left",
        width: 0.03,
        across: { chamfer: 0.002 },
      },
    },
    {
      id: "plate",
      kind: "profile",
      stage: "form",
      params: {
        outline: rect(0.05, 0.03, 0.03, -0.03),
        plane: "left",
        width: 0.02,
        across: { round: 0.002 },
      },
    },
    rodX("pin1", -0.04, 0, 0.018, 0.003),
    rodX("pin2", 0.02, -0.03, 0.014, 0.0025),
    rodX("pin3", 0.045, 0.012, 0.017, 0.002),
    {
      id: "boss",
      kind: "boss",
      stage: "features",
      inputs: ["housing"],
      params: {
        face: "housing:side_left",
        outline: { circle: 0.008 },
        height: 0.0015,
        at: [{ rel: "offset_from", point: [0.015, 0.005, 0.01], by: [0, 0] }],
      },
    },
    {
      id: "body",
      kind: "union",
      stage: "features",
      inputs: ["boss", "plate", "pin1", "pin2", "pin3"],
      params: { union: "all" },
    },
    ...(finish
      ? [
          {
            id: "fin",
            kind: "finish",
            stage: "finish",
            inputs: ["body"],
            params: {
              clamp: true,
              rules: [{ chamfer: 0.0006, edges: "outer" }],
            },
          },
        ]
      : []),
  ];
  const d0 = createDoc({
    name: "f",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  return addOps(
    d0,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: s.stage as never,
      params: s.params as JsonObject,
      inputs: (s as { inputs?: string[] }).inputs ?? [],
      names: [],
    })),
  ).doc;
}

test("a finish on a joined body with rods through it ends closed, every refusal placed", async () => {
  const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc());
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const rep = finishReport(r.results.get("fin") as Part)!;
  assert.ok(rep.closed);
  assert.ok(
    rep.done.length > 0.5 * rep.asked,
    `${rep.done.length} of ${rep.asked}`,
  );
  for (const x of rep.refused) {
    assert.ok(x.at.every(Number.isFinite), x.edge);
    assert.ok(x.why.length > 10, x.edge);
  }
});

/** The real library, except that chamfer does `fault` when the set holds edge number `k` of the part's table. */
function faulty(fault: () => never, match: (n: number) => boolean): Cad {
  return faultyOn(cad, fault, match);
}

/** The same faults on `base` and on every library instance opened from it (the finish runs on one). */
function faultyOn(
  base: Cad,
  fault: () => never,
  match: (n: number) => boolean,
): Cad {
  let calls = 0;
  return new Proxy(base, {
    get(t, k) {
      if (k === "sibling")
        return async () => faultyOn(await t.sibling(), fault, match);
      if (k !== "chamfer") return (t as never)[k];
      return (body: never, edges: unknown[], d: never) => {
        calls++;
        if (match(edges.length)) fault();
        return t.chamfer(body, edges as never, d);
      };
    },
  }) as Cad & { calls?: number };
}

test("a library exception on a set is refused there and the set split: the finish returns", async () => {
  const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(
    doc(false),
  );
  const body = r.results.get("body") as Part;
  // every set of more than 3 edges throws the way the library does (a WebAssembly exception
  // with no message): the finish splits the sets down and does them in small sets
  const tag = new WebAssembly.Tag({ parameters: [] });
  const lib = faulty(
    () => {
      throw new WebAssembly.Exception(tag, []);
    },
    (n) => n > 3,
  );
  const p = runFinish(lib, "fin", body, {
    clamp: true,
    rules: [{ chamfer: 0.0006, edges: "outer" }],
  });
  const rep = finishReport(p)!;
  assert.ok(rep.closed);
  assert.ok(
    rep.done.length > 0.5 * rep.asked,
    `${rep.done.length} of ${rep.asked}`,
  );
  p.dispose();
});

test("a stopped library instance is said with its step, and the document is rebuilt on a new one", async () => {
  const lib = faulty(
    () => {
      throw new WebAssembly.RuntimeError("Aborted()");
    },
    // the profiles' across sets have 8 edges; the finish's first set has many more
    (n) => n > 12,
  );
  // the finish on its own: refused as library.lost with the step and part
  const r0 = await new Rebuilder<HardValue>(buildEvaluator(lib)).rebuild(
    doc(false),
  );
  let err: unknown;
  try {
    runFinish(lib, "fin", r0.results.get("body") as Part, { clamp: true });
  } catch (e) {
    err = e;
  }
  assert.ok(
    err instanceof KernelError && err.code === "library.lost",
    String(err),
  );
  assert.match(
    (err as Error).message,
    /The CAD library stopped during chamfer "fin" on part "[^"]+"/,
  );
  // the whole document: the first instance stops at the finish, the rebuild on a new instance ends
  const out = await rebuildHard(lib, doc(), {}, async () => cad);
  assert.equal(out.report.error, undefined, out.report.error?.message ?? "");
  assert.match(
    out.restarted ?? "",
    /stopped during chamfer "fin".*A new library instance was started/,
  );
  assert.ok(finishReport(out.report.results.get("fin") as Part)!.closed);
});
