// P3.3h generated proof (not product code): the two test pairs of the form measure as sheets with
// their tables. Per model: a shaded view through a fixed camera, the front outline sheet (picture
// outline cyan, model outline red) and the form table with the outline medians beside it.
// Run: node docs/plans/3d-replan/handover/P3.3h/gen-proof.ts <out>
import fs from "node:fs";
import path from "node:path";
import { formMeasure } from "../../../../../src/core3d/compare/form.ts";
import {
  outlineNumbers,
  outlineSheet,
} from "../../../../../src/core3d/compare/outlines.ts";
import {
  encodePng,
  renderCrop,
} from "../../../../../src/core3d/backends/picture.ts";
import { camBasis } from "../../../../../src/core3d/ref/campairs.ts";
import { shadedRender } from "../../../../../src/core3d/ref/depth.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import type { References } from "../../../../../src/core3d/ref/refset.ts";
import {
  podPair,
  skinPair,
} from "../../../../../test/3d/compare/formshapes.ts";

const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });

async function sheet(
  file: string,
  title: string,
  refs: References,
  models: [string, RegionMesh][],
  region: Parameters<typeof formMeasure>[2][number],
  centre: [number, number, number],
  distance: number,
): Promise<string[]> {
  const text: string[] = [title];
  const tiles: string[] = [];
  for (const [name, m] of models) {
    const q = ["pic_front", "pic_back", "pic_left", "pic_top"].map((p) => ({
      outline: "silhouette",
      picture: p,
    }));
    const g = outlineNumbers(m, refs, q, { tolerance: 0.02 });
    const f = formMeasure(m, refs, [region]);
    text.push(
      `== ${name}`,
      `outline medians: ${g.gaps.map((x) => `${x.view} ${x.median_m} m`).join(", ")}`,
      ...f.lines,
    );
    const shot = path.join(
      out,
      `${path.basename(file, ".png")}-${name}-shaded.png`,
    );
    const cam = camBasis(
      { az: 30, el: 22, roll: 0, distance, fov: 30, sx: 0, sy: 0 },
      centre,
      560,
      380,
    );
    await encodePng(shadedRender(m, cam, 560, 380), shot);
    const ol = path.join(
      out,
      `${path.basename(file, ".png")}-${name}-front.png`,
    );
    await outlineSheet(g.gaps[0], null, ol);
    tiles.push(shot, ol);
  }
  // the table as a picture
  const W = 1700;
  const lh = 17;
  const H = text.length * lh + 20;
  const blank = await encodePng({
    width: W,
    height: H,
    channels: 3,
    data: new Uint8Array(W * H * 3).fill(22),
  });
  const esc = (s: string) => s.replace(/[<>&"]/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${text
    .map(
      (l, i) =>
        `<text x="8" y="${18 + i * lh}" font-family="monospace" font-size="13" fill="${l.startsWith("worst") ? "#ffd84a" : l.startsWith("==") ? "#36e0ff" : "#e8e8e8"}">${esc(l)}</text>`,
    )
    .join("")}</svg>`;
  await renderCrop(
    blank,
    { x: 0, y: 0, w: W, h: H },
    1,
    { left: 0, top: 0 },
    svg,
    file,
  );
  fs.writeFileSync(file.replace(/\.png$/, ".txt"), text.join("\n"));
  return [file, ...tiles];
}

const pods = podPair(path.join(out, "pods-refs"));
const a = await sheet(
  path.join(out, "pods-table.png"),
  "lump pod and box pod against one picture pod (between them): x 2.4 to 3.6, z -2 to 2 m",
  pods.refs,
  [
    ["picture-pod", pods.pic],
    ["lump", pods.lump],
    ["box", pods.box],
  ],
  { name: "pod", span: [2.4, 3.6], length: [-2, 2] },
  [3, 0, 0],
  9,
);
const skins = skinPair(path.join(out, "skins-refs"));
const b = await sheet(
  path.join(out, "skins-table.png"),
  "a smooth skin, clean and with 8 mm of seeded noise, against the clean skin's pictures",
  skins.refs,
  [
    ["clean", skins.clean],
    ["noisy", skins.noisy],
  ],
  { name: "skin", span: [0, 0.7], length: [-0.8, 0.8] },
  [0, 0, 0],
  5,
);
console.log([...a, ...b].join("\n"));
