// Look service: a reference at a known scale, the model drawn at that scale and over it, the
// largest outline gap measured; the textured mode.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Studio, sheetLine } from "../../../src/core3d/look/sheet.ts";
import { box } from "./solids.ts";

let studio: Studio;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-overlay-"));
before(async () => {
  studio = new Studio();
});
after(async () => {
  await studio.close();
});

/** A light picture with a dark rectangle: the front view of a 0.4 x 0.2 m box at 1 mm per pixel, moved by dx. */
async function rectPicture(name: string, dx: number): Promise<string> {
  const W = 600,
    H = 400;
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const inside = x >= 100 + dx && x < 500 + dx && y >= 100 && y < 300;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = inside ? 40 : 230;
      rgba[i + 3] = 255;
    }
  const file = path.join(dir, name);
  fs.writeFileSync(file, await studio.encode(W, H, rgba));
  return file;
}

test("overlay: a reference moved by 7 px gives a largest gap of 7 px; in place it gives about 0", async () => {
  const m = box(0.4, 0.2, 0.1);
  const run = async (file: string) =>
    studio.sheet(m, {
      views: ["front_left"],
      reference: { file, view: "front", mpp: 0.001 },
    });
  const same = await run(await rectPicture("same.png", 0));
  const moved = await run(await rectPicture("moved.png", 7));
  console.log(
    `overlay gap: in place ${same.overlay?.gapPx.toFixed(2)} px, moved 7 px -> ${moved.overlay?.gapPx.toFixed(2)} px at ${moved.overlay?.at.map(Math.round)}`,
  );
  assert.ok(same.overlay && same.overlay.gapPx <= 1.5);
  assert.ok(moved.overlay && Math.abs(moved.overlay.gapPx - 7) <= 1.5);
  // the gap lies on a vertical side of the rectangle (x 100 or 500 in the picture, moved by 7)
  const x = moved.overlay.at[0];
  assert.ok(
    Math.abs(x - 100) <= 10 || Math.abs(x - 507) <= 10,
    `gap at x ${x}`,
  );
  const [ref, model, overlay] = moved.tiles;
  assert.deepEqual(
    [ref.name, model.name, overlay.name],
    ["reference", "front", "overlay"],
  );
  assert.equal(ref.mpp, model.mpp, "reference and model tile at one scale");
  assert.ok(ref.h === model.h && model.h === overlay.h);
  const reply = sheetLine(moved, "o.png");
  assert.match(reply, /overlay largest gap 7(\.\d)? px at picture \(/);
});

test("overlay: one known length instead of metres per pixel; the model placed by a picture pixel", async () => {
  const file = await rectPicture("len.png", 7);
  const s = await studio.sheet(box(0.4, 0.2, 0.1), {
    views: ["front"],
    reference: {
      file,
      view: "front",
      // the moved rectangle's top edge: 400 px for 0.4 m
      length: { a: [107, 100], b: [507, 100], metres: 0.4 },
      at: [307, 200],
    },
  });
  assert.equal(s.referenceMpp, 0.001);
  assert.ok(s.overlay && s.overlay.gapPx <= 1.5, `gap ${s.overlay?.gapPx}`);
  await assert.rejects(
    studio.sheet(box(1, 1, 1), {
      reference: {
        file,
        view: "front",
        length: { a: [1, 1], b: [1, 1], metres: 1 },
      },
    }),
    /two different pixels/,
  );
});

/** A glTF binary: one square facing +Z with a 2 x 2 texture (red, blue / blue, red). */
async function texturedGlb(file: string) {
  const px = new Uint8Array(16);
  const cols = [
    [220, 30, 30],
    [30, 30, 220],
    [30, 30, 220],
    [220, 30, 30],
  ];
  cols.forEach((c, i) => px.set([...c, 255], i * 4));
  const png = Buffer.from(await studio.encode(2, 2, px));
  const pos = new Float32Array([
    -0.2, -0.2, 0, 0.2, -0.2, 0, 0.2, 0.2, 0, -0.2, 0.2, 0,
  ]);
  const uv = new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]);
  const idx = new Uint32Array([0, 1, 2, 0, 2, 3]);
  const pad4 = (b: Buffer) =>
    Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
  const parts = [
    Buffer.from(pos.buffer),
    Buffer.from(uv.buffer),
    Buffer.from(idx.buffer),
    pad4(png),
  ];
  const offsets: number[] = [];
  let o = 0;
  for (const p of parts) {
    offsets.push(o);
    o += p.length;
  }
  const bin = Buffer.concat(parts);
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0, TEXCOORD_0: 1 },
            indices: 2,
            material: 0,
          },
        ],
      },
    ],
    materials: [
      {
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0,
        },
      },
    ],
    textures: [{ source: 0, sampler: 0 }],
    samplers: [{ magFilter: 9728, minFilter: 9728 }],
    images: [{ bufferView: 3, mimeType: "image/png" }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: offsets[0], byteLength: 48 },
      { buffer: 0, byteOffset: offsets[1], byteLength: 32 },
      { buffer: 0, byteOffset: offsets[2], byteLength: 24 },
      { buffer: 0, byteOffset: offsets[3], byteLength: png.length },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 4,
        type: "VEC3",
        min: [-0.2, -0.2, 0],
        max: [0.2, 0.2, 0],
      },
      { bufferView: 1, componentType: 5126, count: 4, type: "VEC2" },
      { bufferView: 2, componentType: 5125, count: 6, type: "SCALAR" },
    ],
  };
  const j = pad4(Buffer.from(JSON.stringify(json)));
  for (let i = j.length - 1; i >= 0 && j[i] === 0; i--) j[i] = 0x20;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + j.length + 8 + bin.length, 8);
  const chunk = (b: Buffer, type: number) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(b.length, 0);
    h.writeUInt32LE(type, 4);
    return Buffer.concat([h, b]);
  };
  fs.writeFileSync(
    file,
    Buffer.concat([header, chunk(j, 0x4e4f534a), chunk(bin, 0x004e4942)]),
  );
}

test("textured mode: a .glb keeps its texture; clay shows none of it", async () => {
  const file = path.join(dir, "tex.glb");
  await texturedGlb(file);
  const m = await studio.readMesh(file);
  assert.equal(m.textured, true);
  const count = async (mode: "clay" | "textured") => {
    const s = await studio.sheet(m, {
      views: ["front"],
      tile: 700,
      mode,
      edges: false,
    });
    const img = await studio.decode(s.png);
    let red = 0,
      blue = 0;
    for (let i = 0; i < img.rgba.length; i += 4) {
      const [r, g, b] = [img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]];
      if (r > 120 && r > 3 * g && r > 3 * b) red++;
      if (b > 120 && b > 3 * g && b > 3 * r) blue++;
    }
    return { red, blue };
  };
  const tex = await count("textured");
  const clay = await count("clay");
  assert.ok(tex.red > 50000 && tex.blue > 50000, JSON.stringify(tex));
  assert.deepEqual(clay, { red: 0, blue: 0 });
  await assert.rejects(
    studio.sheet(box(1, 1, 1), { mode: "textured" }),
    /needs a mesh read from a \.glb/,
  );
});
