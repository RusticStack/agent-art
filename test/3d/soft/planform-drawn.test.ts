// Lines drawn, not built: on the generated craft the character lines, the flank hollow and the
// belly crease stated `as: "drawn"` leave the panels as they are (triangles and roughness of the
// build without them) and lie on the built facets as 3D polylines; a built line's cost is named.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildPlanform } from "../../../src/core3d/soft/planform.ts";
import { planeDistance } from "../../../src/core3d/kernel/mesh/drape.ts";
import { roughness } from "../../../src/core3d/compare/form.ts";
import { checkMesh } from "../../../src/core3d/kernel/mesh/validity.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  sculptSpec,
  truthBody,
} from "./planformcraft.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "planform-drawn-"));
const { refs } = planformReferences(
  dir,
  truthBody({ box: true, sculpt: true }),
);

const rough = (m: RegionMesh) => {
  const all = Array.from({ length: m.triangles.length / 3 }, (_, i) => i);
  return roughness(m, all, all, 0.3)!.deg;
};

test("drawn lines: the panels as without them, the lines on the facets", () => {
  const base = planformSpec({ size: 0.75, tol: 0.06 });
  const plain = {
    ...base,
    creases: base.creases.filter((c) => c.name === "root"),
    sections: [{ name: "pod", span: "top_pod", ...BOX }],
  };
  const drawnSpec = {
    ...plain,
    creases: base.creases.map((c) =>
      c.name === "belly" ? { ...c, as: "drawn" as const } : c,
    ),
    sculpt: sculptSpec().map((s) => ({ ...s, as: "drawn" as const })),
  };
  const a = buildPlanform("body", plain as never, { refs });
  const b = buildPlanform("body", drawnSpec as never, { refs });
  assert.ok(checkMesh(b.mesh).ok);
  const ta = a.mesh.triangles.length / 3;
  const tb = b.mesh.triangles.length / 3;
  assert.ok(Math.abs(ta - tb) <= 0.01 * ta, `triangles ${ta} / ${tb}`);
  const ra = rough(a.mesh);
  const rb = rough(b.mesh);
  assert.ok(Math.abs(ra - rb) <= 0.01 * Math.max(ra, 0.01), `${ra} / ${rb}`);
  // every stated line drawn (the hollow, both character lines, the belly crease; each mirrored)
  const names = (b.drawn ?? []).map((d) => d.name);
  for (const n of [
    "body:hollow flank",
    "body:character line wing",
    "body:character line trail",
    "body:crease belly",
  ])
    assert.ok(names.includes(n), `${n} in ${names.join(", ")}`);
  assert.ok(names.includes("body:character line wing_r"));
  const belly = b.drawn!.find((d) => d.name === "body:crease belly")!;
  assert.equal(belly.surface, "bottom");
  assert.equal(belly.kind, "raised");
  const hollow = b.drawn!.find((d) => d.name === "body:hollow flank")!;
  assert.equal(hollow.kind, "sunk");
  assert.equal(hollow.by, 0.04);
  // on the surface within 0.1 mm, broken at facet edges (a stretch per triangle)
  let worst = 0;
  let n = 0;
  for (const d of b.drawn!) {
    assert.ok(d.stretches.length > 1, `${d.name} lies over several facets`);
    // (the belly crease crosses the notch between hull and wing, off the plan, about 0.5 m)
    assert.ok(
      d.missed < (d.name.includes("belly") ? 0.6 : 1e-6),
      `${d.name} off the panels ${d.missed} m`,
    );
    for (const s of d.stretches)
      for (const p of s.pts) {
        worst = Math.max(worst, planeDistance(b.mesh, s.tri, p));
        n++;
      }
  }
  assert.ok(worst < 1e-4, `largest distance off its facet ${worst} m`);
  assert.ok(n > 40);
  // the reply counts them and names each built line's cost
  const lines = b.report.find((l) => l.startsWith("lines:"));
  assert.ok(lines, b.report.join("\n"));
  assert.match(lines!, /lines: \d+ built, 4 drawn/);
  assert.match(
    lines!,
    /crease root: \d+ faces? under 10 deg along it, roughness [\d.]+ deg/,
  );
  assert.ok(
    b.report.some((l) => /^drawn: .*hollow flank \(sunk 0\.04 m/.test(l)),
  );
});
