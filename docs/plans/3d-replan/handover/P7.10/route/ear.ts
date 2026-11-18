// P7.10 face route (development time): the ear both ways for the owner's decision: the stated ear
// of the template beside the dense source ear of the current base, same views and scale, both sexes.
// Usage: node ear.ts <out png>
import { headOf } from "./frame.ts";
import { renderTex } from "../render.ts";
import { sheet, viewAt } from "../../P7.1/render.ts";
import type { Tile } from "../../P7.1/render.ts";
type V3 = [number, number, number];
const out = process.argv[2];
const views: [string, number, number][] = [
  ["side", 90, 0],
  ["front 3/4", 50, 5],
  ["back 3/4", 140, 5],
  ["from behind", 180, 0],
];
const rows: Tile[][] = [],
  labels: string[][] = [];
for (const sex of ["female", "male"] as const) {
  const { m, fr, base } = headOf(sex);
  const k = fr.scale / 1000;
  const c: V3 = [
    0.068 * fr.scale,
    fr.eye[1] - 0.02 * fr.scale,
    fr.eye[2] - 0.085 * fr.scale,
  ];
  const earT = m.zone.filter((z) => /^(ear|ear_back)$/.test(z)).length / 2;
  let denseT = 0;
  const bp = base.positions,
    bt = base.triangles;
  for (let t = 0; t < bt.length / 3; t++) {
    const p = [0, 1, 2].map((q) => bt[t * 3 + q]);
    if (
      p.every(
        (v) =>
          bp[v * 3] > 0.06 * fr.scale &&
          bp[v * 3 + 1] > fr.eye[1] - 0.06 * fr.scale &&
          bp[v * 3 + 1] < fr.eye[1] + 0.02 * fr.scale &&
          Math.abs(bp[v * 3 + 2] - (fr.eye[2] - 0.085 * fr.scale)) <
            0.03 * fr.scale,
      )
    )
      denseT++;
  }
  for (const [label, P, T, n] of [
    ["stated ear", m.P, m.T, `${earT} triangles`],
    [
      "dense ear (current base)",
      bp,
      bt,
      `about ${denseT} triangles in the ear box`,
    ],
  ] as const) {
    rows.push(
      views.map(([, a, e]) =>
        renderTex(P, T, null, null, viewAt(a, e), 420, 420, c, 6500, {
          lighting: "soft",
        }),
      ),
    );
    labels.push(views.map(([v]) => `${sex} ${label} ${v}: ${n}`));
  }
  void k;
}
await sheet(
  out,
  rows,
  labels,
  "P7.10 ear both ways (owner's decision): stated ear (template) and the dense source ear, paint off",
);
console.log(out);
