// A generated faceted scene for facet graph tests: the faceted hull on the centre and a tapered
// eight-sided pod on each side, rendered flat (one grey per facet) through a known camera, marked
// with mirrored pairs and solved for its camera from them.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  meshCentre,
  type CamParams,
  type FitMesh,
} from "../../../src/core3d/ref/camera.ts";
import { camBasis } from "../../../src/core3d/ref/campairs.ts";
import { projectB, type Px } from "../../../src/core3d/ref/symmetry.ts";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import { hullMesh, renderFlat } from "./hull.ts";
import { pod, type Poly } from "../soft/polyhedra.ts";

type V3 = [number, number, number];
export const W = 1200;
export const H = 800;
export const TRUTH: CamParams = {
  az: 40,
  el: 28,
  roll: 2,
  distance: 13,
  fov: 38,
  sx: 0,
  sy: 0,
};

/** The near pod (x > 0) as built; the far pod is its mirror. */
export const POD: Poly = pod({
  n: 8,
  c: [2.2, -0.2],
  z0: -2.2,
  z1: 1.2,
  r0: 0.5,
  r1: 0.5,
});

export function polyMesh(P: Poly, mirror = false): FitMesh {
  const names = Object.keys(P.corners);
  const pos: number[] = [];
  for (const n of names) {
    const p = P.corners[n];
    pos.push(mirror ? -p[0] : p[0], p[1], p[2]);
  }
  const idx: number[] = [];
  for (const f of P.faces) {
    const v = f.map((k) => names.indexOf(k));
    for (let i = 1; i + 1 < v.length; i++)
      if (mirror) idx.push(v[0], v[i + 1], v[i]);
      else idx.push(v[0], v[i], v[i + 1]);
  }
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) };
}

export function joinMeshes(ms: FitMesh[]): FitMesh {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const m of ms) {
    const o = pos.length / 3;
    pos.push(...Array.from(m.positions));
    for (const i of Array.from(m.indices)) idx.push(i + o);
  }
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) };
}

export const SCENE = joinMeshes([
  hullMesh(),
  polyMesh(POD),
  polyMesh(POD, true),
]);
export const B = camBasis(TRUTH, meshCentre(SCENE).centre, W, H);

/** The scene rendered, opened in a trace state and its camera solved from mirrored pairs. */
export async function podScene(
  dir: string,
  o: { contrast?: number; grain?: number } = {},
): Promise<string> {
  const data = renderFlat(SCENE, B, W, H, {
    contrast: o.contrast ?? 1,
    grain: o.grain ?? 0,
  });
  const pic = path.join(dir, "pods.png");
  fs.writeFileSync(
    pic,
    await encodePng({ width: W, height: H, channels: 3, data }),
  );
  const state = path.join(dir, "s.json");
  await run(state, { op: "open", picture: pic, view: "perspective" });
  const pairs: [string, V3][] = [
    ["h_top_rear", [0.35, 0.45, -3]],
    ["h_up_rear", [0.6, 0.3, -3]],
    ["h_low_rear", [0.75, -0.05, -3]],
    ["h_up_front", [0.27, 0.135, 3]],
    ["h_low_front", [0.3375, -0.0225, 3]],
    ["p_f0", POD.corners.f0],
    ["p_f3", POD.corners.f3],
    ["p_r2", POD.corners.r2],
    ["p_r3", POD.corners.r3],
    ["p_f7", POD.corners.f7],
  ];
  const pts: Record<string, Px> = {};
  for (const [n, X] of pairs) {
    pts[`${n}_l`] = projectB(B, X)!;
    pts[`${n}_r`] = projectB(B, [-X[0], X[1], X[2]])!;
  }
  pts.c_rear = projectB(B, [0, 0.5, -3])!;
  pts.c_front = projectB(B, [0, 0.225, 3])!;
  const r = await run(state, { op: "points", points: pts });
  assert.equal(r.ok, true, JSON.stringify(r));
  const c = await run(state, {
    op: "camera",
    mirror: pairs.map(([n]) => ({ name: n, left: `${n}_l`, right: `${n}_r` })),
    centre: ["c_rear", "c_front"],
    along: [
      { from: "p_r3", to: "p_f3", axis: "z" },
      { from: "p_f7", to: "p_f0", axis: "y" },
    ],
    length: { from: "c_rear", to: "c_front", m: Math.hypot(6, 0.275) },
    origin: "c_rear",
    shift: false,
  });
  assert.equal(c.ok, true, JSON.stringify(c));
  return state;
}
