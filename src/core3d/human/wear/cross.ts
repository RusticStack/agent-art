// Triangle pairs that cross between two meshes (the kernel's self-crossing check on the two
// joined), used by the fit check and the rest fix.
import { crossings } from "../../rig/measure.ts";

/** Triangle pairs between two meshes that cross (the kernel's check on the joined mesh). */
export function crossPairs(
  A: ArrayLike<number>,
  TA: ArrayLike<number>,
  B: ArrayLike<number>,
  TB: ArrayLike<number>,
): { count: number; a: Set<number>; b: Set<number> } {
  const na = A.length / 3;
  const P = new Float64Array(A.length + B.length);
  P.set(A as ArrayLike<number>, 0);
  P.set(B as ArrayLike<number>, A.length);
  const T = new Uint32Array(TA.length + TB.length);
  T.set(TA as ArrayLike<number>, 0);
  for (let i = 0; i < TB.length; i++) T[TA.length + i] = TB[i] + na;
  const fa = TA.length / 3;
  const c = crossings(P, T);
  const a = new Set<number>(),
    b = new Set<number>();
  let count = 0;
  for (const [x, y] of c.pairs) {
    const xa = x < fa,
      ya = y < fa;
    if (xa === ya) continue;
    count++;
    a.add(xa ? x : y);
    b.add((xa ? y : x) - fa);
  }
  return { count, a, b };
}
