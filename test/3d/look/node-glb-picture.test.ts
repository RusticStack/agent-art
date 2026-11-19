// What left the studio page in package B5: a .glb's triangles (backends/gltf.ts `glbLookMesh`)
// and picture decode and encode (backends/picture.ts) in Node. B5 checked them against the page's
// own loader, decoder and encoder; the page is gone (B6c), so the glb's numbers are pinned to the
// values that matched it, and decode is checked against the PNG decoder of src/base/png.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { glbLookMesh } from "../../../src/core3d/backends/gltf.ts";
import {
  decodeRgba,
  encodeRgba,
} from "../../../src/core3d/backends/picture.ts";
import { decodePNG, encodePNG } from "../../../src/base/png.js";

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

const sha = (a: ArrayBufferView) =>
  createHash("sha256")
    .update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength))
    .digest("hex");

test("glb in Node: the triangles, positions and face colours the page's loader gave (B5)", () => {
  const node = glbLookMesh(glb());
  const got = {
    triangles: node.indices.length / 3,
    positions: sha(node.positions),
    indices: sha(node.indices),
    faceColors: node.faceColors ? sha(node.faceColors) : null,
    textured: node.textured,
  };
  assert.deepEqual(got, {
    triangles: 12,
    positions:
      "cff0f5ad9f25fc1010e62ec1e2d63341111c861a9de5021a4a9985f47a6c917f",
    indices: "4c29db7c8bd257726d5ba653b253986643553d0729f41bf80027e11d32d1d234",
    faceColors:
      "3a6a85063b7021b5f04a9041b9b7ea0477b4fc9b277e8ff9afcc150c142c7d2d",
    textured: false,
  });
});

test("pictures in Node: decode equals the PNG's own pixels, encode is lossless", async () => {
  const w = 37,
    h = 23;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 37 + (i >> 5)) & 255;
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  const png = encodePNG(w, h, rgba) as Uint8Array;
  const node = await decodeRgba(png);
  assert.equal(node.width, w);
  assert.deepEqual(node.rgba, rgba);
  const back = decodePNG(Buffer.from(await encodeRgba(w, h, rgba)));
  assert.deepEqual(new Uint8Array(back.data), rgba);
});
