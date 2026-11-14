// A generated look picture lit in a way the studio cannot reproduce: one spot light low over the
// mat (falling off across its cone, casting long shadows), glossy white highlights, little
// ambient, and a red mat that bounces red light onto every face turned toward it. The picture is
// exposed like our studio: the light on white is scaled so that, over the direction groups, its
// median matches the studio's.
import { Bvh } from "../../../src/core3d/surface/bvh.ts";
import type { Basis } from "../../../src/core3d/surface/guide.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { bodyOf, bodyOwners } from "../../../src/core3d/surface/select.ts";
import { dirGroup, studioShade } from "../../../src/core3d/surface/values.ts";

type V3 = [number, number, number];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const srgb8 = (l: number) =>
  255 *
  (l <= 0.0031308
    ? Math.max(0, l) * 12.92
    : 1.055 * Math.min(1, l) ** (1 / 2.4) - 0.055);
const lin8 = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const lum = (c: V3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const med = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 1;

export interface SpotSpec {
  colour: Record<string, V3>;
  /** The spot's place (model axes, metres) and where it points. */
  spot: V3;
  at: V3;
  /** Half angle of the cone, degrees. */
  cone?: number;
  /** Red light the mat bounces onto faces turned toward it (linear, at full turn). */
  bounce?: V3;
  /** Highlight strength (white, Blinn-Phong) and sharpness. */
  gloss?: number;
  shininess?: number;
  ambient?: number;
}

/** The picture (RGBA), the subject mask and the exposure factor used. */
export function spotPicture(
  mesh: RegionMesh,
  spec: SpotSpec,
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
  const axis = norm([
    spec.at[0] - spec.spot[0],
    spec.at[1] - spec.spot[1],
    spec.at[2] - spec.spot[2],
  ]);
  const cosCone = Math.cos(((spec.cone ?? 30) * Math.PI) / 180);
  const bounce = spec.bounce ?? [0.45, 0.04, 0.05];
  const gloss = spec.gloss ?? 0.6;
  const shin = spec.shininess ?? 80;
  const amb = spec.ambient ?? 0.06;
  const up: V3 = [0, 1, 0];
  const camera = { basis: cam };
  // first pass: per pixel the hit, normal, the light on white (spot + ambient, no bounce) and the studio's
  const pix: {
    o: number;
    n: V3;
    X: V3;
    col: V3;
    spot: number;
    spec: number;
    studio: number;
  }[] = [];
  const data = new Uint8ClampedArray(W * H * 4);
  const mask = new Uint8Array(W * H);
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
        // the red mat (darker away from the spot), a dark backdrop past it
        const s = d[1] < 0 ? (minY - 0.0005 - cam.P[1]) / d[1] : -1;
        let c: V3 = [40, 30, 34];
        if (s > 0) {
          const X: V3 = [
            cam.P[0] + d[0] * s,
            cam.P[1] + d[1] * s,
            cam.P[2] + d[2] * s,
          ];
          const L = norm([
            spec.spot[0] - X[0],
            spec.spot[1] - X[1],
            spec.spot[2] - X[2],
          ]);
          const lit = bvh.anyHit(X[0], X[1] + 1e-5, X[2], L[0], L[1], L[2], 10)
            ? 0.25
            : 1;
          c = [150 * lit + 30, 30 * lit + 10, 38 * lit + 12];
        }
        data[o] = c[0];
        data[o + 1] = c[1];
        data[o + 2] = c[2];
        continue;
      }
      mask[y * W + x] = 255;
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
      if (dot(n, d) > 0) n = [-n[0], -n[1], -n[2]];
      const X: V3 = [
        cam.P[0] + d[0] * h.s,
        cam.P[1] + d[1] * h.s,
        cam.P[2] + d[2] * h.s,
      ];
      const region = mesh.regions[mesh.region[t]].name;
      const col = spec.colour[bodyOf(region, owners)] ?? [128, 128, 128];
      const toS: V3 = [
        spec.spot[0] - X[0],
        spec.spot[1] - X[1],
        spec.spot[2] - X[2],
      ];
      const dist = Math.hypot(...toS);
      const L = norm(toS);
      const cosA = -dot(L, axis);
      const fall = Math.max(
        0,
        Math.min(1, ((cosA - cosCone) / (1 - cosCone)) * 3),
      );
      const e = 2e-5;
      const lit =
        dot(n, L) > 0 &&
        !bvh.anyHit(
          X[0] + n[0] * e,
          X[1] + n[1] * e,
          X[2] + n[2] * e,
          L[0],
          L[1],
          L[2],
          dist,
        )
          ? 1
          : 0;
      const spot = (lit * fall * Math.max(0, dot(n, L)) * 0.09) / (dist * dist);
      const hv = norm([L[0] - d[0], L[1] - d[1], L[2] - d[2]]);
      const sp = lit * fall * gloss * Math.max(0, dot(n, hv)) ** shin;
      const studio = lum(
        studioShade(n, [255, 255, 255], 0, {}, camera, 1, 1, 0),
      );
      pix.push({ o, n, X, col, spot: spot + amb, spec: sp, studio });
    }
  // exposure: per direction group the median of studio / spot on white; their median sets the scale
  const toSpot = norm([
    spec.spot[0] - spec.at[0],
    spec.spot[1] - spec.at[1],
    spec.spot[2] - spec.at[2],
  ]);
  const byG = new Map<string, number[]>();
  for (const p of pix) {
    if (p.spot <= amb * 1.01) continue;
    const g = dirGroup(p.n, up, toSpot);
    if (!byG.has(g)) byG.set(g, []);
    byG.get(g)!.push(p.studio / p.spot);
  }
  const k = med([...byG.values()].map((v) => med(v)));
  for (const p of pix) {
    const turn = Math.max(0, (1 - dot(p.n, up)) / 2); // 0 facing up, 1 facing down
    const out = [0, 1, 2].map((c) => {
      const a = lin8(p.col[c]);
      return a * (p.spot * k + bounce[c] * turn * k) + p.spec;
    });
    data[p.o] = srgb8(out[0]);
    data[p.o + 1] = srgb8(out[1]);
    data[p.o + 2] = srgb8(out[2]);
  }
  return { width: W, height: H, data, mask, exposure: k };
}
