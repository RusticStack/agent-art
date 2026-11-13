// Memory: every build frees its library objects. 200 builds of the 40-cut case stay within a
// stated bound: the library's memory after build 200 is at most 64 MB above its size after build 20.
// (WebAssembly memory grows and never shrinks; without freeing it grows by about 10 MB per build.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { buildCaseA } from "./exact-cases.ts";

const cad = await loadCad();
const BUILDS = Number(process.env.EXACT_MEMORY_BUILDS ?? 200);
const BOUND = 64 * 1024 * 1024;

test(`memory after ${BUILDS} builds of the 40-cut case stays within 64 MB of build 20`, () => {
  let at20 = 0;
  const times = new Map<string, number[]>();
  for (let i = 1; i <= BUILDS; i++) {
    const { part } = buildCaseA(cad, i);
    part.chamfer({ id: "rim", edges: { rimOf: "panel" }, distance: 0.001 });
    for (const r of part.log)
      times.set(r.kind, [...(times.get(r.kind) ?? []), r.ms]);
    const freed = part.dispose();
    assert.ok(freed > 1000, `build ${i} freed ${freed} objects`);
    if (i === Math.min(20, BUILDS)) at20 = cad.memoryBytes();
  }
  const end = cad.memoryBytes();
  const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
  const line = [...times]
    .map(([k, v]) => `${k} ${mean(v).toFixed(1)} ms x${v.length}`)
    .join(", ");
  console.log(
    `exact memory: library ${(at20 / 2 ** 20).toFixed(0)} MB at build 20, ${(end / 2 ** 20).toFixed(0)} MB at build ${BUILDS}; process rss ${(process.memoryUsage().rss / 2 ** 20).toFixed(0)} MB; per op: ${line}`,
  );
  assert.ok(end - at20 <= BOUND, `grew ${(end - at20) / 2 ** 20} MB`);
});
