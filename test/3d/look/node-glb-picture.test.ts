// What left the studio page in package B5: a .glb's triangles (backends/gltf.ts `glbLookMesh`)
// and picture decode and encode (backends/picture.ts) in Node, against the page's own loader,
// decoder and encoder on the browser backend.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Renderer, bytesOf } from "../../../src/core3d/backends/renderer.ts";
import { glbLookMesh } from "../../../src/core3d/backends/gltf.ts";
import {
  decodeRgba,
  encodeRgba,
} from "../../../src/core3d/backends/picture.ts";
import { decodePNG, encodePNG } from "../../../src/base/png.js";

const before = process.env.AGENT_ART_RENDERER;
process.env.AGENT_ART_RENDERER = "browser";
const r = new Renderer();
after(async () => {
  await r.close();
  if (before === undefined) delete process.env.AGENT_ART_RENDERER;
  else process.env.AGENT_ART_RENDERER = before;
});

/** A small .glb: a coloured cube under a turned, scaled parent, a matrix node, a red material. */
function glb(): Uint8Array {
  const bin: number[] = [];
  const views: object[] = [];
  const acc: object[] = [];
  const put = (arr: Float32Array | Uint16Array | Uint8Array, a: object) => {
    while (bin.length % 4) bin.push(0);
    const off = bin.length;
    bin.push(...new Uint8Array(arr.buffer));
    views.push({ buffer: 0, byteOffset: off, byteLength: arr.byteLength });
    acc.push({ bufferView: views.length - 1, ...a });
    return acc.length - 1;
  };
  const P = new Float32Array([
    0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1,
  ]);
  const pos = put(P, {
    componentType: 5126,
    count: 6,
    type: "VEC3",
    min: [0, 0, 0],
    max: [1, 1, 1],
  });
  const ind = put(new Uint16Array([0, 1, 2, 0, 2, 3, 0, 1, 4, 1, 5, 4]), {
    componentType: 5123,
    count: 12,
    type: "SCALAR",
  });
  const col = put(
    new Uint8Array([
      255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 10, 20, 30, 255, 200, 100,
      50, 255, 1, 2, 3, 255,
    ]),
    {
      componentType: 5121,
      normalized: true,
      count: 6,
      type: "VEC4",
    },
  );
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0, 2] }],
    nodes: [
      {
        mesh: 0,
        translation: [0.1, 0.2, 0.3],
        rotation: [0, 0.3826834, 0, 0.9238795],
        scale: [2, 1, 0.5],
        children: [1],
      },
      { mesh: 1, translation: [0, 1, 0] },
      { mesh: 1, matrix: [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 3, 0, 0, 1] },
    ],
    meshes: [
      {
        primitives: [
          { attributes: { POSITION: pos, COLOR_0: col }, indices: ind },
        ],
      },
      {
        primitives: [
          { attributes: { POSITION: pos }, indices: ind, material: 0 },
        ],
      },
    ],
    materials: [
      { pbrMetallicRoughness: { baseColorFactor: [0.5, 0.1, 0.02, 1] } },
    ],
    accessors: acc,
    bufferViews: views,
    buffers: [{ byteLength: 0 }],
  };
  while (bin.length % 4) bin.push(0);
  (json.buffers[0] as { byteLength: number }).byteLength = bin.length;
  let js = new TextEncoder().encode(JSON.stringify(json));
  const pad = (4 - (js.length % 4)) % 4;
  js = Uint8Array.from([...js, ...Array(pad).fill(0x20)]);
  const total = 12 + 8 + js.length + 8 + bin.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, js.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(js, 20);
  const b = 20 + js.length;
  dv.setUint32(b, bin.length, true);
  dv.setUint32(b + 4, 0x004e4942, true);
  out.set(bin, b + 8);
  return out;
}

const f32 = (b: unknown) => {
  const u = bytesOf(b as never);
  return new Float32Array(
    u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength),
  );
};

test("glb in Node: the page's loader's triangles, positions and face colours", async () => {
  const g = glb();
  await r.start();
  const page = await r.loadGlb(g);
  const node = glbLookMesh(g);
  const pp = f32(page.positions);
  assert.equal(node.positions.length, pp.length);
  let worst = 0;
  for (let i = 0; i < pp.length; i++)
    worst = Math.max(worst, Math.abs(pp[i] - node.positions[i]));
  assert.ok(worst <= 1e-6, `positions differ by ${worst}`);
  const pi = bytesOf(page.indices as never);
  assert.deepEqual(
    new Uint8Array(node.indices.buffer),
    new Uint8Array(pi.buffer, pi.byteOffset, pi.byteLength),
  );
  assert.ok(page.faceColors && node.faceColors);
  const pc = f32(page.faceColors);
  let cw = 0;
  for (let i = 0; i < pc.length; i++)
    cw = Math.max(cw, Math.abs(pc[i] - node.faceColors![i]));
  assert.ok(cw <= 1e-6, `face colours differ by ${cw}`);
  assert.equal(node.textured, !!page.textured);
});

test("pictures in Node: decode equals the page's canvas, encode is lossless", async () => {
  const w = 37,
    h = 23;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 37 + (i >> 5)) & 255;
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  const png = encodePNG(w, h, rgba) as Uint8Array;
  await r.start();
  const page = await r.decode(png);
  const node = await decodeRgba(png);
  assert.equal(node.width, w);
  assert.deepEqual(node.rgba, bytesOf(page.rgba as never));
  const back = decodePNG(Buffer.from(await encodeRgba(w, h, rgba)));
  assert.deepEqual(new Uint8Array(back.data), rgba);
});
