// The build's disk cache: a new builder on a new library instance (as a new process would be)
// rebuilding an unchanged document runs nothing and reads the model; a changed statement runs
// alone with what it needs read from disk. The cache lives in a temporary home.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { buildStoreDir } from "../../../src/core3d/hard/build-store.ts";
import { finishReport } from "../../../src/core3d/hard/finish.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
type S = { id: string; kind: string; inputs?: string[]; params: unknown };
const STAGE: Record<string, string> = { profile: "form", finish: "finish" };
const docOf = (steps: S[]) =>
  addOps(
    createDoc({ name: "dk", solids: [{ name: "w", kind: "exact" }] }).doc,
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
const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const steps = (depth: number): S[] => [
  {
    id: "base",
    kind: "profile",
    params: { outline: rect(0, 0, 0.3, 0.04), plane: "left", width: 0.04 },
  },
  {
    id: "pk",
    kind: "pocket",
    inputs: ["base"],
    params: {
      face: "base:side_left",
      outline: { rect: [0.04, 0.015] },
      depth,
      at: [{ rel: "offset_from", point: [0.02, 0.02, -0.15], by: [0, 0] }],
    },
  },
  {
    id: "top",
    kind: "profile",
    params: {
      outline: rect(0.05, 0.035, 0.1, 0.06),
      plane: "left",
      width: 0.02,
    },
  },
  {
    id: "all",
    kind: "union",
    inputs: ["pk", "top"],
    params: {},
  },
  {
    id: "fin",
    kind: "finish",
    inputs: ["all"],
    params: { clamp: true, rules: [{ chamfer: 0.001, edges: "outer" }] },
  },
];

test("a new builder on a new instance reads an unchanged document from disk and runs nothing", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "build-disk-"));
  const dir = buildStoreDir(home);
  const a = new HardBuilder(cad, { disk: dir });
  const r1 = await a.build(docOf(steps(0.004)));
  assert.ok(r1.ok, buildReply(r1).join("\n"));
  assert.ok(r1.disk && r1.disk.written > 0);
  const m1 = (r1.results.get("fin") as Part).measure();
  a.dispose();

  const other = await cad.sibling();
  const b = new HardBuilder(other, { disk: dir });
  const r2 = await b.build(docOf(steps(0.004)));
  const lines = buildReply(r2);
  assert.equal(r2.ran.length, 0, lines.join("\n"));
  assert.equal(r2.reused.length, 4, lines.join("\n"));
  assert.equal(r2.disk?.loaded, 1);
  assert.ok(
    lines.some((l) =>
      /^disk: \d+ record\(s\) read and 1 part\(s\) loaded/.test(l),
    ),
  );
  const p2 = r2.results.get("fin") as Part;
  const m2 = p2.measure();
  assert.ok(m2.closed);
  assert.ok(Math.abs(m2.volume - m1.volume) < 1e-12);
  assert.equal(m2.faces, m1.faces);
  assert.ok(
    finishReport(p2)?.perPart,
    "the finish report comes back with the part",
  );

  // a changed pocket: it runs (its input read again), the finished top part comes from disk
  const r3 = await b.build(docOf(steps(0.006)));
  const ids = r3.ran.map((x) => x.id);
  assert.ok(ids.includes("pk") && ids.includes("fin[pk]"), ids.join(", "));
  assert.ok(!ids.includes("fin[top]"), ids.join(", "));
  assert.ok((r3.results.get("fin") as Part).measure().closed);
  b.dispose();
  fs.rmSync(home, { recursive: true, force: true });
});
