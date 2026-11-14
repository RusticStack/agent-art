// A craft-like body of named boxes, symmetric about x = 0, for the camera and compare tests; and a
// tiled floor under it, as picture lines through a camera.
import type { Basis } from "../../../src/core3d/ref/campairs.ts";
import type { FitMesh } from "../../../src/core3d/ref/camera.ts";
import type { SceneLine } from "../../../src/core3d/ref/scene.ts";
import { projectB, type Px } from "../../../src/core3d/ref/symmetry.ts";

type V3 = [number, number, number];

/** Deterministic noise in [-1, 1]. */
export function noise(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 2 ** 32) * 2 - 1;
  };
}

/**
 * The visible grid lines of a tiled floor at height `y` (tiles `tile` m, turned `yawDeg` about y
 * against the craft's axes), each as two picture points (its visible ends) with `px` of uniform
 * noise. `a` runs along the floor direction (cos yaw, 0, sin yaw), `b` at right angles to it.
 */
export function floorLines(
  B: Basis,
  W: number,
  H: number,
  o: {
    y: number;
    yawDeg: number;
    tile: number;
    half: number;
    px: number;
    seed: number;
  },
): { a: SceneLine[]; b: SceneLine[] } {
  const k = (o.yawDeg * Math.PI) / 180;
  const da: V3 = [Math.cos(k), 0, Math.sin(k)];
  const db: V3 = [-Math.sin(k), 0, Math.cos(k)];
  const rnd = noise(o.seed);
  const n = Math.round(o.half / o.tile);
  const make = (d: V3, e: V3, tag: string) => {
    const out: SceneLine[] = [];
    for (let i = -n; i <= n; i++) {
      const vis: Px[] = [];
      for (let s = 0; s <= 200; s++) {
        const t = -o.half + (2 * o.half * s) / 200;
        const X: V3 = [
          e[0] * i * o.tile + d[0] * t,
          o.y,
          e[2] * i * o.tile + d[2] * t,
        ];
        const p = projectB(B, X);
        if (p && p[0] >= 2 && p[1] >= 2 && p[0] <= W - 2 && p[1] <= H - 2)
          vis.push(p);
      }
      if (vis.length < 2) continue;
      const p = vis[0];
      const q = vis[vis.length - 1];
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 80) continue;
      const j = (v: Px): Px => [v[0] + o.px * rnd(), v[1] + o.px * rnd()];
      out.push({ name: `${tag}${i + n}`, p: j(p), q: j(q) });
    }
    return out;
  };
  return { a: make(da, db, "a"), b: make(db, da, "b") };
}

/** Named boxes as one triangle list with the part number per triangle; `move` shifts named parts (m). */
export function craft(move: Record<string, V3> = {}): {
  mesh: FitMesh;
  part: Int32Array;
  names: string[];
  nose: V3;
} {
  const parts: [string, V3, V3][] = [
    ["hull", [-0.6, -0.3, -3], [0.6, 0.25, 2]],
    ["nose", [-0.35, -0.25, 2], [0.35, 0.1, 3.4]],
    ["canopy", [-0.3, 0.25, 0.4], [0.3, 0.6, 1.6]],
    ["pod.left", [1.3, -0.35, -2.4], [1.9, 0.15, 0.6]],
    ["pod.right", [-1.9, -0.35, -2.4], [-1.3, 0.15, 0.6]],
    ["wing.left", [0.6, -0.12, -2], [1.3, 0.02, -0.4]],
    ["wing.right", [-1.3, -0.12, -2], [-0.6, 0.02, -0.4]],
    ["tail", [-0.45, 0.25, -3], [0.45, 0.75, -2]],
  ];
  const pos: number[] = [];
  const idx: number[] = [];
  const part: number[] = [];
  parts.forEach(([name, a0, b0], k) => {
    const d = move[name] ?? [0, 0, 0];
    const a = a0.map((v, i) => v + d[i]);
    const b = b0.map((v, i) => v + d[i]);
    const o = pos.length / 3;
    for (let i = 0; i < 8; i++)
      pos.push(i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]);
    const q = [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ];
    for (const [p, r, s, t] of q) {
      idx.push(o + p, o + r, o + s, o + p, o + s, o + t);
      part.push(k, k);
    }
  });
  return {
    mesh: { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) },
    part: Int32Array.from(part),
    names: parts.map((p) => p[0]),
    nose: [0, -0.075, 3.4],
  };
}
