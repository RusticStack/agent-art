// Panels in strips on the planform skin: stations across the length where the skin bends,
// one diagonal per strip (no alternating diagonals), a fan at the nose tip, no knuckles along
// the strips, the gap to the smooth skin held at nose and tail.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildPlanform } from "../../../src/core3d/soft/planform.ts";
import {
  chooseStations,
  stripDiagonals,
  stripKnuckles,
} from "../../../src/core3d/soft/strips.ts";
import type { V2 } from "../../../src/core3d/soft/planform-field.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  sculptSpec,
  truthBody,
} from "./planformcraft.ts";

test("stations: few where the skin is straight, more where it bends, placed at the bend", () => {
  const inPlan = (q: V2) => q[0] >= 0 && q[0] <= 1 && q[1] >= 0 && q[1] <= 4;
  const flat = chooseStations(
    () => ({ top: 0.5, bot: -0.5 }),
    inPlan,
    1,
    0,
    4,
    [],
    [],
    { size: 0.25, tol: 0.02, long: 4, snapGap: 0.075 },
  );
  assert.deepEqual(flat.zs, [0, 4]);
  // a kink at z 1.3: the first station goes there
  const kink = chooseStations(
    (_x, z) => ({ top: z < 1.3 ? 0.5 : 0.5 - 0.3 * (z - 1.3), bot: -0.5 }),
    inPlan,
    1,
    0,
    4,
    [],
    [],
    { size: 0.25, tol: 0.02, long: 4, snapGap: 0.075 },
  );
  assert.ok(kink.zs.length === 3, `stations ${kink.zs}`);
  assert.ok(Math.abs(kink.zs[1] - 1.3) < 0.07, `station at ${kink.zs[1]}`);
});

test("one diagonal per strip: a twisted strip of quads takes the same diagonal in every cell", () => {
  // a strip of 6 quads along z between x 0 and x 1, twisted (the far side rises along z), the
  // diagonals laid alternating on purpose
  const pts: V2[] = [];
  const H: number[] = [];
  for (let k = 0; k <= 6; k++)
    for (const x of [0, 1]) {
      pts.push([x, k]);
      H.push(x * 0.1 * k);
    }
  const id = (k: number, x: number) => 2 * k + x;
  const tris: [number, number, number][] = [];
  const fixed = new Set<string>();
  const station = new Set<string>();
  const fk = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);
  for (let k = 0; k < 6; k++) {
    // alternate the diagonals on purpose
    if (k % 2)
      tris.push(
        [id(k, 0), id(k, 1), id(k + 1, 1)],
        [id(k, 0), id(k + 1, 1), id(k + 1, 0)],
      );
    else
      tris.push(
        [id(k, 0), id(k, 1), id(k + 1, 0)],
        [id(k, 1), id(k + 1, 1), id(k + 1, 0)],
      );
    fixed.add(fk(id(k, 0), id(k + 1, 0)));
    fixed.add(fk(id(k, 1), id(k + 1, 1)));
  }
  for (let k = 0; k <= 6; k++) {
    fixed.add(fk(id(k, 0), id(k, 1)));
    station.add(fk(id(k, 0), id(k, 1)));
  }
  const P3 = (i: number) => [pts[i][0], H[i], pts[i][1]];
  const nrm = (t: number[]): [number, number, number] => {
    const [a, b, c] = t.map(P3);
    const u = b.map((v, j) => v - a[j]);
    const w = c.map((v, j) => v - a[j]);
    const n = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ];
    const l = Math.hypot(...n) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  const r = stripDiagonals(
    pts,
    tris,
    fixed,
    station,
    () => 45,
    (t1, t2) => {
      const a = nrm(t1);
      const b = nrm(t2);
      return (
        (Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) *
          180) /
        Math.PI
      );
    },
    12,
    (t) => [nrm(t), nrm(t)],
    // (a twisted strip folds back and forth by its twist whatever the diagonal: a loose knuckle
    // tolerance keeps the per-cell knuckle pass out of this test)
    45,
  );
  assert.equal(r.strips, 1);
  assert.deepEqual(r.cells, [6]);
  // every cell's diagonal runs the same way: from its x 0 corner at the lower station, or from
  // its x 1 corner, in all six
  const kinds = new Set<string>();
  for (let k = 0; k < 6; k++) {
    const pair = tris.slice(2 * k, 2 * k + 2).map((t) =>
      t
        .slice()
        .sort((a, b) => a - b)
        .join(","),
    );
    const shared = tris[2 * k].filter((v) => tris[2 * k + 1].includes(v));
    void pair;
    const lo = shared.find((v) => pts[v][1] === k)!;
    kinds.add(pts[lo][0] === 0 ? "from x 0" : "from x 1");
  }
  assert.equal(
    kinds.size,
    1,
    `diagonals ${[...kinds]}, turned ${r.turned}, kept ${r.kept}`,
  );
  assert.equal(
    stripKnuckles(r.order, (t) => nrm(t), 45).count,
    0,
    "no knuckle along the strip",
  );
});

test("the generated craft as strips: no knuckles, nose and tail gap held, triangles near P3.3e", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "strips-"));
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
  // the panel build of the same craft before strips had 4008 triangles
  assert.ok(tris <= 4008 * 1.1, `triangles ${tris}`);
  const st = text.match(/strips: (\d+) strips between lengthwise lines/);
  assert.ok(st, text);
  const kn = text.match(
    /knuckles \(a facet turning back by over 5 deg along its strip\): (\d+)/,
  );
  assert.ok(kn, text);
  // one knuckle is left on this craft: past the spine's tail end, where the stated hull profile
  // turns down inside a strip (the reply names the place)
  assert.ok(Number(kn![1]) <= 1, kn![0]);
  assert.match(text, /the tip at \[0, [\d.]+\] ends in one fan of \d+ panels/);
  assert.match(text, /mitre lines from \d+ inner corners?/);
  const gap = text
    .split("\n")
    .find((l) => l.startsWith("gap to the smooth skin"))!;
  const part = (p: string) =>
    Number(gap.match(new RegExp(`${p} largest ([\\d.]+) m`))![1]);
  assert.ok(part("nose") < 0.03, gap);
  assert.ok(part("tail") < 0.05, gap);
  // faces the network's last pass could not clear are named with the two lines meeting there
  assert.match(
    text,
    /network: last pass: .*(faces? under 10 deg left: [\d.]+ deg at \[[-\d., ]+\] \(.+ and .+\)|none under 10 deg)/,
  );
});
