// P1.8b proof sheets: light (key per camera vs fixed in world), dents (flat triangle normals vs the
// solid's own normals), glass (opaque vs see-through), close-up framing (old padding vs 10 % margin).
//   node docs/plans/3d-replan/handover/P1.8b/proof.ts <out folder>
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { applyPattern } from "../../../../../src/core3d/hard/patterns.ts";
import { formKinds } from "../../../../../src/core3d/hard/forms.ts";
import type { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";
import {
  fromRegionMesh,
  type Mesh,
} from "../../../../../src/core3d/look/mesh.ts";
import { exactNormals } from "../../../../../src/core3d/look/normals.ts";
import {
  Studio,
  sheetLine,
  type SheetOptions,
} from "../../../../../src/core3d/look/sheet.ts";
import { box, slottedBlock } from "../../../../../test/3d/look/solids.ts";

const out = path.resolve(process.argv[2] ?? "evidence/P1.8b");
fs.mkdirSync(out, { recursive: true });
const studio = new Studio();
const shot = async (name: string, m: Mesh, o: SheetOptions) => {
  const s = await studio.sheet(m, o);
  const f = path.join(out, `${name}.png`);
  fs.writeFileSync(f, s.png);
  console.log(sheetLine(s, f));
};
try {
  // 4. light
  const views = ["front_left", "back_right", "back", "front"];
  await shot("light-camera", slottedBlock(), { views, tile: 700 });
  await shot("light-world", slottedBlock(), {
    views,
    tile: 700,
    light: { key: "upper_front_left", space: "world" },
  });

  // 5. dents: the ribbed grip of the dents script
  const cad = await loadCad();
  const grip = formKinds(cad).body({
    op: { id: "grip", kind: "body", inputs: [] },
    params: {
      along: "y",
      stations: [
        {
          at: 0,
          name: "low",
          section: { rect: [0.026, 0.05], corner: { fillet: 0.006 } },
        },
        {
          at: 0.11,
          name: "high",
          section: { rect: [0.03, 0.036], corner: { fillet: 0.006 } },
        },
      ],
    },
    inputs: [],
  } as never).value as Part;
  const face = grip.names().find((n) => n.endsWith(".right"))!;
  applyPattern(cad, grip, "ribs", {
    on: face,
    preset: "ribs",
    count: 12,
    angle: 20,
    width: 0.0025,
    height: 0.0015,
  });
  const rm = partMesh(cad, grip, 0.0001);
  const flat = fromRegionMesh(rm);
  const t0 = performance.now();
  const smooth = { ...flat, normals: exactNormals(grip as never, rm) };
  console.log(
    `exact normals: ${rm.triangles.length / 3} triangles, ${Math.round(performance.now() - t0)} ms`,
  );
  const gv: SheetOptions = {
    views: ["-60:10", "-100:0", "front_right"],
    tile: 760,
  };
  await shot("dents-flat", flat, gv);
  await shot("dents-normals", smooth, gv);

  // 6. glass: a frame with a pane, a block behind it
  const parts: { m: Mesh; region: string; c: number[] }[] = [];
  const mv = (m: Mesh, d: number[]): Mesh => ({
    ...m,
    positions: Array.from(m.positions, (v, i) => v + d[i % 3]),
  });
  parts.push({
    m: mv(box(0.3, 0.04, 0.02), [0, 0.13, 0]),
    region: "frame:top",
    c: [0.6, 0.6, 0.62],
  });
  parts.push({
    m: mv(box(0.3, 0.04, 0.02), [0, -0.13, 0]),
    region: "frame:bottom",
    c: [0.6, 0.6, 0.62],
  });
  parts.push({
    m: mv(box(0.04, 0.22, 0.02), [-0.13, 0, 0]),
    region: "frame:left",
    c: [0.6, 0.6, 0.62],
  });
  parts.push({
    m: mv(box(0.04, 0.22, 0.02), [0.13, 0, 0]),
    region: "frame:right",
    c: [0.6, 0.6, 0.62],
  });
  parts.push({
    m: box(0.22, 0.22, 0.004),
    region: "gl:pane",
    c: [0.55, 0.75, 0.9],
  });
  parts.push({
    m: mv(box(0.08, 0.08, 0.08), [0.02, -0.02, -0.12]),
    region: "blk:body",
    c: [0.8, 0.25, 0.2],
  });
  const P: number[] = [],
    I: number[] = [],
    R: number[] = [],
    C: number[] = [];
  parts.forEach((p, r) => {
    const b = P.length / 3;
    P.push(...p.m.positions);
    for (const i of p.m.indices) I.push(i + b);
    for (let t = 0; t < p.m.indices.length / 3; t++) {
      R.push(r);
      C.push(...p.c);
    }
  });
  const win: Mesh = {
    positions: P,
    indices: I,
    region: R,
    faceColors: C,
    regionNames: parts.map((p) => p.region),
  };
  const wv: SheetOptions = {
    views: ["front", "front_left", "front_right"],
    tile: 700,
    mode: "colors",
  };
  await shot("glass-opaque", win, wv);
  await shot(
    "glass-seethrough",
    { ...win, regionMaterials: { "gl:pane": "glass" } },
    wv,
  );

  // 8. close-up framing of the slot of the block: the old default padding vs the 10 % margin
  const cb: SheetOptions["close"] = {
    box: [
      [-0.02, 0.02, -0.03],
      [0.02, 0.04, 0.03],
    ],
  };
  const diag = Math.hypot(0.04, 0.02, 0.06);
  await shot("close-old-padding", slottedBlock(), {
    views: ["front", "top", "front_left"],
    tile: 700,
    close: { ...cb, pad: 0.15 * diag, margin: 0.12 },
  });
  await shot("close-margin", slottedBlock(), {
    views: ["front", "top", "front_left"],
    tile: 700,
    close: cb,
  });
} finally {
  await studio.close();
}
