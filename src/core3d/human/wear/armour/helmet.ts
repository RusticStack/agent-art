// Helmets and the hair under them: a helmet is an armour piece on a cap frame round the head (its
// shell, brow, guards, rails and mounts by statement, a glass visor as its own piece). The hair is
// pressed under the shell's inside and trimmed there by the hair tool's own call (`coverHair`).
import type { Hair } from "../../hair/build.ts";
import type { CoverOptions } from "../../hair/cover.ts";
import { coverHair } from "../../hair/cover.ts";
import type { ArmourPiece } from "./plate.ts";
import { FACE } from "./plate.ts";

/** The shell of an armour piece as its own closed solid: its plate faces (no pad, panels or bolts). */
export function shellSolid(p: ArmourPiece): {
  positions: Float64Array;
  triangles: Uint32Array;
} {
  const keep: number[] = [];
  for (let f = 0; f < p.faceKind.length; f++) {
    const k = p.faceKind[f];
    if (
      k === FACE.top ||
      k === FACE.inner ||
      k === FACE.rim ||
      k === FACE.glass
    )
      keep.push(f);
  }
  const map = new Map<number, number>();
  const P: number[] = [];
  const T = new Uint32Array(keep.length * 3);
  keep.forEach((f, i) => {
    for (let k = 0; k < 3; k++) {
      const v = p.triangles[3 * f + k];
      let j = map.get(v);
      if (j === undefined) {
        j = P.length / 3;
        map.set(v, j);
        P.push(
          p.positions[3 * v],
          p.positions[3 * v + 1],
          p.positions[3 * v + 2],
        );
      }
      T[3 * i + k] = j;
    }
  });
  return { positions: Float64Array.from(P), triangles: T };
}

/**
 * The room a helmet leaves for the hair: the hair drawn toward the scalp along each ray from the
 * head centre, keeping `keep` of its depth (default 0.35, hair pressed under a shell). Give it to
 * `buildArmour` as an extra mesh so the shell stands over the pressed hair.
 */
export function pressedHair(
  hair: Hair,
  keep = 0.35,
): { positions: Float64Array; triangles: Uint32Array } {
  const fr = hair.frame;
  const c = fr.centre;
  const H = hair.positions;
  const P = new Float64Array(H.length);
  for (let v = 0; v < H.length / 3; v++) {
    const d: [number, number, number] = [
      H[3 * v] - c[0],
      H[3 * v + 1] - c[1],
      H[3 * v + 2] - c[2],
    ];
    const r = Math.hypot(d[0], d[1], d[2]) || 1;
    const u: [number, number, number] = [d[0] / r, d[1] / r, d[2] / r];
    let s = r;
    try {
      s = fr.ray(u).r;
    } catch {
      /* no scalp along the ray: the hair stays */
    }
    const to = r > s ? s + (r - s) * keep : r;
    for (let k = 0; k < 3; k++) P[3 * v + k] = c[k] + u[k] * to;
  }
  return { positions: P, triangles: Uint32Array.from(hair.triangles) };
}

/**
 * The hair under a helmet: pressed under the shell's inside (less `clearance`) and trimmed where
 * it would still reach the shell. `await hairUnder(hair, helmet)`.
 */
export async function hairUnder(
  hair: Hair,
  helmet: ArmourPiece,
  opts: CoverOptions = {},
): Promise<Hair> {
  const pad = helmet.faceKind.some((k) => k === FACE.pad) ? 0.006 : 0;
  return coverHair(
    hair,
    { solid: shellSolid(helmet) },
    {
      mode: "compress",
      clearance: 0.002 + pad,
      thickness: helmet.surface.thickness,
      ...opts,
    },
  );
}
