// P1.5 proof pictures: node docs/plans/3d-replan/handover/P1.5/proof.ts <out folder>
// Every picture is made from solids generated here; no outside picture is read.
import fs from "node:fs";
import path from "node:path";
import { Studio, sheetLine } from "../../../../../src/core3d/look/sheet.ts";
import type { SheetOptions } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import type { Mesh } from "../../../../../src/core3d/look/mesh.ts";
import { makeMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import {
  box,
  extrude,
  facetedSphere,
  slottedBlock,
} from "../../../../../test/3d/look/solids.ts";

const out = process.argv[2];
if (!out) throw new Error("give an output folder");
fs.mkdirSync(out, { recursive: true });
const studio = new Studio();
const lines: string[] = [];
async function shot(name: string, m: Mesh, opts: SheetOptions) {
  const t0 = performance.now();
  const s = await studio.sheet(m, opts);
  const file = path.join(out, `${name}.png`);
  fs.writeFileSync(file, s.png);
  lines.push(
    `${(performance.now() - t0).toFixed(0)} ms  ${sheetLine(s, file)}`,
  );
  return s;
}

function regionBox(s = 0.2) {
  const m = box(s, s, s);
  const T = m.indices.length / 3;
  const region: number[] = [];
  for (let t = 0; t < T; t++) {
    const p = [0, 1, 2].map((k) => {
      const v = m.indices[t * 3 + k] * 3;
      return [m.positions[v], m.positions[v + 1], m.positions[v + 2]];
    });
    const axis = [0, 1, 2].find((a) =>
      p.every((q) => Math.abs(q[a] - p[0][a]) < 1e-9),
    ) as number;
    region.push(axis * 2 + (p[0][axis] > 0 ? 0 : 1));
  }
  return makeMesh({
    positions: m.positions,
    triangles: m.indices,
    region,
    regionNames: ["box:x+", "box:x-", "box:y+", "box:y-", "box:z+", "box:z-"],
  });
}

function notchedBar(): Mesh {
  const L = 0.7,
    H = 0.05,
    w = 0.003,
    d = 0.003,
    x = 0.1;
  return extrude(
    [
      [-L / 2, -H / 2],
      [L / 2, -H / 2],
      [L / 2, H / 2],
      [x + w / 2, H / 2],
      [x + w / 2, H / 2 - d],
      [x - w / 2, H / 2 - d],
      [x - w / 2, H / 2],
      [-L / 2, H / 2],
    ],
    0.05,
  );
}

const t0 = performance.now();
await shot("01-block-8-views", slottedBlock(), {});
lines.push(
  `cold (browser start + first sheet) ${(performance.now() - t0).toFixed(0)} ms`,
);
await shot("02-block-shared-scale", slottedBlock(), { scale: "shared" });
for (const [n, c] of [
  ["white", "#ffffff"],
  ["grey", "#808080"],
  ["near-black", "#1a1a1a"],
])
  await shot(`03-exposure-${n}`, box(0.2, 0.2, 0.2), {
    views: ["front_left", "front_left_low", "top", "bottom"],
    clay: c,
  });
await shot("04-sphere-default-light", facetedSphere(), {
  views: ["front", "front_left"],
});
await shot("05-sphere-key-right-ratio-8", facetedSphere(), {
  views: ["front", "front_left"],
  light: { key: "upper_front_right", ratio: 8 },
});
await shot("06-perspective", slottedBlock(), {
  views: [
    { name: "near", camera: { fov: 50, az: 35, el: 25, distance: 0.35 } },
    { name: "far", camera: { fov: 20, az: 35, el: 25, distance: 0.9 } },
  ],
});
await shot("07-notch-whole", notchedBar(), { views: ["front", "front_left"] });
await shot("08-notch-close-up", notchedBar(), {
  views: ["front", "front_left"],
  close: {
    box: [
      [0.08, 0.015, -0.03],
      [0.12, 0.03, 0.03],
    ],
    pad: 0.002,
  },
});
const rb = regionBox();
await shot("09-marks", fromRegionMesh(rb, "region"), {
  mode: "colors",
  views: ["front_left", "back_right", "top", "front_left_low"],
  marks: {
    regions: true,
    landmarks: [{ name: "corner", at: [0.1, 0.1, 0.1] }],
    edges: [
      {
        name: "top front edge",
        points: [
          [-0.1, 0.1, 0.1],
          [0.1, 0.1, 0.1],
        ],
      },
    ],
  },
});
{
  const T = rb.triangles.length / 3;
  const drop = [...Array(T).keys()].find((t) => rb.region[t] === 4) as number;
  const keep = [...Array(T).keys()].filter((t) => t !== drop);
  const holed = makeMesh({
    positions: rb.positions,
    triangles: keep.flatMap((t) =>
      [0, 1, 2].map((k) => rb.triangles[t * 3 + k]),
    ),
    region: keep.map((t) => rb.region[t]),
    regionNames: rb.regions.map((r) => r.name),
  });
  await shot("10-faults", fromRegionMesh(holed), {
    views: ["front_left", "front"],
    faults: checkMesh(holed),
  });
}
{
  const W = 600,
    H = 400,
    dx = 7;
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const inside = x >= 100 + dx && x < 500 + dx && y >= 100 && y < 300;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = inside ? 40 : 230;
      rgba[i + 3] = 255;
    }
  const pic = path.join(out, "generated-reference.png");
  fs.writeFileSync(pic, await studio.encode(W, H, rgba));
  await shot("11-overlay-moved-7px", box(0.4, 0.2, 0.1), {
    views: ["front_left", "top"],
    reference: { file: pic, view: "front", mpp: 0.001 },
  });
}
const warm: number[] = [];
for (let i = 0; i < 5; i++) {
  const t1 = performance.now();
  await studio.sheet(slottedBlock(), {});
  warm.push(performance.now() - t1);
}
lines.push(`warm 8-view sheets: ${warm.map((v) => v.toFixed(0)).join(" ")} ms`);
await studio.close();
fs.writeFileSync(path.join(out, "replies.txt"), lines.join("\n") + "\n");
console.log(lines.join("\n"));
