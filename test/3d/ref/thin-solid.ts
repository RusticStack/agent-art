// A thin generated solid of five boxes (lying on a mat, thin along y) and a picture of it through
// a camera onto a patterned backdrop (red with white stripes and blocks), for the look camera tests.
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import type { Basis } from "../../../src/core3d/ref/campairs.ts";
import { groupRenderBasis } from "../../../src/core3d/ref/campairs.ts";

type V3 = [number, number, number];

export const BODIES: { name: string; lo: V3; hi: V3; colour: V3 }[] = [
  {
    name: "deck",
    lo: [-0.16, 0, -0.05],
    hi: [0.16, 0.014, 0.05],
    colour: [92, 98, 104],
  },
  {
    name: "tower",
    lo: [-0.12, 0.014, -0.03],
    hi: [-0.04, 0.034, 0.03],
    colour: [176, 64, 48],
  },
  {
    name: "crate",
    lo: [0.02, 0.014, -0.045],
    hi: [0.09, 0.026, 0],
    colour: [52, 110, 70],
  },
  {
    name: "pipe",
    lo: [-0.02, 0.014, 0.02],
    hi: [0.15, 0.022, 0.035],
    colour: [180, 182, 186],
  },
  {
    name: "fin",
    lo: [0.11, 0.014, -0.05],
    hi: [0.16, 0.03, -0.044],
    colour: [40, 41, 45],
  },
];

/** Boxes as a region mesh, one region per box side (`body:side`). `grow` widens one body (metres per side, x and z). */
export function thinSolid(grow: Record<string, number> = {}): RegionMesh {
  const positions: number[] = [];
  const triangles: number[] = [];
  const region: number[] = [];
  const regions: { name: string }[] = [];
  for (const b of BODIES) {
    const g = grow[b.name] ?? 0;
    const lo: V3 = [b.lo[0] - g, b.lo[1], b.lo[2] - g];
    const hi: V3 = [b.hi[0] + g, b.hi[1], b.hi[2] + g];
    const sides: [string, number, number][] = [
      ["right", 0, -1],
      ["left", 0, 1],
      ["bottom", 1, -1],
      ["top", 1, 1],
      ["back", 2, -1],
      ["front", 2, 1],
    ];
    for (const [side, ax, sg] of sides) {
      const r = regions.length;
      regions.push({ name: `${b.name}:${side}` });
      const a1 = (ax + 1) % 3;
      const a2 = (ax + 2) % 3;
      const corner = (s: number, t: number): V3 => {
        const p: V3 = [0, 0, 0];
        p[ax] = sg > 0 ? hi[ax] : lo[ax];
        p[a1] = s ? hi[a1] : lo[a1];
        p[a2] = t ? hi[a2] : lo[a2];
        return p;
      };
      const base = positions.length / 3;
      for (const [s, t] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ])
        positions.push(...corner(s, t));
      // outward: (a1 x a2) is +ax
      if (sg > 0)
        triangles.push(base, base + 1, base + 2, base, base + 2, base + 3);
      else triangles.push(base, base + 2, base + 1, base, base + 3, base + 2);
      region.push(r, r);
    }
  }
  return {
    positions: Float64Array.from(positions),
    triangles: Uint32Array.from(triangles),
    region: Uint32Array.from(region),
    regions,
  } as unknown as RegionMesh;
}

/** The backdrop pattern at a picture pixel: red with white diagonal stripes and blocks. */
function backdrop(x: number, y: number): V3 {
  const red: V3 = [138, 42, 53];
  const white: V3 = [226, 220, 214];
  const s = (x + 0.6 * y) % 90;
  if (s < 14) return white;
  if (x % 260 < 70 && y % 200 < 50) return white;
  return red;
}

/** RGBA picture of the mesh through B onto the backdrop, Lambert shading, 2 x 2 samples per pixel. */
export function renderPicture(
  mesh: RegionMesh,
  B: Basis,
  W: number,
  H: number,
  light: V3 = [0.4, 0.8, 0.45],
  plain?: V3,
): { width: number; height: number; data: Uint8ClampedArray } {
  const k = 2;
  const nt = mesh.triangles.length / 3;
  const group = new Int32Array(nt);
  for (let t = 0; t < nt; t++) group[t] = t;
  const R = groupRenderBasis(
    { positions: mesh.positions, indices: mesh.triangles },
    group,
    { ...B, F: B.F * k, cx: B.cx * k, cy: B.cy * k },
    W * k,
    H * k,
  );
  const L = (() => {
    const l = Math.hypot(...light);
    return light.map((v) => v / l);
  })();
  const colourOf = (t: number): V3 => {
    const T = mesh.triangles;
    const P = mesh.positions;
    const a = 3 * T[3 * t];
    const b = 3 * T[3 * t + 1];
    const c = 3 * T[3 * t + 2];
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const nl = Math.hypot(n[0], n[1], n[2]) || 1;
    const d = Math.max(0, (n[0] * L[0] + n[1] * L[1] + n[2] * L[2]) / nl);
    const name = mesh.regions[mesh.region[t]].name.split(":")[0];
    const col = BODIES.find((x) => x.name === name)?.colour ?? [128, 128, 128];
    return col.map((x) => Math.min(255, x * (0.35 + 0.8 * d))) as V3;
  };
  const cache = new Map<number, V3>();
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const acc = [0, 0, 0];
      for (let j = 0; j < k; j++)
        for (let i = 0; i < k; i++) {
          const id = R.ids[(y * k + j) * W * k + x * k + i];
          let c: V3;
          if (id >= 0) {
            c = cache.get(id) ?? colourOf(id);
            cache.set(id, c);
          } else c = plain ?? backdrop(x + i / k, y + j / k);
          acc[0] += c[0];
          acc[1] += c[1];
          acc[2] += c[2];
        }
      const o = 4 * (y * W + x);
      data[o] = acc[0] / (k * k);
      data[o + 1] = acc[1] / (k * k);
      data[o + 2] = acc[2] / (k * k);
      data[o + 3] = 255;
    }
  return { width: W, height: H, data };
}

/** A seeded random number in [0, 1). */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}
