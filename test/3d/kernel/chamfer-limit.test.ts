// Case B: a chamfer larger than a neighbouring face allows (the rim of a 1.5 mm deep pocket).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { buildCaseA, PANEL } from "./cases.ts";

const cad = await loadCad();
const rim = { between: ["panel:wall.*", "body:cap.start"] as [string, string] };

test("case B: a chamfer too large for the pocket rim names the short edges and the value that works", (t) => {
  const { part } = buildCaseA(cad);
  const facesBefore = part.faces.length;
  const t0 = performance.now();
  const reply = part.chamfer({ id: "rimChamfer", edges: rim, distance: 0.002 });
  const ms = performance.now() - t0;
  assert.equal(reply.ok, false);
  if (reply.ok) return;
  // not the library's error
  assert.doesNotMatch(reply.message, /BRep_API|StdFail|not done|frozen/i);
  // every rim edge is too short: the pocket wall is 1.5 mm high
  assert.equal(reply.tooShort.length, part.edges(rim).length);
  assert.ok(reply.tooShort.length >= 4);
  for (const e of reply.tooShort) {
    assert.match(e.between.join(" "), /panel:wall\.\d+/);
    assert.ok(e.between.includes("body:cap.start"));
    assert.ok(Math.abs(e.allows - PANEL.depth) < 1e-6, `allows ${e.allows}`);
    assert.ok(Math.abs(e.at[2]) < 1e-9, "the rim lies on the -Z face, z = 0");
  }
  assert.match(reply.message, /panel:wall\.\d+/);
  assert.match(reply.message, /\(0\.\d+, 0\.\d+, 0\) m/);
  // the largest value that works for the whole selection
  assert.ok(reply.largestWorking !== null);
  assert.ok(
    reply.largestWorking! < PANEL.depth &&
      reply.largestWorking! > PANEL.depth * 0.9,
    String(reply.largestWorking),
  );
  assert.match(reply.retry, /distance: 0\.00\d+/);
  assert.equal(
    part.faces.length,
    facesBefore,
    "a refused chamfer leaves the part as it was",
  );
  // asking again with that value succeeds and keeps every name
  const again = part.chamfer({
    id: "rimChamfer",
    edges: rim,
    distance: reply.largestWorking!,
  });
  assert.equal(again.ok, true);
  assert.equal(part.unnamedCount, 0);
  t.diagnostic(
    `refused in ${ms.toFixed(0)} ms; largest working ${reply.largestWorking} m; reply: ${reply.message}`,
  );
});

test("case B: a chamfer the library refuses although no edge is short is still answered with a working value", () => {
  // 1.4 mm passes our size check (wall 1.5 mm) and is tried by the library directly
  const { part } = buildCaseA(cad);
  const reply = part.chamfer({
    id: "rimChamfer",
    edges: rim,
    distance: 0.0014,
  });
  if (reply.ok) {
    assert.equal(part.unnamedCount, 0);
    return;
  }
  assert.ok(reply.largestWorking !== null && reply.largestWorking < 0.0014);
  assert.doesNotMatch(reply.message, /BRep_API|StdFail/);
});
