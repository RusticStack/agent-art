// Point pairs of a second picture ranked by residual and grouped by body, to tell bad pairs
// from bodies that are not as the model has them in that picture (another version of the
// asset, a posed or missing part): each body's pairs are left out in turn; when the others fit
// one camera well and that body's points stay far off it, the reply says so in plain words, so
// the agent drops those pairs (or poses that body) instead of the picture.
import type { RegionMesh } from "../kernel/mesh/types.ts";
import {
  bodyOfRegion,
  projectBasis,
  solvePointCamera,
  type PointCamera,
} from "./depth.ts";
import type { BodyPair } from "./second-view.ts";

export type BodyFit = {
  body: string;
  pairs: number;
  /** Mean residual of its pairs under the camera of all pairs (px), when that camera exists. */
  allPx?: number;
  /** Mean residual of its pairs under the camera of the other bodies' pairs (px). */
  restPx?: number;
  /** Rms of the camera of the other bodies' pairs (px). */
  restRms?: number;
};

export type GroupReport = {
  ranked: { name: string; px: number; body: string }[];
  bodies: BodyFit[];
  /** Bodies whose pairs disagree with every camera that fits the rest. */
  apart: string[];
  lines: string[];
};

/** The body of each model point: the body of the nearest mesh vertex. */
export function bodiesOfPoints(
  mesh: RegionMesh,
  pts: [number, number, number][],
): string[] {
  const P = mesh.positions;
  const vb = new Array<string>(P.length / 3);
  for (let t = 0; t < mesh.region.length; t++) {
    const b = bodyOfRegion(mesh.regions[mesh.region[t]!]!.name);
    for (let c = 0; c < 3; c++) vb[mesh.triangles[3 * t + c]!] ??= b;
  }
  return pts.map((X) => {
    let best = Infinity;
    let body = "";
    for (let v = 0; v < P.length / 3; v++) {
      const d =
        (P[3 * v]! - X[0]) ** 2 +
        (P[3 * v + 1]! - X[1]) ** 2 +
        (P[3 * v + 2]! - X[2]) ** 2;
      if (d < best && vb[v]) {
        best = d;
        body = vb[v]!;
      }
    }
    return body;
  });
}

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / (v.length || 1);

/**
 * Pairs ranked by residual (under the camera of all pairs, or of the best rest) and grouped by
 * body (`body` on a pair, else `bodyOf`), with each body left out in turn.
 */
export function groupPairs(
  pairs: BodyPair[],
  W: number,
  H: number,
  opts: { fov?: [number, number]; bodyOf?: string[] } = {},
): GroupReport {
  const body = pairs.map((p, i) => p.body ?? opts.bodyOf?.[i] ?? "(no body)");
  const solve = (ps: BodyPair[]): PointCamera | null => {
    try {
      return solvePointCamera(
        ps.map(({ body: _b, ...rest }) => rest),
        W,
        H,
        { ...(opts.fov ? { fov: opts.fov } : {}), starts: 16 },
      );
    } catch {
      return null;
    }
  };
  const all = solve(pairs);
  const names = [...new Set(body)];
  const res = (c: PointCamera, i: number) => {
    const q = projectBasis(c.basis, pairs[i]!.model);
    return q
      ? Math.hypot(q[0] - pairs[i]!.picture[0], q[1] - pairs[i]!.picture[1])
      : Infinity;
  };
  // each body left out in turn
  const bodies: BodyFit[] = names.map((b) => {
    const idx = body.map((x, i) => (x === b ? i : -1)).filter((i) => i >= 0);
    const fit: BodyFit = { body: b, pairs: idx.length };
    if (all) fit.allPx = mean(idx.map((i) => res(all, i)));
    const rest = pairs.filter((_, i) => body[i] !== b);
    if (rest.length >= 5) {
      const c = solve(rest);
      if (c) {
        fit.restRms = c.rmsPx;
        fit.restPx = mean(idx.map((i) => res(c, i)));
      }
    }
    return fit;
  });
  // the body whose leaving out helps most, then (once) a second one with it
  const apart: string[] = [];
  const allRms = all?.rmsPx ?? Infinity;
  const helps = (f: BodyFit) =>
    f.restRms !== undefined &&
    f.restPx !== undefined &&
    f.restRms < Math.max(3, allRms / 2) &&
    f.restPx > Math.max(10, 4 * f.restRms);
  const first = bodies.filter(helps).sort((a, b) => a.restRms! - b.restRms!)[0];
  let restCam: PointCamera | null = null;
  if (first) {
    apart.push(first.body);
    restCam = solve(pairs.filter((_, i) => body[i] !== first.body));
  } else {
    // two bodies together (a front group of parts)
    let best: { pair: [string, string]; c: PointCamera } | null = null;
    for (let a = 0; a < names.length; a++)
      for (let b = a + 1; b < names.length; b++) {
        const rest = pairs.filter(
          (_, i) => body[i] !== names[a] && body[i] !== names[b],
        );
        if (rest.length < 5) continue;
        const c = solve(rest);
        if (c && (!best || c.rmsPx < best.c.rmsPx))
          best = { pair: [names[a]!, names[b]!], c };
      }
    if (best && best.c.rmsPx < Math.max(3, allRms / 2)) {
      const idx = body
        .map((x, i) => (best!.pair.includes(x) ? i : -1))
        .filter((i) => i >= 0);
      if (
        mean(idx.map((i) => res(best!.c, i))) > Math.max(10, 4 * best.c.rmsPx)
      ) {
        apart.push(...best.pair);
        restCam = best.c;
      }
    }
  }
  const ref = restCam ?? all;
  const ranked = pairs
    .map((p, i) => ({
      name: p.name,
      px: ref ? Math.round(res(ref, i) * 10) / 10 : NaN,
      body: body[i]!,
    }))
    .sort((a, b) => b.px - a.px);
  const lines: string[] = [];
  if (ref)
    lines.push(
      `pairs by residual${restCam ? " (camera of the other bodies)" : ""}: ${ranked
        .slice(0, 12)
        .map((r) => `${r.name} ${r.px.toFixed(1)} px (${r.body})`)
        .join(", ")}`,
    );
  lines.push(
    `by body: ${bodies
      .map(
        (f) =>
          `${f.body} ${f.pairs} pair${f.pairs > 1 ? "s" : ""}${f.restRms !== undefined ? `, the rest fit at ${f.restRms.toFixed(1)} px without it, its points ${f.restPx!.toFixed(0)} px off that camera` : ""}`,
      )
      .join("; ")}`,
  );
  if (apart.length && restCam) {
    const idx = body
      .map((x, i) => (apart.includes(x) ? i : -1))
      .filter((i) => i >= 0);
    lines.push(
      `${apart.map((b) => `"${b}"`).join(" and ")} disagree${apart.length > 1 ? "" : "s"} with every camera that fits the rest: the other ${pairs.length - idx.length} pairs fit one camera at ${restCam.rmsPx.toFixed(1)} px, and ${apart.length > 1 ? "their" : "its"} ${idx.length} pairs lie ${mean(idx.map((i) => res(restCam!, i))).toFixed(0)} px off it. Likely another version of the asset in this picture, or a posed or missing part. Drop ${apart.length > 1 ? "their" : "its"} pairs (or pose ${apart.length > 1 ? "them" : "it"}: pose: [{ "body": "${apart[0]}", "slide": ["z", "solve"] }]), not the picture.`,
    );
  }
  return { ranked, bodies, apart, lines };
}
