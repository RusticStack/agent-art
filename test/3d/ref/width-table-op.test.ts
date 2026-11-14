// The second-view tool's width table op: the kept view of this picture and the view kept on the
// opposite side's picture (another trace state) read in one call, one proposal per body.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder } from "../../../src/core3d/hard/build.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";
import { camBasis } from "../../../src/core3d/ref/campairs.ts";
import { shadedRender } from "../../../src/core3d/ref/depth.ts";
import { secondViewOp } from "../../../src/core3d/ref/second-view.ts";
import type { ViewStore } from "../../../src/core3d/ref/second-view.ts";

const cad = await loadCad();
const doc = addOps(
  createDoc({ name: "m", solids: [{ name: "w", kind: "exact" }] }).doc,
  [
    {
      id: "receiver",
      kind: "profile",
      solid: "w",
      stage: "form" as never,
      params: {
        outline: {
          start: [0, 0],
          segments: [{ to: [0.2, 0] }, { to: [0.2, 0.05] }, { to: [0, 0.05] }],
          close: true,
        },
        plane: "left",
        width: 0.03,
      } as JsonObject,
      inputs: [],
      names: [],
    },
  ],
).doc;

test("width_table reads this picture's view and the opposite picture's in one call", async () => {
  const b = new HardBuilder(cad);
  const r = await b.build(doc);
  const mesh = partMesh(cad, r.results.get("receiver") as Part, 0.0001);
  b.dispose();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "width-op-"));
  const W0 = 1200;
  const H0 = 800;
  const view = async (name: string, az: number) => {
    const basis = camBasis(
      { az, el: 0, roll: 0, fov: 34, distance: 0.42, sx: 0, sy: 0 },
      [0, 0.025, -0.1],
      W0,
      H0,
    );
    const file = path.join(dir, `${name}.png`);
    await encodePng(shadedRender(mesh, basis, W0, H0), file);
    const store: ViewStore = {
      basis,
      poses: [],
      found: [],
      fov: 34,
      rmsPx: 0,
      pairs: [],
    };
    return { file, store };
  };
  const L = await view("L", 90);
  const R = await view("R", -90);
  const meshFile = path.join(dir, "model.json");
  fs.writeFileSync(meshFile, JSON.stringify(meshToJSON(mesh)));
  const stateR = path.join(dir, "r.state.json");
  fs.writeFileSync(
    stateR,
    JSON.stringify({ picture: R.file, second_views: { R: R.store } }),
  );
  const ctx = {
    picture: L.file,
    width: W0,
    height: H0,
    store: { L: L.store },
    out: (k: string) => path.join(dir, `${k}.png`),
  };
  // this picture alone: one side, said so
  const one = await secondViewOp("width_table", { mesh: meshFile }, ctx);
  const w1 = (one.widths as Record<string, { basis: string }>).receiver!;
  assert.equal(w1.basis, "one side", String(one.lines));
  // with the opposite side's state: the near side in each, the width within 1.5 mm
  const two = await secondViewOp(
    "width_table",
    { mesh: meshFile, with: [{ state: stateR, view: "R" }] },
    ctx,
  );
  const w2 = (two.widths as Record<string, { basis: string; width_m: number }>)
    .receiver!;
  assert.equal(w2.basis, "two near sides", String(two.lines));
  assert.ok(Math.abs(w2.width_m - 0.03) < 0.0015, String(two.lines));
  assert.deepEqual(two.views, ["L", "R"]);
  // a state without the view: refused with the views it has
  await assert.rejects(
    secondViewOp(
      "width_table",
      { mesh: meshFile, with: [{ state: stateR, view: "X" }] },
      ctx,
    ),
    /no second view "X" .*there are: R/,
  );
  fs.rmSync(dir, { recursive: true, force: true });
});
