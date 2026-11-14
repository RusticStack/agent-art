// A colour mask drawn by picture points on a perspective picture: the outline stays in the
// picture's pixels, and each texel is carried to the picture through the picture's fitted camera
// (the texel's place projected, as decals take a perspective guide). A texel is inside when its
// pixel lies inside the outline, it faces the camera, and nothing of the model stands between it
// and the camera (a ray to the camera). Plain views keep the plane route in `layers.ts`.

import { referencesOf } from "../ref/placed.ts";
import type { RefSource } from "../ref/placed.ts";
import type { Bake } from "./bake.ts";
import type { Bvh } from "./bvh.ts";
import type { Basis, PictureCamera } from "./guide.ts";

type V2 = [number, number];

/** The fitted camera of a perspective picture: a reference picture's, or a guide's. */
export function perspectiveOf(
  refs: RefSource | undefined,
  cameras: Record<string, PictureCamera> | undefined,
  picture: string | undefined,
): Basis | null {
  if (!picture) return null;
  const cam = cameras?.[picture];
  if (cam && "basis" in cam) return cam.basis;
  if (!refs) return null;
  const pic = referencesOf(refs).pictures.find((p) => p.name === picture);
  const rec = pic?.perspective as { basis?: Basis } | undefined;
  return pic?.view === "perspective" && rec?.basis ? rec.basis : null;
}

/** Signed distance to a polygon (negative inside), 2D. */
function polyDistance(poly: V2[], x: number, y: number): number {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j]!;
    const [bx, by] = poly[i]!;
    if (by > y !== ay > y && x < ((ax - bx) * (y - by)) / (ay - by) + bx)
      inside = !inside;
    const ex = bx - ax;
    const ey = by - ay;
    const L2 = ex * ex + ey * ey;
    let f = L2 > 0 ? ((x - ax) * ex + (y - ay) * ey) / L2 : 0;
    f = f < 0 ? 0 : f > 1 ? 1 : f;
    best = Math.min(best, Math.hypot(x - ax - ex * f, y - ay - ey * f));
  }
  return inside ? -best : best;
}

/**
 * Multiplies `m` by the outline's coverage seen through camera `B`: `poly` in picture pixels,
 * `soft` the edge's soft width in metres (turned into pixels at each texel's depth), `side`
 * "both" also keeps faces turned away, `through` keeps hidden texels. Returns the texels inside
 * the outline left out because the model hides them from the camera.
 */
export function outlineThroughCamera(
  m: Float32Array,
  b: Bake,
  B: Basis,
  poly: V2[],
  soft: number,
  side: "near" | "both",
  through: boolean,
  bvh: () => Bvh,
  texel: number,
): number {
  const N = m.length;
  let hidden = 0;
  for (let i = 0; i < N; i++) {
    if (!m[i] || b.face[i]! < 0) {
      m[i] = 0;
      continue;
    }
    const x = b.position[i * 3]!;
    const y = b.position[i * 3 + 1]!;
    const z = b.position[i * 3 + 2]!;
    const vx = x - B.P[0];
    const vy = y - B.P[1];
    const vz = z - B.P[2];
    const depth = vx * B.f[0] + vy * B.f[1] + vz * B.f[2];
    if (depth <= 1e-9) {
      m[i] = 0;
      continue;
    }
    const px = B.cx + (B.F * (vx * B.r[0] + vy * B.r[1] + vz * B.r[2])) / depth;
    const py = B.cy - (B.F * (vx * B.u[0] + vy * B.u[1] + vz * B.u[2])) / depth;
    // faces the camera (the way to the camera against the texel's normal)
    const L = Math.hypot(vx, vy, vz) || 1;
    const facing =
      -(
        b.normal[i * 3]! * vx +
        b.normal[i * 3 + 1]! * vy +
        b.normal[i * 3 + 2]! * vz
      ) / L;
    if (!(facing > 0.05 || (side === "both" && facing < -0.05))) {
      m[i] = 0;
      continue;
    }
    // the soft edge in pixels at this depth
    const s = (soft * B.F) / depth;
    const d = polyDistance(poly, px, py);
    let w = s > 0 ? Math.min(1, Math.max(0, (-d + s) / s)) : d <= 0 ? 1 : 0;
    if (w > 0 && !through && facing > 0) {
      // a ray to the camera, from just off the surface
      const dx = -vx / L;
      const dy = -vy / L;
      const dz = -vz / L;
      const e = texel * 0.5;
      if (bvh().anyHit(x + dx * e, y + dy * e, z + dz * e, dx, dy, dz, L - e)) {
        w = 0;
        hidden++;
      }
    }
    m[i] *= w;
  }
  return hidden;
}
