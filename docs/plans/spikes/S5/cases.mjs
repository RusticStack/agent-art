// S5 test cases. Each: {A, B} (two closed solids, px units) or {soup} (a multi-shell mesh for unionAll).
import { FX, Mesh, part, cylinderMesh, hullMesh, centerAt, translate, bounds, dropFaces, hash01 } from './lib.mjs';

const box = (min, max, n = 1) => FX.boxMesh(min, max, { n, color: '#8a8a94' });
const boxB = (min, max, n = 1) => FX.boxMesh(min, max, { n, color: '#c9a14a' });
const sph = (c, r, seg, rings, color = '#a0a8b0') => FX.sphereMesh(c, r, { seg, rings, color });

/** sphere of ~tris triangles (rings = seg/2 => tris = seg * (2*rings - 2)) */
const sphereTris = (tris) => { const seg = Math.max(8, Math.round(Math.sqrt(tris) * 1.0)); return { seg, rings: Math.max(4, Math.round(seg / 2)) }; };
const boxN = (tris) => Math.max(1, Math.round(Math.sqrt(tris / 12)));

export const CASES = {
  // ---- small, hand-checkable
  'boxes-offset': () => ({ A: box([0, 0, 0], [100, 100, 100]), B: boxB([50, 30, 20], [150, 130, 120]) }),
  'cyl-box': () => ({ A: box([-50, -50, -50], [50, 50, 50], 2), B: centerAt(cylinderMesh(20, 200, 32), [0, 0, 0]) }),
  'sphere-box': () => ({ A: box([-40, -40, -40], [40, 40, 40], 4), B: sph([30, 0, 0], 60, 32, 16) }),
  'hull-box': () => {
    const A = hullMesh({ rings: 24, segments: 24 });
    const b = bounds(A), c = [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2), s = [0, 1, 2].map((k) => b.max[k] - b.min[k]);
    return { A, B: boxB([c[0], c[1] - 0.1 * s[1], c[2] - 0.2 * s[2]], [c[0] + s[0], c[1] + 0.2 * s[1], c[2] + 0.2 * s[2]], 2) };
  },
  'cutters-50': () => {
    const A = box([0, 0, 0], [400, 24, 400], 10);
    let B = new Mesh();
    for (let i = 0; i < 10; i++) for (let j = 0; j < 5; j++) B = B.add(translate(cylinderMesh(8, 60, 24), [20 + 36 * i, 12, 40 + 70 * j]));
    return { A, B };
  },
  // ---- degenerate contacts
  'touch-face': () => ({ A: box([0, 0, 0], [10, 10, 10]), B: boxB([10, 0, 0], [20, 10, 10]) }),
  'flush-faces': () => ({ A: box([0, 0, 0], [10, 10, 10]), B: boxB([0, 0, 5], [10, 10, 15]) }),
  'share-edge': () => ({ A: box([0, 0, 0], [10, 10, 10]), B: boxB([10, 10, 0], [20, 20, 10]) }),
  'sliver-1e-3': () => ({ A: box([0, 0, 0], [100, 100, 100]), B: boxB([99.999, 20, 20], [200, 80, 80]) }),
  'sliver-1e-5': () => ({ A: box([0, 0, 0], [100, 100, 100]), B: boxB([99.99999, 20, 20], [200, 80, 80]) }),
  'rod-0.01': () => ({ A: box([0, 0, 0], [100, 100, 100]), B: boxB([49.995, -10, 49.995], [50.005, 110, 50.005]) }),
  // ---- not closed: A has no top face
  'open-shell': () => ({ A: dropFaces(box([0, 0, 0], [100, 100, 100], 2), (f) => f.n[1] > 0.9), B: boxB([40, 40, 40], [140, 140, 140], 1) }),
  // ---- scaled (input triangles ~ N: sphere N/2 + box N/2)
  ...Object.fromEntries([['10k', 10000], ['100k', 100000], ['1M', 1000000]].map(([l, N]) => [`sphere-box-${l}`, () => {
    const { seg, rings } = sphereTris(N / 2);
    return { A: box([-60, -60, -60], [60, 60, 60], boxN(N / 2)), B: sph([40, 10, 0], 80, seg, rings) };
  }])),
  ...Object.fromEntries([['10k', 10000], ['100k', 100000], ['1M', 1000000]].map(([l, N]) => [`sphere-sphere-${l}`, () => {
    const { seg, rings } = sphereTris(N / 2);
    return { A: sph([0, 0, 0], 100, seg, rings), B: sph([70, 20, 10], 80, seg, rings, '#c9a14a') };
  }])),
  // many cutters at scale: slab with fine cutters, ~100k input triangles
  'cutters-50-100k': () => {
    const A = box([0, 0, 0], [400, 24, 400], 70); // 58.8k
    let B = new Mesh();
    for (let i = 0; i < 10; i++) for (let j = 0; j < 5; j++) B = B.add(translate(cylinderMesh(8, 60, 400), [20 + 36 * i, 12, 40 + 70 * j]));
    return { A, B };
  },
  // ---- unionAll
  'unionall-200': () => {
    const m = new Mesh();
    for (let i = 0; i < 200; i++) {
      const c = [hash01(i, 1) * 200, hash01(i, 2) * 200, hash01(i, 3) * 200], s = 20 + hash01(i, 4) * 40;
      FX.boxMesh([c[0], c[1], c[2]], [c[0] + s, c[1] + s * (0.5 + hash01(i, 5)), c[2] + s], { m, pid: i, color: i % 2 ? '#8a8a94' : '#c9a14a' });
    }
    return { soup: m };
  },
  'unionall-kitbash-138k': () => ({ soup: FX.kitbashHull({ detail: 5, greebles: 400 }) }),
  'unionall-kitbash-348k': () => ({ soup: FX.kitbashHull({ detail: 8, greebles: 400 }) }),
};

export const BOOL_OPS = ['union', 'subtract', 'intersect'];
