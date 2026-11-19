// Statements computed ahead in worker threads: the reply, the face names and the model's mesh are
// the same as a build in one thread, with 2 and 4 workers, with a new worker for every statement
// (a part made in one worker and taken by a statement in another), and when the stored build
// that follows reads what the workers made.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import type { BuildOptions } from "../../../src/core3d/hard/build.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/geometry.ts";
import {
  WORKER_BUDGET_MB,
  poolSize,
} from "../../../src/core3d/backends/host.ts";

const cad = await loadCad();
type S = { id: string; kind: string; inputs?: string[]; params: unknown };
const STAGE: Record<string, string> = { profile: "form", finish: "finish" };
const docOf = (steps: S[]) =>
  addOps(
    createDoc({ name: "wk", solids: [{ name: "w", kind: "exact" }] }).doc,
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

/** Four bars, each with two pockets in a row (a chain across workers), a union and a finish. */
const STEPS: S[] = [];
const bars: string[] = [];
for (let i = 0; i < 4; i++) {
  const y = i * 0.05;
  STEPS.push({
    id: `b${i}`,
    kind: "profile",
    params: {
      outline: rect(0, y, 0.2 + i * 0.01, y + 0.03),
      plane: "left",
      width: 0.03,
    },
  });
  STEPS.push({
    id: `p${i}`,
    kind: "pocket",
    inputs: [`b${i}`],
    params: {
      face: `b${i}:side_left`,
      outline: { rect: [0.03, 0.012] },
      depth: 0.003,
      at: [{ rel: "offset_from", point: [0.015, y + 0.015, -0.1], by: [0, 0] }],
    },
  });
  STEPS.push({
    id: `q${i}`,
    kind: "pocket",
    inputs: [`p${i}`],
    params: {
      face: `b${i}:side_left`,
      outline: { rect: [0.02, 0.01] },
      depth: 0.002,
      at: [
        { rel: "offset_from", point: [0.015, y + 0.015, -0.03], by: [0, 0] },
      ],
    },
  });
  bars.push(`q${i}`);
}
STEPS.push({ id: "all", kind: "union", inputs: bars, params: {} });
STEPS.push({
  id: "fin",
  kind: "finish",
  inputs: ["all"],
  params: { clamp: true, rules: [{ chamfer: 0.0008, edges: "outer" }] },
});
const DOC = docOf(STEPS);

/** The reply without its times, the face names, and the model's mesh as bytes. */
const run = async (o: BuildOptions) => {
  const b = new HardBuilder(cad, { aheadMin: 0, ...o });
  const r = await b.build(DOC);
  const reply = buildReply(r, { faces: true }).map((l) =>
    l.replace(/\d+\.\d s\b/g, "<T> s"),
  );
  const last = r.results.get("fin");
  assert.ok(last instanceof Part, "the model is a part");
  const m = partMesh(cad, last, 0.0003);
  const mesh = [
    Buffer.from(m.positions.buffer).toString("base64"),
    Buffer.from(m.triangles.buffer).toString("base64"),
    Buffer.from(m.region.buffer).toString("base64"),
    JSON.stringify(m.regions),
  ].join("|");
  const out = {
    reply,
    names: [...r.names.entries()],
    mesh,
    ahead: b.ahead,
  };
  b.dispose();
  return out;
};

const base = await run({ workers: 0 });

test("one thread: no workers", () => {
  assert.equal(base.ahead, null);
  assert.match(base.reply[0]!, /^build: 14 statement/);
});

for (const [label, o] of [
  ["2 workers", { workers: 2 }],
  ["4 workers", { workers: 4 }],
  ["a new worker for every statement", { workers: 3, recycle: "each" }],
] as [string, BuildOptions][])
  test(`${label}: the same reply, names and mesh as one thread`, async () => {
    const w = await run(o);
    assert.ok(w.ahead, "workers ran");
    assert.ok(
      w.ahead.used >= 8,
      `the workers' parts were taken (${JSON.stringify(w.ahead)})`,
    );
    assert.deepEqual(w.reply, base.reply);
    assert.deepEqual(w.names, base.names);
    assert.equal(w.mesh, base.mesh);
  });

test("the stored build after a build with workers equals the cold build", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "aa-wk-"));
  try {
    const disk = path.join(home, "hard-build");
    const cold = await run({ workers: 2, disk });
    assert.ok(cold.ahead && cold.ahead.used > 0);
    const stored = await run({ workers: 2, disk });
    assert.equal(stored.ahead, null, "nothing left to compute");
    assert.equal(stored.mesh, base.mesh);
    assert.deepEqual(stored.names, base.names);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a build with fewer statements than aheadMin starts no worker", async () => {
  const b = new HardBuilder(cad, { workers: 2 });
  await b.build(DOC);
  assert.equal(b.ahead, null);
  b.dispose();
});

test("the pool size follows cores and free memory", () => {
  const env = {} as NodeJS.ProcessEnv;
  // plenty of both: at most 8
  assert.equal(poolSize(env, 64_000, 24), 8);
  // cores bound it (one left for the main thread)
  assert.equal(poolSize(env, 64_000, 4), 3);
  // free memory bounds it: a reserve, then WORKER_BUDGET_MB each
  assert.equal(poolSize(env, 4096 + 5 * WORKER_BUDGET_MB, 24), 5);
  // too little for two workers: no pool
  assert.equal(poolSize(env, 4096 + WORKER_BUDGET_MB, 24), 0);
  // the setting wins; 1 means in process
  assert.equal(poolSize({ AGENT_ART_CAD_WORKERS: "3" }, 100, 2), 3);
  assert.equal(poolSize({ AGENT_ART_CAD_WORKERS: "1" }, 64_000, 24), 0);
});
