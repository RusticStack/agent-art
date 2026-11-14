// The panel network: a station follows a line running across the length, the last pass takes
// thin flat faces out (a rib across a long narrow cell, a merge of a short edge), and on the
// generated craft the faces under 10 degrees are few and named.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildPlanform } from "../../../src/core3d/soft/planform.ts";
import { clearThin, faceLeast } from "../../../src/core3d/soft/network.ts";
import { triangulatePolygon } from "../../../src/core3d/soft/cdt.ts";
import { faceAngles } from "../../../src/core3d/kernel/mesh/face-angles.ts";
import type { V2 } from "../../../src/core3d/soft/planform-field.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  sculptSpec,
  truthBody,
} from "./planformcraft.ts";

test("last pass: a long narrow cell between two lines takes ribs until no face is under 10 deg", () => {
  // a 1 x 2 m plan; two lengthwise lines 0.05 m apart run its length; the skin is twisted, so the
  // band's quads are not flat and their diagonals cut 1.4 deg needles
  const pts: V2[] = [
    [0, 0],
    [0.45, 0],
    [0.5, 0],
    [1, 0],
    [1, 2],
    [0.5, 2],
    [0.45, 2],
    [0, 2],
  ];
  const res = triangulatePolygon(
    pts,
    pts.map((q) => [q[0], 0, q[1]]),
    [[0, 1, 2, 3, 4, 5, 6, 7]],
    {
      goal: 0,
      segments: [
        [1, 6],
        [2, 5],
      ],
      budget: 0,
    },
  );
  assert.ok(res);
  const tris = res!.tris.map((t) => [t[0], t[1], t[2]]) as [
    number,
    number,
    number,
  ][];
  const lift = (
    i: number,
  ): [[number, number, number], [number, number, number]] => {
    const [x, z] = pts[i];
    return [
      [x, 0.4 * x * z, z],
      [x, -1 - 0.3 * x * z, z],
    ];
  };
  const before = Math.min(...faceLeast(pts, tris, lift).map((f) => f.deg));
  assert.ok(before < 5, `before ${before}`);
  const chains = [
    { ids: [0, 1, 2, 3, 4, 5, 6, 7], closed: true, loop: true, name: "edge" },
    { ids: [1, 6], name: "line a" },
    { ids: [2, 5], name: "line b" },
  ];
  const r = clearThin(pts, tris, chains, lift, {
    limit: 10,
    tol: 0.02,
    gapMax: 1,
    gap: () => 0,
    pinned: (i) => i < 8,
  });
  assert.ok(r.ribs > 0, JSON.stringify(r));
  assert.equal(r.left.length, 0, JSON.stringify(r.left));
  assert.ok(r.least >= 10, `least ${r.least}`);
  // the lines carry the rib points: each line now runs through them, end to end
  const a = chains.find((c) => c.name === "line a")!;
  assert.ok(a.ids.length > 2, `line a ${a.ids}`);
  assert.equal(a.ids[0], 1);
  assert.equal(a.ids[a.ids.length - 1], 6);
});

test("last pass: a point standing nearly on a line is merged or the line goes through it", () => {
  // a station-like line across a 2 x 2 plan and a point 1 cm beside it (a line ending there)
  const pts: V2[] = [
    [0, 0],
    [2, 0],
    [2, 1],
    [2, 2],
    [0, 2],
    [0, 1],
    [1, 1.01],
  ];
  const res = triangulatePolygon(
    pts,
    pts.map((q) => [q[0], 0, q[1]]),
    [[0, 1, 2, 3, 4, 5]],
    {
      goal: 0,
      segments: [
        [5, 2],
        [6, 3],
      ],
      budget: 0,
    },
  );
  assert.ok(res);
  const tris = res!.tris.map((t) => [t[0], t[1], t[2]]) as [
    number,
    number,
    number,
  ][];
  const lift = (
    i: number,
  ): [[number, number, number], [number, number, number]] => {
    const [x, z] = pts[i];
    return [
      [x, 0.2 * x * x + 0.1 * z, z],
      [x, -1, z],
    ];
  };
  const chains = [
    { ids: [0, 1, 2, 3, 4, 5], closed: true, loop: true, name: "edge" },
    { ids: [5, 2], name: "station" },
    { ids: [6, 3], name: "a line" },
  ];
  const before = Math.min(...faceLeast(pts, tris, lift).map((f) => f.deg));
  assert.ok(before < 10, `before ${before}`);
  const r = clearThin(pts, tris, chains, lift, {
    limit: 10,
    tol: 0.02,
    gapMax: 1,
    gap: () => 0,
    pinned: (i) => i < 6,
  });
  assert.ok(r.merged + r.turned > 0, JSON.stringify(r));
  assert.ok(r.least >= 10, `least ${r.least}`);
  // the line that ended beside the station now ends on it (its point merged or on the station)
  const st = chains.find((c) => c.name === "station")!;
  const ln = chains.find((c) => c.name === "a line")!;
  assert.ok(
    st.ids.includes(ln.ids[0]) || st.ids.includes(6),
    `station ${st.ids}, line ${ln.ids}`,
  );
});

test("the generated craft as a network: a station follows the crosswise character line, few faces under 10 deg, gaps held", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "network-"));
  const { refs } = planformReferences(
    path.join(dir, "refs"),
    truthBody({ box: true, sculpt: true }),
  );
  const spec = {
    ...planformSpec({ size: 0.25 }),
    sections: [{ name: "pod", span: "top_pod", ...BOX }],
    sculpt: sculptSpec(),
  };
  const b = buildPlanform("body", spec as never, { refs });
  const text = b.report.join("\n");
  assert.ok(b.mesh.check?.ok, b.report[0]);
  const tris = b.mesh.triangles.length / 3;
  // the P3.3f strips build of this craft had 3068 triangles
  assert.ok(tris <= 3068 * 1.1, `triangles ${tris}`);
  assert.match(
    text,
    /network: \d+ stations? follows? a line running across the length .*follows character line wing/,
  );
  assert.match(text, /network: last pass: \d+ points merged/);
  const fa = faceAngles(b.mesh.positions, b.mesh.triangles);
  // P3.3f: least 0.98 deg, 198 faces under 10 deg (mirrored skin)
  assert.ok(fa.least > 7, `least ${fa.least}`);
  assert.ok(fa.under10 <= 12, `under 10: ${fa.under10}`);
  const gap = text
    .split("\n")
    .find((l) => l.startsWith("gap to the smooth skin"))!;
  const part = (p: string) =>
    Number(gap.match(new RegExp(`${p} largest ([\\d.]+) m`))![1]);
  assert.ok(part("nose") < 0.03, gap);
  assert.ok(part("tail") < 0.05, gap);
  assert.ok(part("middle") <= 0.0765, gap);
});
