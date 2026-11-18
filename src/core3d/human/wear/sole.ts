// A sole that is part of its boot: the boot's own outline near the ground (its footprint, read
// from the shell itself), grown by a lip, carried down to a flat tread with a heel block, a raised
// arch and toe spring. It is laid as construction detail of the boot piece (each point follows the
// nearest shell point), so it moves, fits and paints with the boot and never floats under it.
import type { V3 } from "../../rig/math.ts";
import type { WearBody, WearPoint } from "./body.ts";
import {
  add3,
  cross3,
  dot3,
  len3,
  pointOf,
  scale3,
  sub3,
  unit3,
} from "./body.ts";
import { corner } from "./anchor.ts";
import type { Added } from "./detail.ts";

export interface SoleSpec {
  /** The back of the foot and the toe tip (the sole's length and direction). */
  heel: WearPoint;
  toe: WearPoint;
  /** How far up the shell the sole's top edge (the welt) runs, metres (default 0.022). */
  height?: number;
  /** How far the sole's edge stands out past the shell, metres (default 0.005). */
  lip?: number;
  /** Tread below the lowest point of the shell, metres (default 0.012). */
  thickness?: number;
  /** The heel block's share of the length from the back (default 0.28). */
  heelShare?: number;
  /** The tread under the arch rises this far behind the heel block's front face (default 0.01). */
  arch?: number;
  /** Rise of the toe tip off the ground, metres (default 0.008). */
  spring?: number;
  /** Points round the outline (default 40). */
  around?: number;
}

/**
 * Lays the sole on a shell (`P` the outer surface, `nv` its points): returns a line for the reply.
 * The footprint is the largest reach of the shell's low points from the foot's midline at each
 * angle, smoothed; the welt sits at `height` above the shell's lowest point.
 */
export function soleFor(
  body: WearBody,
  P: ArrayLike<number>,
  nv: number,
  s: SoleSpec,
  out: Added,
): string {
  const H = pointOf(body, s.heel),
    T = pointOf(body, s.toe);
  const upV: V3 = [0, 1, 0];
  let f = sub3(T, H);
  f = unit3(sub3(f, scale3(upV, dot3(f, upV))));
  const side = unit3(cross3(upV, f));
  const height = s.height ?? 0.022;
  const lip = s.lip ?? 0.005;
  const thick = s.thickness ?? 0.012;
  const K = s.around ?? 40;
  // the shell's points over the footprint (between the heel and the toe, low on the foot)
  const L0 = dot3(sub3(T, H), f);
  let ground = Infinity;
  const low: number[] = [];
  for (let v = 0; v < nv; v++) {
    const q = corner(P, v);
    const a = dot3(sub3(q, H), f);
    if (a < -0.06 || a > L0 + 0.06) continue;
    if (Math.abs(dot3(sub3(q, H), side)) > 0.12) continue;
    if (q[1] > H[1] + 0.08) continue;
    low.push(v);
    ground = Math.min(ground, q[1]);
  }
  if (!low.length)
    return "sole: NO SHELL FOUND between the heel and the toe; check heel and toe points";
  const welt = ground + height;
  // the centre of the footprint and the reach at each angle round it
  let cA = 0,
    cS = 0,
    n = 0;
  for (const v of low) {
    const q = corner(P, v);
    if (q[1] > welt + 0.005) continue;
    cA += dot3(sub3(q, H), f);
    cS += dot3(sub3(q, H), side);
    n++;
  }
  cA /= n || 1;
  cS /= n || 1;
  const reach = new Float64Array(K);
  for (const v of low) {
    const q = corner(P, v);
    if (q[1] > welt + 0.01) continue;
    const a = dot3(sub3(q, H), f) - cA,
      b = dot3(sub3(q, H), side) - cS;
    // a point's reach is spread over the angles it spans (an ellipse-like footprint is calm)
    const ang = Math.atan2(b, a);
    const r = Math.hypot(a, b);
    for (let d = -1; d <= 1; d++) {
      const k = (Math.round(((ang / (2 * Math.PI)) * K + K) % K) + d + K) % K;
      reach[k] = Math.max(reach[k], r * (d ? Math.cos((2 * Math.PI) / K) : 1));
    }
  }
  // a calm outline: each angle at least the mean of its neighbours (no notches), smoothed twice
  for (let pass = 0; pass < 3; pass++) {
    const r0 = Float64Array.from(reach);
    for (let k = 0; k < K; k++) {
      const m = (r0[(k + K - 1) % K] + r0[(k + 1) % K]) / 2;
      reach[k] = Math.max(r0[k], 0.5 * r0[k] + 0.5 * m);
    }
  }
  const ringAt = (k: number, grow: number, y: number): V3 => {
    const ang = (2 * Math.PI * k) / K;
    const r = reach[k] + grow;
    const a = cA + Math.cos(ang) * r,
      b = cS + Math.sin(ang) * r;
    const p = add3(add3(H, scale3(f, a)), scale3(side, b));
    return [p[0], y, p[2]];
  };
  // the tread's height along the foot: heel block at the ground, arch raised, ball down, toe spring
  const share = s.heelShare ?? 0.28;
  const arch = s.arch ?? 0.01;
  const spring = s.spring ?? 0.008;
  const bottom = ground - thick;
  const along = (p: V3) => dot3(sub3(p, H), f) / (L0 || 1);
  const tread = (p: V3): number => {
    const u = along(p);
    if (u < share) return bottom;
    if (u < share + 0.04) return bottom + arch; // the heel's front face: a step
    if (u < 0.62)
      return bottom + arch * (1 - (u - share - 0.04) / (0.62 - share - 0.04));
    if (u > 0.85) return bottom + spring * ((u - 0.85) / 0.15) ** 2;
    return bottom;
  };
  // nearest shell point of each sole point (it follows that point)
  const hostOf = (p: V3) => {
    let best = low[0],
      bd = Infinity;
    for (const v of low) {
      const d = len3(sub3(corner(P, v), p));
      if (d < bd) ((bd = d), (best = v));
    }
    return best;
  };
  const base = out.P.length / 3;
  const push = (p: V3) => {
    out.P.push(p[0], p[1], p[2]);
    out.host.push(hostOf(p));
    return out.P.length / 3 - 1;
  };
  // rings: welt (on the shell, tucked 2 mm in), lip top, lip bottom (a bevel), tread edge;
  // then two inner rings across the tread and its centre
  const rings: number[][] = [];
  const tuck = -0.004;
  rings.push(
    Array.from({ length: K }, (_, k) => push(ringAt(k, tuck, welt + 0.002))),
  );
  rings.push(Array.from({ length: K }, (_, k) => push(ringAt(k, lip, welt))));
  rings.push(
    Array.from({ length: K }, (_, k) => {
      const p = ringAt(k, lip, 0);
      return push([p[0], welt - 0.006, p[2]]);
    }),
  );
  rings.push(
    Array.from({ length: K }, (_, k) => {
      const p = ringAt(k, lip - 0.002, 0);
      return push([p[0], tread(p), p[2]]);
    }),
  );
  for (const g of [0.62, 0.3]) {
    rings.push(
      Array.from({ length: K }, (_, k) => {
        const ang = (2 * Math.PI * k) / K;
        const r = (reach[k] + lip - 0.002) * g;
        const p = add3(
          add3(H, scale3(f, cA + Math.cos(ang) * r)),
          scale3(side, cS + Math.sin(ang) * r),
        );
        const q: V3 = [p[0], 0, p[2]];
        return push([q[0], tread(q), q[2]]);
      }),
    );
  }
  const c0 = add3(add3(H, scale3(f, cA)), scale3(side, cS));
  const centre = push([c0[0], tread([c0[0], 0, c0[2]]), c0[2]]);
  // faces: outward walls between rings 0..3, then the tread inward; the welt ring side faces out
  // and down (counter-clockwise seen from outside)
  const wall = (A: number[], B: number[]) => {
    for (let k = 0; k < K; k++) {
      const k1 = (k + 1) % K;
      out.T.push(A[k], A[k1], B[k1], A[k], B[k1], B[k]);
    }
  };
  // the ring order runs counter-clockwise seen from above when side = up x f; walls from a higher
  // ring to a lower one then face outward
  for (let i = 0; i < 5; i++) wall(rings[i], rings[i + 1]);
  for (let k = 0; k < K; k++) {
    const k1 = (k + 1) % K;
    out.T.push(rings[5][k], rings[5][k1], centre);
  }
  // orientation check: the first wall face must face away from the centre
  const fa = out.T.length;
  const first = (base: number) => {
    const a = corner(out.P, out.T[base]),
      b = corner(out.P, out.T[base + 1]),
      c = corner(out.P, out.T[base + 2]);
    const nrm = cross3(sub3(b, a), sub3(c, a));
    const mid = scale3(add3(add3(a, b), c), 1 / 3);
    return dot3(nrm, sub3(mid, [c0[0], mid[1], c0[2]])) > 0;
  };
  const startT = out.T.length - (5 * 2 * K + K) * 3;
  if (!first(startT + 3 * 2 * K))
    for (let t = startT; t < fa; t += 3) {
      const x = out.T[t + 1];
      out.T[t + 1] = out.T[t + 2];
      out.T[t + 2] = x;
    }
  const length = L0 + 2 * lip;
  return `sole ${Math.round(length * 1000)} mm long, welt ${Math.round(height * 1000)} mm up, lip ${Math.round(lip * 1000)} mm, tread ${Math.round(thick * 1000)} mm, heel block ${Math.round(share * 100)} % of the length, arch ${Math.round(arch * 1000)} mm (${out.P.length / 3 - base} points)`;
}
