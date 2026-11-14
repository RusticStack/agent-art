// A generated "look picture": a solid of several bodies rendered by rays through a perspective
// camera in the studio's light model (key with cast shadows, light from above, ambient, fill, rim,
// environment), each body in its true colour, on a striped mat in front of a coloured backdrop.
// The values tests read it as the look picture whose light and colours they must recover.
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { AssetDoc } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../src/core3d/place/geometry.ts";
import { Bvh } from "../../../src/core3d/surface/bvh.ts";
import type { Basis } from "../../../src/core3d/surface/guide.ts";
import { bodyOf, bodyOwners } from "../../../src/core3d/surface/select.ts";
import { studioShade } from "../../../src/core3d/surface/values.ts";
import type { LookStatement } from "../../../src/core3d/surface/values.ts";
import { hardDoc } from "./solids.ts";

type V3 = [number, number, number];
type Step = [string, string, string, unknown, string[]];

const box = (
  id: string,
  w: number,
  d: number,
  x: number,
  z: number,
  y0: number,
  h: number,
): Step => [
  id,
  "stack",
  "form",
  {
    blocks: [
      {
        name: "b",
        outline: { rect: [w, d], centre: [x, -z] },
        plane: "top",
        at: y0 + h / 2,
        depth: h,
      },
    ],
  },
  [],
];
const rod = (
  id: string,
  r: number,
  x: number,
  y: number,
  z0: number,
  z1: number,
): Step => [
  id,
  "body",
  "form",
  {
    along: "z",
    stations: [
      { at: z0, name: "a", section: { circle: { center: [x, y], radius: r } } },
      { at: z1, name: "b", section: { circle: { center: [x, y], radius: r } } },
    ],
  },
  [],
];

/** Five bodies on a deck: a tower, a crate, a rod, a fin. */
export const FIVE_STEPS: Step[] = [
  box("deck", 0.16, 0.09, 0, 0, 0, 0.01),
  box("tower", 0.03, 0.03, -0.045, -0.015, 0.01, 0.04),
  box("crate", 0.04, 0.03, 0.04, 0.02, 0.01, 0.02),
  rod("pipe", 0.007, 0.0, 0.018, -0.035, 0.035),
  box("fin", 0.006, 0.05, 0.068, -0.015, 0.01, 0.028),
];
export const FIVE_BODIES = ["deck", "tower", "crate", "pipe", "fin"];

const cache = new Map<string, Promise<{ mesh: RegionMesh; doc: AssetDoc }>>();
export function five() {
  if (!cache.has("five"))
    cache.set(
      "five",
      (async () => {
        const cad = await loadCad();
        const doc = hardDoc("five", FIVE_STEPS);
        const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
        const r = await rb.rebuild(doc);
        if (!r.ok) throw new Error(r.error?.message);
        const mesh = merge(
          FIVE_BODIES.map((id) =>
            partMesh(cad, r.results.get(id) as Part, 0.0002),
          ),
        );
        rb.dispose();
        return { mesh, doc };
      })(),
    );
  return cache.get("five")!;
}

export function merge(ms: RegionMesh[]): RegionMesh {
  const names: { name: string; op: string }[] = [];
  const idx = new Map<string, number>();
  let nv = 0;
  const P: number[] = [],
    T: number[] = [],
    R: number[] = [],
    E: number[] = [];
  for (const m of ms) {
    const map = m.regions.map((g) => {
      if (!idx.has(g.name)) {
        idx.set(g.name, names.length);
        names.push(g as { name: string; op: string });
      }
      return idx.get(g.name)!;
    });
    for (const v of m.positions) P.push(v);
    for (const v of m.triangles) T.push(v + nv);
    for (const g of m.region) R.push(map[g]);
    for (const v of m.hardEdges) E.push(v + nv);
    nv += m.positions.length / 3;
  }
  return {
    positions: Float64Array.from(P),
    triangles: Uint32Array.from(T),
    region: Uint32Array.from(R),
    regions: names as RegionMesh["regions"],
    hardEdges: Uint32Array.from(E),
  };
}

const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const srgb8 = (l: number) =>
  255 *
  (l <= 0.0031308
    ? Math.max(0, l) * 12.92
    : 1.055 * Math.min(1, l) ** (1 / 2.4) - 0.055);
const lin8 = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** A camera at `from` looking at `at` (picture up toward +y), focal length F px, centre of W x H. */
export function aim(from: V3, at: V3, F: number, W: number, H: number): Basis {
  const f = norm([at[0] - from[0], at[1] - from[1], at[2] - from[2]]);
  const r = norm([
    f[1] * 0 - f[2] * 1,
    f[2] * 0 - f[0] * 0,
    f[0] * 1 - f[1] * 0,
  ]);
  const u: V3 = [
    r[1] * f[2] - r[2] * f[1],
    r[2] * f[0] - r[0] * f[2],
    r[0] * f[1] - r[1] * f[0],
  ];
  return { P: from, r, u, f, F, cx: W / 2, cy: H / 2 };
}

export interface LookPictureSpec {
  /** sRGB colour per body. */
  colour: Record<string, V3>;
  look: Partial<LookStatement>;
  /** Backdrop colour and the mat's two stripe colours. */
  backdrop?: V3;
  mat?: [V3, V3];
  /** A colour painted at a surface point the model's maps do not know (a marking only in the picture). */
  paint?: (X: V3, region: string) => V3 | undefined;
}

/** The look picture, RGBA, and per pixel the triangle hit (-1 for mat or backdrop). */
export function lookPicture(
  mesh: RegionMesh,
  spec: LookPictureSpec,
  cam: Basis,
  W: number,
  H: number,
) {
  const owners = bodyOwners([]);
  const bvh = new Bvh(mesh.positions, mesh.triangles);
  const P = mesh.positions,
    tr = mesh.triangles;
  let minY = Infinity;
  for (let i = 1; i < P.length; i += 3) minY = Math.min(minY, P[i]);
  const dir = norm((spec.look.dir ?? [-0.45, 0.8, 0.45]) as V3);
  const back = spec.backdrop ?? [70, 40, 50];
  const [m1, m2] = spec.mat ?? [
    [120, 40, 48],
    [225, 220, 215],
  ];
  const data = new Uint8ClampedArray(W * H * 4);
  const hit = new Int32Array(W * H).fill(-1);
  const camera = { basis: cam };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const px = (x + 0.5 - cam.cx) / cam.F,
        py = -(y + 0.5 - cam.cy) / cam.F;
      const d = norm([
        cam.f[0] + cam.r[0] * px + cam.u[0] * py,
        cam.f[1] + cam.r[1] * px + cam.u[1] * py,
        cam.f[2] + cam.r[2] * px + cam.u[2] * py,
      ]);
      const o = (y * W + x) * 4;
      data[o + 3] = 255;
      const h = bvh.firstHit(
        cam.P[0],
        cam.P[1],
        cam.P[2],
        d[0],
        d[1],
        d[2],
        1e3,
      );
      if (h.tri < 0) {
        // the mat: a plane just under the model, stripes, darker in the model's shadow
        const s = d[1] < 0 ? (minY - 0.0005 - cam.P[1]) / d[1] : -1;
        let c: V3 = back;
        if (s > 0) {
          const X: V3 = [
            cam.P[0] + d[0] * s,
            cam.P[1] + d[1] * s,
            cam.P[2] + d[2] * s,
          ];
          const stripe = Math.floor((X[0] + X[2]) / 0.012) & 1;
          c = stripe ? m2 : m1;
          const shadow = bvh.anyHit(
            X[0],
            X[1] + 1e-5,
            X[2],
            dir[0],
            dir[1],
            dir[2],
            10,
          );
          if (shadow) c = c.map((v) => v * 0.6) as V3;
        }
        data[o] = c[0];
        data[o + 1] = c[1];
        data[o + 2] = c[2];
        continue;
      }
      hit[y * W + x] = h.tri;
      const t = h.tri;
      const a = tr[t * 3] * 3,
        b = tr[t * 3 + 1] * 3,
        cc = tr[t * 3 + 2] * 3;
      const e1: V3 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
      const e2: V3 = [P[cc] - P[a], P[cc + 1] - P[a + 1], P[cc + 2] - P[a + 2]];
      let n = norm([
        e1[1] * e2[2] - e1[2] * e2[1],
        e1[2] * e2[0] - e1[0] * e2[2],
        e1[0] * e2[1] - e1[1] * e2[0],
      ]);
      if (n[0] * d[0] + n[1] * d[1] + n[2] * d[2] > 0)
        n = [-n[0], -n[1], -n[2]];
      const X: V3 = [
        cam.P[0] + d[0] * h.s,
        cam.P[1] + d[1] * h.s,
        cam.P[2] + d[2] * h.s,
      ];
      const region = mesh.regions[mesh.region[t]].name;
      const col = spec.paint?.(X, region) ??
        spec.colour[bodyOf(region, owners)] ?? [128, 128, 128];
      const e = 2e-5;
      const lit = !bvh.anyHit(
        X[0] + n[0] * e,
        X[1] + n[1] * e,
        X[2] + n[2] * e,
        dir[0],
        dir[1],
        dir[2],
        10,
      );
      const v = studioShade(n, col, 0, spec.look, camera, lit ? 1 : 0, 1, 0);
      data[o] = srgb8(v[0]);
      data[o + 1] = srgb8(v[1]);
      data[o + 2] = srgb8(v[2]);
    }
  return { width: W, height: H, data, hit };
}

export { lin8 };
