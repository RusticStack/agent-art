// The lit pass (native/render/src/shade.rs): native on 1, 4 and 24 threads equals WASM byte for
// byte on a clay sheet and a colours sheet with the look's light, shadows and the mat.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { loadKernels } from "../../../src/core3d/backends/kernels.ts";
import type { RasterKernels } from "../../../src/core3d/backends/kernels.ts";
import { cpuSheet, cpuUnsupported } from "../../../src/core3d/look/compose.ts";
import { decodePNG } from "../../../src/base/png.js";
import { box } from "./solids.ts";

const f32 = (a: ArrayLike<number>) =>
  new Uint8Array(Float32Array.from(a).buffer);
const u32 = (a: ArrayLike<number>) =>
  new Uint8Array(Uint32Array.from(a).buffer);
const views = [
  { name: "front_left", az: 45, el: 30 },
  { name: "top", az: 0, el: 90 },
];

function request(look: boolean) {
  const m = box(1, 0.5, 0.25);
  const n = m.indices.length / 3;
  return {
    positions: f32(m.positions),
    indices: u32(m.indices),
    faceColors: f32(
      Array.from({ length: n * 3 }, (_, i) => 0.2 + ((i * 37) % 60) / 100),
    ),
    useColors: look,
    edges: "feature",
    look: look
      ? {
          shadows: true,
          ground: "#8d9196",
          key: 1.7,
          dir: [-0.45, 0.8, 0.45],
          top: 0.9,
          ambient: 0.5,
          underside: "#262a30",
          fill: 0.22,
          rim: 0.15,
          contact: 0.6,
          exposure: 1,
        }
      : null,
    scale: { mode: "fit" },
    focus: null,
    views,
    tile: 96,
    band: 40,
    gap: 8,
    columns: 2,
  } as never;
}

test("lit sheets: native threads and WASM give equal RGBA", (t) => {
  const nat = loadKernels("native");
  const wasm = loadKernels("wasm");
  if (
    typeof nat === "string" ||
    typeof wasm === "string" ||
    !nat.raster ||
    !wasm.raster
  ) {
    t.skip("native renderer not built");
    return;
  }
  for (const look of [false, true]) {
    const req = request(look);
    assert.equal(cpuUnsupported(req), null);
    const hash = (r: RasterKernels | undefined, threads: number): string =>
      createHash("sha256")
        .update(decodePNG(Buffer.from(cpuSheet(req, r!, { threads }).png)).data)
        .digest("hex");
    const want = hash(wasm.raster, 1);
    for (const th of [1, 4, 24])
      assert.equal(hash(nat.raster, th), want, `look ${look}, ${th} threads`);
  }
});

test("lit sheets: marks, faults, fit, hard edges, seams, a picture camera and a shadow length are equal in native threads and WASM", (t) => {
  const nat = loadKernels("native");
  const wasm = loadKernels("wasm");
  if (
    typeof nat === "string" ||
    typeof wasm === "string" ||
    !nat.raster ||
    !wasm.raster
  ) {
    t.skip("native renderer not built");
    return;
  }
  const base = request(true) as unknown as Record<string, unknown> & {
    look: Record<string, unknown>;
  };
  const n = (base.indices as Uint8Array).byteLength / 12;
  const req = {
    ...base,
    edges: "both",
    hardEdges: u32([0, 1, 1, 2, 2, 3]),
    seams: f32([-0.5, 0.25, 0, 0.5, 0.25, 0]),
    regions: u32(Array.from({ length: n }, (_, i) => (i < n / 2 ? 0 : 1))),
    marks: {
      regions: [
        { n: 1, region: 0 },
        { n: 2, region: 1 },
      ],
      landmarks: [{ n: 3, at: [0.5, 0.25, 0.125] }],
      edges: [
        {
          n: 4,
          points: [
            [-0.5, 0.25, 0.125],
            [0.5, 0.25, 0.125],
          ],
        },
      ],
    },
    faults: [{ n: 5, tris: [0, 1] }],
    fit: [{ ids: [0] }],
    look: { ...base.look, shadow_length: 1.5 },
    views: [
      ...views,
      { name: "camera", camera: { fov: 35, az: 30, el: 25, distance: 2.2 } },
    ],
  } as never;
  assert.equal(cpuUnsupported(req), null);
  const out = (r: RasterKernels | undefined, threads: number) =>
    cpuSheet(req, r!, { threads });
  const hash = (o: ReturnType<typeof out>) =>
    createHash("sha256")
      .update(decodePNG(Buffer.from(o.png)).data)
      .digest("hex");
  const w = out(wasm.raster, 1);
  const want = hash(w);
  for (const th of [1, 4, 24]) {
    const o = out(nat.raster, th);
    assert.equal(hash(o), want, `${th} threads`);
    assert.deepEqual(o.tiles, w.tiles, `${th} threads: tiles, marks and fit`);
  }
  const tiles = w.tiles as {
    name: string;
    marks: unknown[];
    fit?: unknown[];
  }[];
  assert.ok(
    tiles.every((x) => x.fit && x.fit.length === 1),
    "fit numbers per tile",
  );
  assert.ok(
    tiles.some((x) => x.marks.length >= 3),
    "marks placed",
  );
});

test("lit sheets: unsupported fields go to the browser", () => {
  assert.equal(
    cpuUnsupported({
      ...(request(false) as object),
      reference: { data: new Uint8Array(4) },
    } as never),
    "reference",
  );
  assert.equal(
    cpuUnsupported({
      ...(request(false) as object),
      glass: new Uint8Array(4),
    } as never),
    "glass",
  );
});
