// The look's probes on the CPU renderer (package B5): the drawn square (native and
// WASM) gives the same bytes as the TypeScript one-sample reference
// (look/probe.ts `shadeProbe`), with and without the studio surround, under the tone curve and
// clipped; and a sheet's value check and light probe come from the CPU when the backend is cpu.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadKernels } from "../../../src/core3d/backends/kernels.ts";
import type { RasterKernels } from "../../../src/core3d/backends/kernels.ts";
import {
  cpuProbe,
  cpuSheet,
  cpuUnsupported,
} from "../../../src/core3d/look/compose.ts";
import { prefiltered } from "../../../src/core3d/look/envmap.ts";
import {
  probeFrame,
  rowsTimes,
  shadeProbe,
} from "../../../src/core3d/look/probe.ts";
import type { ProbeInput, V3 } from "../../../src/core3d/look/probe.ts";
import { box } from "./solids.ts";

process.env.AGENT_ART_HOME ??= "C:/dev-overflow/claude-tmp/B5-render/test-home";

const unit = (v: number[]): V3 => {
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const lin = (c: number) =>
  c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;

function inputs(env: Float32Array): ProbeInput[] {
  const lights = [
    { dir: unit([-0.45, 0.8, 0.45]), col: [1.7, 1.65, 1.6] as V3 },
    { dir: unit([0, 1, 0]), col: [0.35, 0.35, 0.35] as V3 },
    { dir: unit([0.8, -0.1, 0.45]), col: [0.22, 0.22, 0.22] as V3 },
    { dir: unit([0.2, 0.5, -0.8]), col: [0.15, 0.15, 0.15] as V3 },
  ];
  const out: ProbeInput[] = [];
  let k = 0;
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++)
      for (let l = -1; l <= 1; l++) {
        if (!i && !j && !l) continue;
        const n = unit([i + 0.13 * l, j, l + 0.07 * i]);
        const fr = probeFrame(n);
        const rot = [0, 1, 2].flatMap((r) => [fr[0][r], fr[1][r], fr[2][r]]);
        for (const withEnv of [false, true]) {
          k++;
          out.push({
            lights: lights.map((x) => ({
              dir: rowsTimes(fr, x.dir),
              col: x.col,
            })),
            up: rowsTimes(fr, [0, 1, 0]),
            sky: [0.5, 0.5, 0.5],
            ground: [0.02, 0.025, 0.03],
            colour: [
              lin(0.36 + (k % 5) * 0.12),
              lin(0.4),
              lin(0.2 + (k % 3) * 0.3),
            ],
            roughness: [1, 0.7, 0.35, 0.05][k % 4],
            metalness: k % 7 === 0 ? 1 : 0,
            env: withEnv ? 0.45 * (k % 2 ? 1 : 0.9) : 0,
            envData: withEnv ? env : new Float32Array(0),
            envRot: rot,
            tone: k % 3 === 0 ? 0.8 : -1,
          });
        }
      }
  return out;
}

test("probes: the drawn square equals the one-sample reference (native and WASM)", async () => {
  const nat = (loadKernels("native") as { raster: RasterKernels }).raster;
  const wasm = (loadKernels("wasm") as { raster: RasterKernels }).raster;
  const env = prefiltered({ kind: "studio" }, nat, { disk: false }).env;
  const rows = inputs(env);
  const bad: string[] = [];
  for (const p of rows) {
    const want = shadeProbe(p);
    const got = cpuProbe(nat, p);
    const w = cpuProbe(wasm, p);
    if (want.join() !== got.join() || got.join() !== w.join())
      bad.push(`want ${want} native ${got} wasm ${w}`);
  }
  assert.equal(bad.length, 0, bad.slice(0, 8).join("\n"));
  assert.ok(rows.length >= 50);
});

const f32 = (a: ArrayLike<number>) =>
  new Uint8Array(Float32Array.from(a).buffer);
const u32 = (a: ArrayLike<number>) =>
  new Uint8Array(Uint32Array.from(a).buffer);

test("probes: a look sheet's value check and light probe draw on the CPU", async () => {
  const nat = (loadKernels("native") as { raster: RasterKernels }).raster;
  const m = box(1, 0.5, 0.25);
  const req = {
    positions: f32(m.positions),
    indices: u32(m.indices),
    edges: "feature",
    look: {
      shadows: false,
      ground: false,
      key: 1.7,
      dir: [-0.45, 0.8, 0.45],
      top: 0.35,
      ambient: 0.55,
      fill: 0.25,
      rim: 0.2,
      check: ["#808080", "#c04030"],
      probe: {
        normals: [
          [0, 1, 0],
          [1, 0, 0],
          [0, -1, 0],
        ],
        colour: "#ffffff",
        roughness: 1,
      },
    },
    scale: { mode: "fit" },
    focus: null,
    views: [{ name: "front", az: 0, el: 0 }],
    tile: 64,
    band: 40,
    gap: 8,
    columns: 1,
  } as never;
  assert.equal(cpuUnsupported(req), null);
  const s = cpuSheet(req, nat) as unknown as {
    values: {
      colour: string;
      top: number;
      lit: number;
      far: number;
      under: number;
    }[];
    probe: number[][];
  };
  assert.equal(s.values.length, 2);
  for (const r of s.values)
    assert.ok(r.top > r.under && r.lit > r.far, JSON.stringify(r));
  assert.equal(s.probe.length, 3);
  assert.ok(s.probe[0][0] > s.probe[2][0]);
});
