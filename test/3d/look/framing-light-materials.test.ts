// Look service: close-ups framed tightly and in perspective, outlines drawn over the reference row,
// the world origin as the reference anchor, a key fixed in world axes, smooth normals from an
// exact solid, see-through glass regions, and no repeated tile beside a reference.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  Studio,
  sheetLine,
  originToAt,
} from "../../../src/core3d/look/sheet.ts";
import type { Mesh } from "../../../src/core3d/look/mesh.ts";
import { box, slottedBlock } from "./solids.ts";
import { modelPixels } from "./pixels.ts";

let studio: Studio;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-fixes-"));
before(async () => {
  studio = new Studio();
});
after(async () => {
  await studio.close();
});

const moved = (m: Mesh, d: [number, number, number]): Mesh => ({
  ...m,
  positions: Array.from(m.positions, (v, i) => v + d[i % 3]),
});

function merge(parts: { m: Mesh; region: string; colour: number[] }[]): Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const region: number[] = [];
  const faceColors: number[] = [];
  parts.forEach((p, r) => {
    const base = positions.length / 3;
    positions.push(...p.m.positions);
    for (const i of p.m.indices) indices.push(i + base);
    for (let t = 0; t < p.m.indices.length / 3; t++) {
      region.push(r);
      faceColors.push(...p.colour);
    }
  });
  return {
    positions,
    indices,
    region,
    faceColors,
    regionNames: parts.map((p) => p.region),
  };
}

/** A UV sphere, radius 0.1 m, with its exact normals per corner. */
function sphere(): { mesh: Mesh; normals: number[] } {
  const P: number[] = [];
  const T: number[] = [];
  const N = 12,
    M = 18;
  for (let i = 0; i <= N; i++)
    for (let j = 0; j < M; j++) {
      const th = (Math.PI * i) / N,
        ph = (2 * Math.PI * j) / M;
      P.push(
        0.1 * Math.sin(th) * Math.cos(ph),
        0.1 * Math.cos(th),
        0.1 * Math.sin(th) * Math.sin(ph),
      );
    }
  for (let i = 0; i < N; i++)
    for (let j = 0; j < M; j++) {
      const a = i * M + j,
        b = i * M + ((j + 1) % M),
        c = a + M,
        d = b + M;
      T.push(a, c, b, b, c, d);
    }
  const normals: number[] = [];
  for (const v of T)
    normals.push(P[3 * v] / 0.1, P[3 * v + 1] / 0.1, P[3 * v + 2] / 0.1);
  return { mesh: { positions: P, indices: T }, normals };
}

/** Largest step in max channel between horizontal neighbours inside the model of a tile. */
function roughness(
  img: { width: number; rgba: Uint8Array },
  t: { x: number; y: number; w: number; h: number },
) {
  let jumps = 0;
  const lum = (x: number, y: number) => {
    const i = (y * img.width + x) * 4;
    return Math.max(img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]);
  };
  // steps along the middle row and column: flat facets change tone in steps, smooth shading in
  // ones of at most a level or two
  const c = Math.round(t.w * 0.5);
  for (let k = Math.round(t.w * 0.3); k < Math.round(t.w * 0.7); k++) {
    if (Math.abs(lum(t.x + k + 1, t.y + c) - lum(t.x + k, t.y + c)) >= 2)
      jumps++;
    if (Math.abs(lum(t.x + c, t.y + k + 1) - lum(t.x + c, t.y + k)) >= 2)
      jumps++;
  }
  return jumps;
}

test("close-up by box: the box fills the tile but for a 10 % margin", async () => {
  const m = slottedBlock();
  const s = await studio.sheet(m, {
    views: ["front"],
    tile: 700,
    close: {
      box: [
        [-0.05, -0.03, -0.1],
        [0.05, 0.03, 0.1],
      ],
    },
    edges: false,
  });
  // 0.1 m wide box at 90 % of 700 px
  const mpp = s.tiles[0].mpp as number;
  assert.ok(Math.abs(0.1 / mpp - 630) < 3, `box ${0.1 / mpp} px`);
  assert.match(
    sheetLine(s, "o.png"),
    /close-up of \[-0\.05, -0\.03, -0\.1\]\.\.\[0\.05, 0\.03, 0\.1\] m/,
  );
});

test("close-up with a camera: aimed at the box when given by angles, refused when given by position", async () => {
  const m = moved(box(0.02, 0.02, 0.02), [0.3, 0, 0]);
  const both = merge([
    { m: box(0.2, 0.2, 0.2), region: "a:big", colour: [0.7, 0.7, 0.7] },
    { m, region: "b:small", colour: [0.7, 0.2, 0.2] },
  ]);
  const whole = await studio.sheet(both, {
    views: [{ camera: { fov: 30, az: 20, el: 15, distance: 2 } }],
    tile: 700,
  });
  const close = await studio.sheet(both, {
    views: [{ camera: { fov: 30, az: 20, el: 15, distance: 2 } }],
    tile: 700,
    close: {
      box: [
        [0.29, -0.01, -0.01],
        [0.31, 0.01, 0.01],
      ],
    },
  });
  const wi = await studio.decode(whole.png);
  const ci = await studio.decode(close.png);
  const cw = modelPixels(ci, close.tiles[0], close.backdrop);
  const ww = modelPixels(wi, whole.tiles[0], whole.backdrop);
  assert.ok(
    cw.count > 10 * ww.count * 0.05,
    `close ${cw.count} px vs whole ${ww.count} px`,
  );
  assert.ok(cw.w > 300, `the small box is ${cw.w} px wide in the close-up`);
  assert.match(
    sheetLine(close, "o.png"),
    /camera aimed at the box centre \[0\.3, 0, 0\] m from /,
  );
  await assert.rejects(
    studio.sheet(both, {
      views: [{ camera: { fov: 30, position: [2, 1, 2] } }],
      close: {
        box: [
          [0.29, -0.01, -0.01],
          [0.31, 0.01, 0.01],
        ],
      },
    }),
    /cannot reframe view "camera".*fov, az, el/,
  );
});

test("a wrong --scale is refused with the allowed values, not echoed as NaN", () => {
  const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "..",
  );
  const r = spawnSync(
    process.execPath,
    [
      path.join(root, "src/core3d/look/cli.ts"),
      "m.obj",
      "o.png",
      "--scale",
      "big",
    ],
    { encoding: "utf8", timeout: 60000 },
  );
  assert.equal(r.status, 1);
  assert.match(
    r.stderr,
    /--scale "big" is not allowed: use fit, shared, or metres per pixel/,
  );
  assert.doesNotMatch(r.stderr, /NaN/);
});

async function plainPicture(name: string, W = 600, H = 400): Promise<string> {
  const rgba = new Uint8Array(W * H * 4).fill(200);
  const file = path.join(dir, name);
  fs.writeFileSync(file, await studio.encode(W, H, rgba));
  return file;
}

test("outlines over the reference row: no gap of its own, labels inside or beside, the rest in the key; no repeated tile", async () => {
  const file = await plainPicture("plain.png");
  const rect = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): [number, number][] => [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  const s = await studio.sheet(box(0.4, 0.2, 0.1), {
    views: [],
    reference: {
      file,
      view: "front",
      mpp: 0.001,
      gap: false,
      outlines: [
        { name: "body", points: rect(100, 100, 500, 300), colour: "#39d98a" },
        { name: "pin", points: rect(300, 150, 304, 154), colour: "#ff9a1f" },
        { name: "pin2", points: rect(306, 150, 310, 154), colour: "#ff9a1f" },
        { name: "pin3", points: rect(312, 150, 316, 154), colour: "#ff9a1f" },
        {
          name: "gone",
          points: rect(520, 20, 580, 60),
          dashed: true,
          colour: "#ff4fd8",
        },
      ],
    },
  });
  assert.deepEqual(
    s.tiles.map((t) => t.name),
    ["reference", "front", "overlay"],
    "no grid tile repeats the view",
  );
  assert.equal(s.overlay, null, "no gap figure of its own");
  const line = sheetLine(s, "o.png");
  assert.doesNotMatch(line, /largest gap/);
  // green outline pixels on the model tile
  const img = await studio.decode(s.png);
  const t = s.tiles[1];
  let green = 0;
  for (let y = t.y; y < t.y + t.h; y++)
    for (let x = t.x; x < t.x + t.w; x++) {
      const i = (y * img.width + x) * 4;
      if (img.rgba[i + 1] > 180 && img.rgba[i] < 120 && img.rgba[i + 2] < 170)
        green++;
    }
  assert.ok(green > 500, `${green} green pixels`);
  // labels never overlap: every dropped label is in the key, by number
  for (const k of s.outlineKey) assert.match(k, /^\d+ \w+$/);
  if (s.outlineKey.length) assert.match(line, /outline labels under the row: /);
  // without views and without a reference, the default views stay
  const d = await studio.sheet(box(0.1, 0.1, 0.1), { tile: 700 });
  assert.equal(d.tiles.length, 8);
});

test("reference origin: the world origin's picture pixel places the model the same as its box centre's", async () => {
  const file = await plainPicture("origin.png");
  const m = moved(box(0.2, 0.1, 0.1), [0.05, 0.02, 0]);
  const atPic = originToAt([250, 220], [0.05, 0.02, 0], 0, 0, 0.001, false);
  assert.deepEqual(
    atPic.map((v) => Math.round(v * 1000) / 1000),
    [300, 200],
  );
  const a = await studio.sheet(m, {
    views: [],
    reference: {
      file,
      view: "front",
      mpp: 0.001,
      origin: [250, 220],
      gap: false,
    },
  });
  const b = await studio.sheet(m, {
    views: [],
    reference: { file, view: "front", mpp: 0.001, at: [300, 200], gap: false },
  });
  assert.deepEqual(Buffer.from(a.png), Buffer.from(b.png));
  assert.match(
    sheetLine(a, "o.png"),
    /model box centre at picture \(300, 200\) \(from the world origin at picture \(250, 220\)\)/,
  );
  assert.match(
    sheetLine(b, "o.png"),
    /as given by at: the picture pixel of the model's box centre, not of the world origin/,
  );
  // mirrored picture: the right axis runs the other way
  assert.deepEqual(
    originToAt([250, 220], [0.05, 0.02, 0], 0, 0, 0.001, true).map((v) =>
      Math.round(v),
    ),
    [200, 200],
  );
  await assert.rejects(
    studio.sheet(m, { reference: { file, view: "front", origin: [1, 1] } }),
    /needs the picture's scale/,
  );
});

test("key fixed in world axes: the back view still shows form, and the reply says where the key is", async () => {
  const m = slottedBlock();
  const lit = async (space: "camera" | "world") => {
    const s = await studio.sheet(m, {
      views: ["back", "front"],
      tile: 700,
      edges: false,
      light: { key: "upper_front_left", space },
    });
    const img = await studio.decode(s.png);
    const mean = (k: number) => {
      const p = modelPixels(img, s.tiles[k], s.backdrop);
      return p.lum.reduce((a, b) => a + b, 0) / p.lum.length;
    };
    return { back: mean(0), front: mean(1), line: sheetLine(s, "o.png") };
  };
  const cam = await lit("camera");
  const world = await lit("world");
  console.log(
    `mean tone back/front: camera ${cam.back.toFixed(0)}/${cam.front.toFixed(0)}, world ${world.back.toFixed(0)}/${world.front.toFixed(0)}`,
  );
  assert.ok(
    Math.abs(cam.back - cam.front) < 15,
    "camera key: back lit like front",
  );
  assert.ok(
    world.back < world.front,
    "world key from the front: the back is darker",
  );
  assert.ok(
    world.back > 60,
    `back view not near black (${world.back.toFixed(0)})`,
  );
  assert.match(cam.line, /light: key upper_front_left of each view's camera/);
  assert.match(
    world.line,
    /fixed in world axes .*fill from each view's camera/,
  );
});

test("corner normals shade curved faces smoothly; without them facets stay flat", async () => {
  const { mesh, normals } = sphere();
  const run = async (n?: number[]) => {
    const s = await studio.sheet(
      { ...mesh, normals: n },
      { views: ["front"], tile: 700, edges: false },
    );
    const img = await studio.decode(s.png);
    return roughness(img, s.tiles[0]);
  };
  const flat = await run();
  const smooth = await run(normals);
  console.log(
    `tone steps of 2 or more along the middle row and column: flat ${flat}, smooth ${smooth}`,
  );
  assert.ok(flat >= 6 && smooth * 3 < flat, `smooth ${smooth} vs flat ${flat}`);
  await assert.rejects(
    studio.sheet({ ...mesh, normals: [0, 0, 1] }, { views: ["front"] }),
    /normals needs 9 values per triangle/,
  );
});

test("glass regions are see-through and tinted; other region names keep their colour", async () => {
  const pane: Mesh = moved(box(0.3, 0.3, 0.005), [0, 0, 0.1]);
  const block: Mesh = box(0.1, 0.1, 0.1);
  const m = merge([
    { m: block, region: "blk:body", colour: [0.85, 0.1, 0.1] },
    { m: pane, region: "gl:pane", colour: [0.2, 0.3, 0.9] },
  ]);
  const centre = async (mats?: Record<string, string>) => {
    const s = await studio.sheet(
      { ...m, regionMaterials: mats },
      {
        views: ["front"],
        tile: 700,
        mode: "colors",
        edges: false,
      },
    );
    const img = await studio.decode(s.png);
    const t = s.tiles[0];
    const i = ((t.y + t.h / 2) * img.width + t.x + t.w / 2) * 4;
    return [img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]];
  };
  const opaque = await centre();
  const glass = await centre({ "gl:pane": "glass" });
  const other = await centre({ "gl:pane": "steel" });
  console.log(`centre pixel: opaque ${opaque}, glass ${glass}`);
  assert.ok(opaque[2] > opaque[0], "opaque pane hides the red block");
  assert.ok(glass[0] > glass[2], "through glass the red block shows");
  assert.deepEqual(
    other,
    opaque,
    "a material other than glass keeps the region colour",
  );
});
