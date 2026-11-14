// A craft-like body of named boxes, symmetric about x = 0, for the camera and compare tests.
import type { FitMesh } from "../../../src/core3d/ref/camera.ts";

type V3 = [number, number, number];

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
