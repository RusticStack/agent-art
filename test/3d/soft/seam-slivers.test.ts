// Join without slivers: the seams of a joined craft are re-meshed and only there; the triangles
// under 5 deg the join made drop, every body's own triangles away from the seams stay as they were,
// and the reply gives the counts before and after.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { craftReferences } from "./viewcraft.ts";
import { CRAFT2 } from "./craft.test.ts";

const set = craftReferences(fs.mkdtempSync(path.join(os.tmpdir(), "seam-")), {
  origin: true,
  v2: true,
});

test("the join's slivers are re-meshed at the seams only, with numbers before and after", async () => {
  const k = await MeshKernel.load();
  const off = buildCraft(
    "c",
    { ...CRAFT2, slivers: false },
    { refs: set.refs, kernel: k },
  );
  const on = buildCraft("c", CRAFT2, { refs: set.refs, kernel: k });
  assert.ok(on.mesh.check?.ok, on.mesh.check?.message ?? "");
  const line = on.report.find((l) => l.startsWith("seam slivers")) ?? "";
  const m =
    /: (\d+) triangles under 5 deg made by the join before, (\d+) after/.exec(
      line,
    );
  assert.ok(m, on.report.join("\n"));
  const [before, after] = [Number(m[1]), Number(m[2])];
  console.log(line);
  assert.ok(before > 0, "the join makes slivers");
  assert.ok(after < before, line);
  assert.ok(!off.report.some((l) => l.startsWith("seam slivers")));
  // the bodies away from the seams are unchanged: their vertices are all still there
  const keyset = (P: ArrayLike<number>) => {
    const s = new Set<string>();
    for (let i = 0; i < P.length; i += 3)
      s.add(
        [P[i], P[i + 1], P[i + 2]].map((x) => Math.round(x * 1e5)).join(","),
      );
    return s;
  };
  // (the bodies side by side: their own vertices; those the join kept must stay, but for the few
  // corners next to a seam)
  const apart = buildCraft("c", { ...CRAFT2, join: false }, { refs: set.refs });
  const own = keyset(apart.mesh.positions);
  const a = [...keyset(off.mesh.positions)].filter((x) => own.has(x));
  const b = keyset(on.mesh.positions);
  const moved = a.filter((x) => !b.has(x)).length;
  console.log(`${moved} of ${a.length} body vertices moved`);
  assert.ok(
    moved < a.length * 0.05,
    `${moved} of ${a.length} body vertices moved`,
  );
});
