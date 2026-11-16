// P7.2 (development time): lay out the body UVs on the female base, print the chart report and
// draw the layout with stretch. Usage: node uvs.ts <evidence folder> [tag] [--write]
// --write stores the UVs as carried data in both base documents (src/core3d/human/data).
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { baseDoc, loadBase } from "../../../../../src/core3d/human/base.ts";
import {
  bodyUVs,
  uvLines,
  withUVs,
} from "../../../../../src/core3d/human/uv.ts";
import { fixedToJSON } from "../../../../../src/core3d/soft/fixed/index.ts";

const [ev, tag = "u1", ...flags] = process.argv.slice(2);
fs.mkdirSync(ev, { recursive: true });
const f = loadBase("female");
const b = bodyUVs(f);
const lines = uvLines(b);
console.log(lines.join("\n"));
fs.writeFileSync(path.join(ev, `uv-${tag}.txt`), lines.join("\n") + "\n");

// the layout: each face filled by its stretch (green none, yellow 1.5, red 2.5 and over), edges dark
const S = 1024;
const img = new Uint8Array(S * S * 3).fill(250);
const T = f.triangles;
const P = f.positions;
for (let t = 0; t < T.length / 3; t++) {
  const u = [0, 1, 2].map((k) => [
    b.uv[t * 6 + k * 2] * S,
    b.uv[t * 6 + k * 2 + 1] * S,
  ]);
  const g = (k: number) => [
    P[T[t * 3 + k] * 3],
    P[T[t * 3 + k] * 3 + 1],
    P[T[t * 3 + k] * 3 + 2],
  ];
  // anisotropy from the edge lengths ratio between 3D and UV
  const l3 = [0, 1, 2].map((k) =>
    Math.hypot(...g(k).map((x, i) => x - g((k + 1) % 3)[i])),
  );
  const l2 = [0, 1, 2].map((k) =>
    Math.hypot(u[k][0] - u[(k + 1) % 3][0], u[k][1] - u[(k + 1) % 3][1]),
  );
  const r = l2.map((x, i) => x / (l3[i] || 1e-9));
  const an = Math.max(...r) / Math.max(1e-9, Math.min(...r));
  const s = Math.min(1, Math.max(0, (an - 1) / 1.5));
  const col = [
    Math.round(80 + 175 * s),
    Math.round(200 - 120 * Math.max(0, s - 0.4)),
    90,
  ];
  const x0 = Math.floor(Math.min(...u.map((p) => p[0]))),
    x1 = Math.ceil(Math.max(...u.map((p) => p[0])));
  const y0 = Math.floor(Math.min(...u.map((p) => p[1]))),
    y1 = Math.ceil(Math.max(...u.map((p) => p[1])));
  const det =
    (u[1][0] - u[0][0]) * (u[2][1] - u[0][1]) -
    (u[2][0] - u[0][0]) * (u[1][1] - u[0][1]);
  if (Math.abs(det) < 1e-9) continue;
  for (let y = Math.max(0, y0); y <= Math.min(S - 1, y1); y++)
    for (let x = Math.max(0, x0); x <= Math.min(S - 1, x1); x++) {
      const px = x + 0.5,
        py = y + 0.5;
      const l1 =
        ((px - u[0][0]) * (u[2][1] - u[0][1]) -
          (u[2][0] - u[0][0]) * (py - u[0][1])) /
        det;
      const l2b =
        ((u[1][0] - u[0][0]) * (py - u[0][1]) -
          (px - u[0][0]) * (u[1][1] - u[0][1])) /
        det;
      const l0 = 1 - l1 - l2b;
      if (l0 < 0 || l1 < 0 || l2b < 0) continue;
      const edge = Math.min(l0, l1, l2b) < 0.06 ? 0.55 : 1;
      const i = (y * S + x) * 3;
      for (let c = 0; c < 3; c++) img[i + c] = col[c] * edge;
    }
}
await sharp(Buffer.from(img), { raw: { width: S, height: S, channels: 3 } })
  .png()
  .toFile(path.join(ev, `uv-layout-${tag}.png`));
console.log(path.join(ev, `uv-layout-${tag}.png`));

if (flags.includes("--write")) {
  for (const sex of ["female", "male"] as const) {
    const doc = baseDoc(sex) as unknown as Record<string, unknown>;
    const fx = withUVs(loadBase(sex), b);
    doc.frozen = fixedToJSON(fx);
    fs.writeFileSync(
      new URL(
        `../../../../../src/core3d/human/data/base-${sex}.json`,
        import.meta.url,
      ),
      JSON.stringify(doc),
    );
    console.log(`wrote uv into base-${sex}.json`);
  }
}
