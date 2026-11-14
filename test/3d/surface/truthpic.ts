// A "picture" of a generated solid's coloured truth: rays through a perspective camera, each body
// in its true colour, lit by one key light plus ambient, with a highlight on the bodies marked
// glossy or metal (a metal highlight keeps the body's tint, a gloss highlight is white). The
// colour and light tests and the generated proof read it as if it were a reference picture.
import { Bvh } from "../../../src/core3d/surface/bvh.ts";
import type { Basis } from "../../../src/core3d/surface/guide.ts";
import { bodyOf } from "../../../src/core3d/surface/select.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";

type V3 = [number, number, number];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lin8 = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const srgb8 = (l: number) =>
  255 *
  (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.min(1, l) ** (1 / 2.4) - 0.055);

/** A camera at `from` looking at `at`, picture up toward +y, focal length F px, centre of W x H. */
export function lookAt(
  from: V3,
  at: V3,
  F: number,
  W: number,
  H: number,
): Basis {
  const f = norm([at[0] - from[0], at[1] - from[1], at[2] - from[2]]);
  const r = norm(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  return { P: from, r, u, f, F, cx: W / 2, cy: H / 2 };
}

export interface Truth {
  /** sRGB 0..255 per body. */
  colour: Record<string, V3>;
  /** Bodies with a highlight: gloss (white) or metal (tinted). */
  finish?: Record<string, "gloss" | "metal">;
  /** Name used for a triangle's colour: its body (default) or a function of its region name. */
  key?: (region: string) => string;
  /** A colour painted at a surface point (a panel inside a face), else the body's. */
  paint?: (X: V3, region: string) => V3 | undefined;
}

/** A plain view: metres per pixel and the picture pixel of the world origin. */
export type PlainCamera = {
  view: "top";
  mpp: number;
  origin_px: [number, number];
};

export function truthPicture(
  mesh: RegionMesh,
  truth: Truth,
  cam: Basis | PlainCamera,
  W: number,
  H: number,
  light: V3,
  owners?: Map<string, string>,
) {
  const L = norm(light);
  const bvh = new Bvh(mesh.positions, mesh.triangles);
  const data = new Uint8ClampedArray(W * H * 4);
  const P = mesh.positions,
    tr = mesh.triangles;
  const key = truth.key ?? ((n: string) => bodyOf(n, owners));
  const names = mesh.regions.map((r) => key(r.name));
  const hit = new Int32Array(W * H).fill(-1);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let from: V3, d: V3;
      if ("view" in cam) {
        // straight down from above: picture x along +x, picture y along +z
        from = [
          (x + 0.5 - cam.origin_px[0]) * cam.mpp,
          10,
          (y + 0.5 - cam.origin_px[1]) * cam.mpp,
        ];
        d = [0, -1, 0];
      } else {
        const px = (x + 0.5 - cam.cx) / cam.F,
          py = -(y + 0.5 - cam.cy) / cam.F;
        from = cam.P;
        d = norm([
          cam.f[0] + cam.r[0] * px + cam.u[0] * py,
          cam.f[1] + cam.r[1] * px + cam.u[1] * py,
          cam.f[2] + cam.r[2] * px + cam.u[2] * py,
        ]);
      }
      const h = bvh.firstHit(from[0], from[1], from[2], d[0], d[1], d[2], 1e3);
      const o = (y * W + x) * 4;
      data[o + 3] = 255;
      if (h.tri < 0) {
        data[o] = data[o + 1] = data[o + 2] = 235;
        continue;
      }
      hit[y * W + x] = h.tri;
      const t = h.tri;
      const a = tr[t * 3] * 3,
        b = tr[t * 3 + 1] * 3,
        c = tr[t * 3 + 2] * 3;
      let n = norm(
        cross(
          [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]],
          [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]],
        ),
      );
      if (dot(n, d) > 0) n = [-n[0], -n[1], -n[2]];
      const name = names[mesh.region[t]];
      const X: V3 = [
        from[0] + d[0] * h.s,
        from[1] + d[1] * h.s,
        from[2] + d[2] * h.s,
      ];
      const col = truth.paint?.(X, mesh.regions[mesh.region[t]].name) ??
        truth.colour[name] ?? [128, 128, 128];
      const fin = truth.finish?.[name];
      // cast shadows: the key blocked by another part
      const e = 1e-5;
      const lit = !bvh.anyHit(
        X[0] + n[0] * e,
        X[1] + n[1] * e,
        X[2] + n[2] * e,
        L[0],
        L[1],
        L[2],
        10,
      );
      const diff = lit ? Math.max(0, dot(n, L)) : 0;
      // the key and ambient sum to 1 on a face turned to the light
      const shade = 0.4 + 0.6 * diff;
      const k = 2 * dot(n, L);
      const refl: V3 = [k * n[0] - L[0], k * n[1] - L[1], k * n[2] - L[2]];
      const spec = Math.pow(
        Math.max(0, -dot(refl, d)),
        fin === "metal" ? 12 : 40,
      );
      // shaded in linear light, written as sRGB
      for (let ch = 0; ch < 3; ch++) {
        const lin = lin8(col[ch]);
        let v = lin * (fin === "metal" ? 0.6 : 1) * shade;
        if (lit && fin === "gloss") v += spec * 0.9;
        if (lit && fin === "metal") v += lin * spec * 2 + 0.1 * spec;
        data[o + ch] = srgb8(v);
      }
    }
  return { width: W, height: H, data, hit };
}
