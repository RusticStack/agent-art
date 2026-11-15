// A union joins every part in one library call: the same solid as joining them one after
// another (same volume, closed, the same face names), a part inside the others still warned,
// and parts that do not touch still named by the chain it falls back to.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder } from "../../../src/core3d/hard/build.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
type S = { id: string; kind: string; inputs?: string[]; params: unknown };
const docOf = (steps: S[]) =>
  addOps(
    createDoc({ name: "u", solids: [{ name: "w", kind: "exact" }] }).doc,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: "form" as never,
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
const profile = (id: string, o: unknown, width: number) => ({
  id,
  kind: "profile",
  params: { outline: o, plane: "left", width, across: { chamfer: 0.001 } },
});
// a base and eight blocks along its top: they overlap the base, not each other; one more
// stands on the base's end face (merely touching it), one lies inside the base
const parts: S[] = [profile("base", rect(0, 0, 0.3, 0.04), 0.04)];
for (let k = 0; k < 8; k++)
  parts.push(
    profile(
      `b${k}`,
      rect(0.01 + k * 0.035, 0.035, 0.03 + k * 0.035, 0.06),
      0.02,
    ),
  );
parts.push(profile("inner", rect(0.1, 0.01, 0.12, 0.02), 0.01));
const ids = parts.map((p) => p.id);
const unionOf = (inputs: string[]): S => ({
  id: "all",
  kind: "union",
  inputs,
  params: { union: "all" },
});

const uniq = (p: Part) => [...new Set(p.names())].sort();

test("a union of ten parts in one call is the chain's solid: volume, closed, face names", async () => {
  const b = new HardBuilder(cad);
  const r = await b.build(docOf([...parts, unionOf(ids)]));
  assert.ok(
    r.ok || r.refusals.every((x) => x.class === "buried"),
    String(r.refusals.map((x) => x.cause)),
  );
  const one = r.results.get("all") as Part;
  // the chain: every part joined one after another
  const chain = (r.results.get("base") as Part).copy();
  for (const id of ids.slice(1)) chain.join((r.results.get(id) as Part).copy());
  const m1 = one.measure();
  const m2 = chain.measure();
  assert.ok(m1.closed && m1.solids === 1);
  assert.ok(
    Math.abs(m1.volume - m2.volume) < 1e-9 * m2.volume + 1e-12,
    `${m1.volume} vs ${m2.volume}`,
  );
  assert.deepEqual(uniq(one), uniq(chain));
  assert.equal(m1.faces, m2.faces);
  // one join record of every part (one call), not nine
  assert.equal(one.log.filter((x) => x.kind === "join").length, 1);
  // the part inside the base is warned as buried
  assert.match(refLines(one).join("\n"), /"inner" lies wholly inside/);
  assert.ok(r.refusals.some((x) => x.class === "buried" && x.id === "inner"));
  chain.dispose();
  b.dispose();
});

test("a part that does not touch: the one call is refused and the chain names it", async () => {
  const b = new HardBuilder(cad);
  const far = profile("far", rect(0.5, 0, 0.55, 0.02), 0.02);
  const r = await b.build(
    docOf([
      ...parts.slice(0, 4),
      far,
      unionOf(["base", "b0", "b1", "b2", "far"]),
    ]),
  );
  const x = r.refusals.find((q) => q.id === "all");
  assert.ok(x && x.code === "union.touch", JSON.stringify(r.refusals));
  assert.match(x.cause, /"far" does not touch/);
  const m = (r.results.get("all") as Part | undefined)?.measure();
  assert.ok(m, JSON.stringify(r.refusals) + r.notes.join(";"));
  assert.ok(m.closed && m.solids === 1);
  b.dispose();
});
