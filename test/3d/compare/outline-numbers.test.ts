// Outline numbers per view: the whole model and named bodies against traced outlines, median and
// worst gap with its place, share within a tolerance, overlap; a shift shows as its size; views
// seen from above are handled when their elevation is stated; one sheet per entry.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  compareOutlines,
  outlineNumbers,
} from "../../../src/core3d/compare/outlines.ts";
import { main } from "../../../src/core3d/compare/cli.ts";
import { meshToJSON } from "../../../src/core3d/kernel/mesh/types.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { craftReferences, wholeCraft } from "../soft/viewcraft.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "outline-numbers-"));

const shifted = (m: RegionMesh, d: [number, number, number]): RegionMesh => {
  const pos = Float64Array.from(m.positions);
  for (let i = 0; i < pos.length; i += 3)
    for (let a = 0; a < 3; a++) pos[i + a] += d[a];
  return { ...m, positions: pos };
};

test("the true model lies on every view's outline; a shift shows as its size", async () => {
  const dir = tmp();
  const set = craftReferences(dir, { origin: true });
  const whole = wholeCraft(set.parts);
  const r = await compareOutlines(whole, set.refs, {
    bodies: { hull: ["top_hull", "left_hull"] },
    tolerance: 0.05,
    out: path.join(dir, "sheets"),
  });
  assert.equal(r.gaps.length, 6);
  for (const g of r.gaps) {
    assert.ok(g.median_m <= 0.02, `${g.view} ${g.outline}: ${g.text}`);
    assert.ok(g.within >= 0.95, g.text);
    assert.ok(g.overlap >= 0.95, g.text);
  }
  assert.equal(r.sheets.length, 6);
  for (const f of r.sheets) assert.ok(fs.statSync(f).size > 1000);
  const off = outlineNumbers(
    shifted(whole, [0, 0.3, 0]),
    set.refs,
    [{ outline: "silhouette", picture: "pic_left" }],
    { tolerance: 0.05 },
  );
  const g = off.gaps[0];
  assert.ok(Math.abs(g.worst_m - 0.3) < 0.04, g.text);
  assert.ok(g.within < 0.6, g.text);
  assert.match(
    g.text,
    /^left silhouette: median .* m \(.* px\), worst .* at px \[/,
  );
});

test("a front view seen from above: right with its elevation stated, off without", () => {
  const stated = craftReferences(tmp(), { origin: true, elevation: 12 });
  const plain = craftReferences(tmp(), {
    origin: true,
    elevation: 12,
    stateElevation: false,
  });
  const whole = wholeCraft(stated.parts);
  const q = [{ outline: "silhouette", picture: "pic_front" }];
  const a = outlineNumbers(whole, stated.refs, q, { tolerance: 0.05 }).gaps[0];
  const b = outlineNumbers(whole, plain.refs, q, { tolerance: 0.05 }).gaps[0];
  assert.ok(a.median_m < 0.02, a.text);
  assert.match(a.text, /elevation 12 deg/);
  assert.ok(b.worst_m > 3 * a.worst_m, `${a.text} | ${b.text}`);
});

test("the command line gives the outline numbers for all views in one call", async () => {
  const dir = tmp();
  const set = craftReferences(dir, { origin: true });
  const meshFile = path.join(dir, "mesh.json");
  fs.writeFileSync(meshFile, JSON.stringify(meshToJSON(wholeCraft(set.parts))));
  const text = await main([
    set.state,
    meshFile,
    '{"outlines":true,"tolerance":0.05}',
  ]);
  const lines = text.split("\n");
  assert.equal(lines.length, 4);
  for (const v of ["top", "left", "front", "back"])
    assert.ok(
      lines.some((l) => l.startsWith(`${v} silhouette`)),
      text,
    );
});
