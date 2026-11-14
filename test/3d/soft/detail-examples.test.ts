// Details combined, no new kind: a canopy sunk into a well of the hull with its frame (recess,
// join, bands) and an intake mouth on a flank (a deep recess under a lip band).
import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { intakeShip, proofCraft, sunkCanopyShip } from "./detail-cases.ts";

const k = await MeshKernel.load();

test("a canopy sunk into a well of the hull, framed: closed and valid, four panes, the well kept round it", () => {
  const s = sunkCanopyShip(k);
  assert.ok(s.mesh.check?.ok, s.report.join("\n"));
  const n = s.mesh.regions.map((r) => r.name);
  assert.equal(
    n.filter((r) => /^frame:glazing\.\d$/.test(r)).length,
    4,
    s.report.join("\n"),
  );
  assert.ok(
    n.includes("well:well.floor") && n.includes("well:well.wall"),
    n.join(),
  );
  // the sill sits on the well floor, under the deck
  const sill = s.lines.find((l) => l.name === "frame:chine.sill_front.left");
  assert.ok(
    sill && sill.points.every((p) => p[1] < 0.5),
    "sill under the deck",
  );
});

test("an intake mouth on a flank: a deep recess under a lip band, closed and valid", () => {
  const s = intakeShip(k);
  assert.ok(s.mesh.check?.ok, s.report.join("\n"));
  const n = s.mesh.regions.map((r) => r.name);
  for (const x of [
    "intake:mouth.wall",
    "intake:mouth.floor",
    "lip:lip.top",
    "lip:lip.bevel",
  ])
    assert.ok(n.includes(x), `${x} in ${n.join()}`);
  assert.match(s.report[1], /lip rim .* 70 mm wide, 50 mm high, bevel 20 mm/);
});

test("the proof craft: stepped rear, framed sunk canopy, intakes under lips, wings with slot, rail and an edge per side", () => {
  const c = proofCraft(k);
  assert.ok(c.mesh.check?.ok, c.report.join("\n"));
  const n = c.mesh.regions.map((r) => r.name);
  assert.equal(n.filter((r) => /^frame:glazing\.\d$/.test(r)).length, 4);
  for (const x of [
    "hull:block.wall",
    "intake:left.floor",
    "lip:left.top",
    "well:well.floor",
  ])
    assert.ok(n.includes(x), `${x} in ${n.join()}`);
  assert.ok(
    n.some((r) => r.startsWith("wing:left.") && r.includes("slot.floor")),
    n.join(),
  );
  assert.ok(
    n.some((r) => r.startsWith("wing:right.") && r.includes("rail.top")),
    n.join(),
  );
});
