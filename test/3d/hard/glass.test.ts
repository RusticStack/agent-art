// Glass panes: the pane fits the opening with the stated gap (rounded, circle, many-sided),
// sits at the inset, has the stated thickness, carries the glass mark, and its names survive a
// later finish. Curved faces are refused with what a curved pane would need.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { applyFeature } from "../../../src/core3d/hard/features.ts";
import {
  buildGlass,
  regionBounds,
  regionMaterials,
} from "../../../src/core3d/hard/glass.ts";
import { runFinish, finishReport } from "../../../src/core3d/hard/finish.ts";
import { block, cylinder } from "./features-bodies.ts";

const cad = await loadCad();
const TOP = "block:side.3"; // flat top at y = 0.05, on X = 0
const near = (a: number, b: number, tol: number, what: string) =>
  assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
const size = (b: { min: number[]; max: number[] }) =>
  b.max.map((v, k) => v - b.min[k]!);

test("rounded opening: pane fills it less the gap each side, at the inset, stated thickness", () => {
  const b = block(cad);
  applyFeature(cad, b, "win", "opening", {
    face: TOP,
    outline: { rounded: [0.03, 0.02, 0.004] },
  } as never);
  const r = buildGlass(cad, "gl", b, {
    opening: "win",
    face: TOP,
    thickness: 0.002,
    inset: 0.003,
    gap: 0.0005,
  });
  const p = r.part;
  const pb = regionBounds(p, "gl:pane");
  const s = size(pb);
  // the outline lies on the top: u across (X), v up the face (Z); the face's frame turns it
  const [w, d] = [Math.max(s[0]!, s[2]!), Math.min(s[0]!, s[2]!)];
  near(w, 0.03 - 2 * 0.0005, 2e-5, "pane long side");
  near(d, 0.02 - 2 * 0.0005, 2e-5, "pane short side");
  near(s[1]!, 0.002, 1e-6, "thickness");
  near(pb.max[1], 0.05 - 0.003, 1e-6, "inset under the top");
  assert.deepEqual(regionMaterials(p), { "gl:pane": "glass" });
  // a gap and no gasket: the pane stands free
  assert.equal(p.measure().solids, 2);
  assert.match(
    r.text,
    /^glass gl: pane in "win", 0\.002 m thick, 0\.003 m under "block:side\.3", gap 0\.0005 m/,
  );
  b.dispose();
  p.dispose();
});

test("framed circle with a gasket: one closed solid; pane, gasket and frame named; names kept after finish", () => {
  const b = block(cad);
  applyFeature(cad, b, "fr", "framed", {
    face: TOP,
    outline: { circle: 0.02 },
    rim: { width: 0.003, height: 0.002, slope_out: 30, slope_in: 0 },
  } as never);
  const r = buildGlass(cad, "gl", b, {
    opening: "fr",
    thickness: 0.002,
    inset: 0.003,
    gasket: true,
  });
  const p = r.part;
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1, `${m.solids} solids`);
  const pane = size(regionBounds(p, "gl:pane"));
  // gap default 0.0008 with a gasket: diameter 0.02 - 2 x 0.0008
  near(pane[0]!, 0.02 - 0.0016, 3e-5, "pane diameter");
  near(pane[1]!, 0.002, 1e-6, "pane thickness");
  const gk = size(regionBounds(p, "gl:gasket"));
  near(gk[0]!, 0.02, 3e-5, "gasket outer diameter");
  near(gk[1]!, 0.002 + 0.0008, 1e-6, "gasket stands 0.0004 m past each side");
  assert.deepEqual(regionMaterials(p), {
    "gl:pane": "glass",
    "gl:gasket": "rubber",
  });
  const f = runFinish(cad, "fin", p, {
    clamp: true,
    rules: [{ chamfer: 0.0003, edges: { face: "fr:rim" } }],
  });
  assert.ok(finishReport(f)!.done.length > 0);
  const names = new Set(f.names().map((n) => n.replace(/#\d+$/, "")));
  for (const n of ["gl:pane", "gl:gasket", "fr:rim"])
    assert.ok(names.has(n), `${n} kept`);
  b.dispose();
  p.dispose();
  f.dispose();
});

test("six-sided opening: the pane follows the outline (area of the hexagon less the gap)", () => {
  const b = block(cad);
  applyFeature(cad, b, "hx", "opening", {
    face: TOP,
    outline: { polygon: 6, size: 0.024 },
  } as never);
  const r = buildGlass(cad, "gl", b, {
    opening: "hx",
    face: TOP,
    thickness: 0.002,
    gap: 0,
  });
  const p = r.part;
  // no gap: the pane joins the walls and is one solid with the body
  assert.equal(p.measure().solids, 1);
  const top = p
    .faces()
    .items.filter(
      (x) => x.base === "gl:pane" && x.planar && Math.abs(x.normal[1]) > 0.999,
    );
  assert.equal(top.length, 2);
  // a regular hexagon 0.024 m across corners: area 3 sqrt(3) / 2 x 0.012^2
  near(
    top[0]!.area,
    ((3 * Math.sqrt(3)) / 2) * 0.012 ** 2,
    1e-7,
    "pane face area",
  );
  b.dispose();
  p.dispose();
});

test("refusals: no such opening, a plain opening without its face, a curved face", () => {
  const b = block(cad);
  assert.throws(
    () => buildGlass(cad, "gl", b, { opening: "nope", thickness: 0.002 }),
    /glass "gl": the body has no opening "nope"/,
  );
  applyFeature(cad, b, "win", "opening", {
    face: TOP,
    outline: { rect: [0.02, 0.02] },
  } as never);
  assert.throws(
    () => buildGlass(cad, "gl", b, { opening: "win", thickness: 0.002 }),
    /an opening needs face/,
  );
  const c = cylinder(cad);
  applyFeature(cad, c, "port", "opening", {
    face: "cyl:side.0#1",
    outline: { circle: 0.01 },
  } as never);
  assert.throws(
    () =>
      buildGlass(cad, "gl", c, {
        opening: "port",
        face: "cyl:side.0#1",
        thickness: 0.002,
      }),
    /is curved; panes are flat.*offset surface/,
  );
  b.dispose();
  c.dispose();
});
