// A hand trace made from a true outline: points at uneven spacing (4 to 14 px apart) with a pixel
// or two of noise each, as an agent traces a picture. Seeded, so the same call gives the same trace.
import { sampleSegments } from "../../../src/core3d/compare/project.ts";
import { resample, type P2 } from "../../../src/core3d/ref/fair.ts";
import type { References, RefOutline } from "../../../src/core3d/ref/refset.ts";

export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

/** Noisy, unevenly spaced points along a true line. */
export function handTrace(
  truth: P2[],
  closed: boolean,
  seed: number,
  amp = 1.5,
  gap: [number, number] = [4, 14],
): P2[] {
  const r = rng(seed);
  const D = resample(truth, closed, 1);
  const out: P2[] = [];
  let i = Math.floor(r() * gap[0]);
  while (i < D.length) {
    out.push([D[i][0] + (r() * 2 - 1) * amp, D[i][1] + (r() * 2 - 1) * amp]);
    i += gap[0] + Math.floor(r() * (gap[1] - gap[0] + 1));
  }
  if (!closed) {
    const e = D[D.length - 1];
    out.push([e[0] + (r() * 2 - 1) * amp, e[1] + (r() * 2 - 1) * amp]);
  }
  return out;
}

/** The trace as a stored outline (lines between the points). */
export function tracedOutline(
  name: string,
  picture: string,
  pts: P2[],
  closed: boolean,
): RefOutline {
  const segs = pts
    .slice(0, closed ? pts.length : pts.length - 1)
    .map((p, i) => [p[0], p[1], ...pts[(i + 1) % pts.length]]);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return {
    name,
    picture,
    closed,
    made_by: "agent",
    simplify_px: 0,
    segments_px: segs,
    bounds_px: [
      Math.min(...xs),
      Math.min(...ys),
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
    ],
  };
}

/**
 * The reference set with every closed outline replaced by a hand trace of it (same name and
 * picture): the input an agent gives after tracing the pictures by hand.
 */
export function handTracedRefs(
  refs: References,
  seed = 1,
  amp = 1.5,
): References {
  return {
    ...refs,
    outlines: refs.outlines.map((o, k) =>
      o.closed
        ? tracedOutline(
            o.name,
            o.picture,
            handTrace(
              sampleSegments(o.segments_px, 1) as P2[],
              true,
              seed + k,
              amp,
            ),
            true,
          )
        : o,
    ),
  };
}
