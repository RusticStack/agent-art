// Textures, materials and surrounds on the CPU renderer (native/render/src/pbr.rs): a textured
// sheet (maps with a normal map, occlusion and emissive), a materials sheet with glass and a
// stated surround, and the prefilter give equal bytes in native on 1, 4 and 24 threads and WASM.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { loadKernels } from "../../../src/core3d/backends/kernels.ts";
import type { RasterKernels } from "../../../src/core3d/backends/kernels.ts";
import { cpuSheet, cpuUnsupported } from "../../../src/core3d/look/compose.ts";
import {
  baseCube,
  forgetEnvironments,
} from "../../../src/core3d/look/envmap.ts";
import { wireEnvironment } from "../../../src/core3d/look/environment.ts";
import { decodePNG, encodePNG } from "../../../src/base/png.js";
import { box } from "./solids.ts";

process.env.AGENT_ART_HOME ??= "C:/dev-overflow/claude-tmp/B4-render/test-home";

const f32 = (a: ArrayLike<number>) =>
  new Uint8Array(Float32Array.from(a).buffer);
const u32 = (a: ArrayLike<number>) =>
  new Uint8Array(Uint32Array.from(a).buffer);
const views = [
  { name: "front_left", az: 45, el: 30 },
  { name: "top", az: 0, el: 90 },
];
const LOOK = {
  shadows: true,
  ground: "#8d9196",
  key: 1.7,
  dir: [-0.45, 0.8, 0.45],
  top: 0.9,
  ambient: 0.5,
  underside: "#262a30",
  fill: 0.22,
  rim: 0.15,
  environment: 0.45,
  contact: 0.6,
  exposure: 1,
};

/** A 64 px map of stripes (rgba from x, y). */
function map(f: (x: number, y: number) => number[]): Uint8Array {
  const s = 64;
  const d = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) d.set(f(x, y), (y * s + x) * 4);
  return encodePNG(s, s, d);
}

function textured() {
  const m = box(1, 0.5, 0.25);
  const n = m.indices.length / 3;
  const uv: number[] = [];
  for (let t = 0; t < n; t++) uv.push(0, 0, 1, 0, 0, 1);
  return {
    positions: f32(m.positions),
    indices: u32(m.indices),
    edges: "feature",
    textured: true,
    texture: {
      uv: f32(uv),
      baseColor: map((x, y) => [100 + ((x * 3) % 120), 90, 80 + y, 255]),
      metallicRoughness: map((x) => [200, 60 + x * 2, x > 32 ? 255 : 0, 255]),
      emissive: map((x, y) =>
        x < 8 && y < 8 ? [255, 120, 0, 255] : [0, 0, 0, 255],
      ),
      normal: map((x) => [
        128 + Math.round(60 * Math.sin(x / 3)),
        128,
        230,
        255,
      ]),
      occlusion: 0.6,
      environment: true,
    },
    look: LOOK,
    scale: { mode: "fit" },
    focus: null,
    views,
    tile: 96,
    band: 40,
    gap: 8,
    columns: 2,
  } as never;
}

function glass() {
  const a = box(0.1, 0.1, 0.1);
  const b = box(0.16, 0.12, 0.004);
  const pos = [
    ...a.positions,
    ...Array.from(b.positions, (v, i) => v + (i % 3 === 2 ? 0.08 : 0)),
  ];
  const na = a.positions.length / 3;
  const idx = [...a.indices, ...Array.from(b.indices, (i) => i + na)];
  const of = [
    ...Array(a.indices.length / 3).fill(1),
    ...Array(b.indices.length / 3).fill(2),
  ];
  const steel = {
    name: "steel",
    colour: [0.6, 0.6, 0.62],
    roughness: 0.3,
    metallic: 1,
    clearcoat: 0.5,
    clearcoatRoughness: 0.05,
    transmission: 0,
    ior: 1.5,
    thickness: 0,
    tint: null,
    emissive: null,
    emissiveStrength: 1,
  };
  const gl = {
    ...steel,
    name: "glass",
    metallic: 0,
    clearcoat: 0,
    roughness: 0.05,
    transmission: 0.9,
    tint: [0.6, 0.8, 0.9],
  };
  return {
    positions: f32(pos),
    indices: u32(idx),
    edges: "feature",
    materials: { list: [steel, gl], of: u32(of), reflect: 1 },
    environment: wireEnvironment("shop"),
    look: { ...LOOK, ground: false },
    scale: { mode: "fit" },
    focus: null,
    views,
    tile: 96,
    band: 40,
    gap: 8,
    columns: 2,
  } as never;
}

/** Glass regions without materials: the pane in clay and in its own colour. */
function pane(colours: boolean) {
  const r = glass() as Record<string, unknown>;
  const T = new Uint32Array((r.indices as Uint8Array).buffer).length / 3;
  const of = new Uint32Array((r.materials as { of: Uint8Array }).of.buffer);
  const tris = [...Array(T).keys()].filter((t) => of[t] === 2);
  const fc: number[] = [];
  for (let t = 0; t < T; t++)
    fc.push(...(of[t] === 2 ? [0.3, 0.7, 0.4] : [0.8, 0.3, 0.2]));
  return {
    ...r,
    materials: null,
    environment: undefined,
    look: LOOK,
    useColors: colours,
    faceColors: colours ? f32(fc) : undefined,
    glass: u32(tris),
  } as never;
}

/** Detail maps (the normal map and its occlusion) on a sheet without a texture. */
function withDetail(r: Record<string, unknown>) {
  const n = new Uint32Array((r.indices as Uint8Array).buffer).length / 3;
  const uv: number[] = [];
  for (let t = 0; t < n; t++) uv.push(0, 0, 1, 0, 0, 1);
  return {
    ...r,
    detail: {
      uv: f32(uv),
      normal: map((x) => [
        128 + Math.round(70 * Math.sin(x / 3)),
        128,
        220,
        255,
      ]),
      metallicRoughness: map((_x, y) => [y < 20 ? 60 : 255, 128, 0, 255]),
      occlusion: 0.8,
    },
  } as never;
}

function kernels(t: { skip(m: string): void }) {
  const nat = loadKernels("native");
  const wasm = loadKernels("wasm");
  if (
    typeof nat === "string" ||
    typeof wasm === "string" ||
    !nat.raster ||
    !wasm.raster
  ) {
    t.skip("native renderer not built");
    return null;
  }
  return { nat: nat.raster, wasm: wasm.raster };
}

test("surface sheets: native threads and WASM give equal RGBA", (t) => {
  const k = kernels(t);
  if (!k) return;
  for (const [name, req] of [
    ["textured", textured()],
    [
      "bump without a normal map",
      (() => {
        const r = textured() as { texture: Record<string, unknown> };
        r.texture = {
          ...r.texture,
          normal: undefined,
          height: map((x, y) => {
            const v = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? 200 : 60;
            return [v, v, v, 255];
          }),
        };
        return r as never;
      })(),
    ],
    ["glass", glass()],
    ["pane", pane(false)],
    ["pane in colours", pane(true)],
    [
      "cut-out casting shadows",
      (() => {
        const r = textured() as { texture: Record<string, unknown> };
        r.texture = {
          ...r.texture,
          baseColor: map((x, y) => {
            const dx = (x % 16) - 8,
              dy = (y % 16) - 8;
            return [90, 160, 80, dx * dx + dy * dy < 25 ? 0 : 255];
          }),
          alphaTest: 0.5,
        };
        return r as never;
      })(),
    ],
    ["detail on clay", withDetail(pane(false))],
    ["detail on materials", withDetail(glass())],
    [
      "surround backdrop",
      {
        ...(glass() as object),
        environment: { ...wireEnvironment("shop"), backdrop: { blur: 0.3 } },
        views: [
          ...views,
          { name: "persp", camera: { fov: 50, az: 30, el: 20, distance: 0.4 } },
        ],
      } as never,
    ],
  ] as const) {
    assert.equal(cpuUnsupported(req), null, name);
    const hash = (r: RasterKernels, threads: number): string => {
      forgetEnvironments();
      return createHash("sha256")
        .update(decodePNG(Buffer.from(cpuSheet(req, r, { threads }).png)).data)
        .digest("hex");
    };
    const want = hash(k.wasm, 1);
    for (const th of [1, 4, 24])
      assert.equal(hash(k.nat, th), want, `${name}, ${th} threads`);
  }
});

test("prefilter: native threads and WASM give equal floats; a flat surround stays flat", (t) => {
  const k = kernels(t);
  if (!k) return;
  const base = baseCube({ kind: "studio" });
  const h = (a: Float32Array) =>
    createHash("sha256").update(new Uint8Array(a.buffer)).digest("hex");
  const want = h(k.wasm.prefilter(base));
  for (const th of [1, 4, 24])
    assert.equal(
      h(k.nat.prefilter(base, { threads: th })),
      want,
      `${th} threads`,
    );
  const flat = k.nat.prefilter(new Float32Array(base.length).fill(0.25));
  for (let i = 0; i < flat.length - 32 * 32 * 2; i += 9973)
    assert.ok(Math.abs(flat[i] - 0.25) < 1e-4, `float ${i}: ${flat[i]}`);
});

test("surface sheets: what the CPU does not draw goes to the browser", () => {
  const r = textured() as Record<string, unknown>;
  assert.equal(
    cpuUnsupported({ ...r, texture: null } as never),
    "textured (a .glb file)",
  );
});
