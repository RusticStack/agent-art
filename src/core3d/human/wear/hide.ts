// The hide mask: body faces wholly covered by the pieces are left out of the export, so skin can
// never show through cloth or armour. A face is covered when rays out along its normal from its
// middle and from three points near its corners all meet a piece within `reach`; it is hidden
// only when every face within `margin` metres of it is covered too, so no hole opens at a collar,
// a cuff or a hem when the cloth slides in a pose. `holes` checks the mask in the test poses:
// a hidden face whose rays meet no piece there is a visible hole.
import type { V3 } from "../../rig/math.ts";
import { TriTree } from "../../rig/geom.ts";
import type { WearBody } from "./body.ts";
import { add3, cross3, len3, scale3, sub3, unit3 } from "./body.ts";
import { corner } from "./anchor.ts";
import type { WearPiece } from "./soft.ts";
import type { FitPose } from "./fit.ts";
import { FIT_POSES, poseBody, posePiece, solveFitPose } from "./fit.ts";

export interface HideMask {
  /** 1 per hidden body face. */
  hidden: Uint8Array;
  count: number;
  reply: string;
}

function joined(list: { P: ArrayLike<number>; T: ArrayLike<number> }[]) {
  let nv = 0,
    nt = 0;
  for (const m of list) ((nv += m.P.length), (nt += m.T.length));
  const P = new Float64Array(nv);
  const T = new Uint32Array(nt);
  let o = 0,
    ot = 0;
  for (const m of list) {
    P.set(m.P as ArrayLike<number>, o);
    for (let i = 0; i < m.T.length; i++) T[ot + i] = m.T[i] + o / 3;
    o += m.P.length;
    ot += m.T.length;
  }
  return { positions: P, triangles: T };
}

/** Which faces of a body (posed or not) have a piece over them along their normals. */
function coveredFaces(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  tree: TriTree,
  reach: number,
): Uint8Array {
  const nf = T.length / 3;
  const out = new Uint8Array(nf);
  for (let f = 0; f < nf; f++) {
    const a = corner(P, T[3 * f]),
      b = corner(P, T[3 * f + 1]),
      c = corner(P, T[3 * f + 2]);
    const n = unit3(cross3(sub3(b, a), sub3(c, a)));
    if (!(len3(n) > 0)) continue;
    const m = scale3(add3(add3(a, b), c), 1 / 3);
    const pts: V3[] = [
      m,
      ...[a, b, c].map((q) => add3(m, scale3(sub3(q, m), 0.8))),
    ];
    let all = true;
    for (const p of pts) {
      const o = add3(p, scale3(n, 0.0005));
      if (!tree.anyHit(o, n, reach)) {
        all = false;
        break;
      }
    }
    if (all) out[f] = 1;
  }
  return out;
}

/** The faces of the body every piece together hides. */
export function hideMask(
  body: WearBody,
  pieces: WearPiece[],
  opts: { margin?: number; reach?: number } = {},
): HideMask {
  const margin = opts.margin ?? 0.03;
  const reach = opts.reach ?? 0.2;
  const T = body.triangles;
  const nf = T.length / 3;
  if (!pieces.length)
    return {
      hidden: new Uint8Array(nf),
      count: 0,
      reply: "hide: no pieces, nothing hidden",
    };
  const m = joined(pieces.map((p) => ({ P: p.positions, T: p.triangles })));
  const tree = new TriTree(m);
  const cov = coveredFaces(body.positions, T, tree, reach);
  // margin: every face whose middle is within `margin` of this face's middle must be covered
  const mid: V3[] = [];
  for (let f = 0; f < nf; f++)
    mid.push(
      scale3(
        add3(
          add3(
            corner(body.positions, T[3 * f]),
            corner(body.positions, T[3 * f + 1]),
          ),
          corner(body.positions, T[3 * f + 2]),
        ),
        1 / 3,
      ),
    );
  // faces sharing a corner, then within the margin by distance along those links
  const byVertex: number[][] = Array.from(
    { length: body.positions.length / 3 },
    () => [],
  );
  for (let f = 0; f < nf; f++)
    for (let k = 0; k < 3; k++) byVertex[T[3 * f + k]].push(f);
  const hidden = new Uint8Array(nf);
  for (let f = 0; f < nf; f++) {
    if (!cov[f]) continue;
    let ok = true;
    const seen = new Set([f]);
    const stack = [f];
    while (stack.length && ok) {
      const g = stack.pop()!;
      for (let k = 0; k < 3 && ok; k++)
        for (const h of byVertex[T[3 * g + k]]) {
          if (seen.has(h)) continue;
          seen.add(h);
          if (len3(sub3(mid[h], mid[f])) > margin + 0.02) continue;
          if (!cov[h]) {
            ok = false;
            break;
          }
          stack.push(h);
        }
    }
    if (ok) hidden[f] = 1;
  }
  let count = 0;
  for (const x of hidden) count += x;
  return {
    hidden,
    count,
    reply: `hide: ${count} of ${nf} body faces hidden under ${pieces.map((p) => p.name).join(", ")} (covered along the normal within ${reach} m, ${Math.round(margin * 1000)} mm margin to any uncovered face)`,
  };
}

/** Hidden faces whose rays meet no piece in each test pose: holes a viewer would see. */
export function holes(
  body: WearBody,
  pieces: WearPiece[],
  mask: HideMask,
  poses: FitPose[] = FIT_POSES,
  reach = 0.2,
): { pose: string; holes: number; faces: Set<number> }[] {
  const out: { pose: string; holes: number; faces: Set<number> }[] = [];
  for (const fp of poses) {
    const pose = solveFitPose(body, fp.pose);
    const bp = poseBody(body, pose);
    const m = joined(
      pieces.map((p) => ({ P: posePiece(body, p, pose), T: p.triangles })),
    );
    const tree = new TriTree(m);
    const cov = coveredFaces(bp, body.triangles, tree, reach);
    const faces = new Set<number>();
    mask.hidden.forEach((h, f) => {
      if (h && !cov[f]) faces.add(f);
    });
    out.push({ pose: fp.name, holes: faces.size, faces });
  }
  return out;
}
