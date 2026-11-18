// The smooth reference surface S of each base's head (P7.10): the source head above the neck
// ring, subdivided and smoothed by zone (detail under about 20 mm gone on the skull, kept on lids,
// lips and ears). The base head is remeshed from it; hair caps and other shells that sit on the
// head can be built from it instead of the faceted head (no facet dents under them).
// Data: `data/head-smooth-<sex>.json` (positions as base64 float32, triangles as base64 uint16 or
// uint32, a zone per vertex), made by handover P7.10 (publish-s.ts) in the base's own frame.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SurfaceGrid, type SurfacePoint } from "../soft/remesh/closest.ts";

export interface HeadSurface {
  sex: "female" | "male";
  positions: Float64Array;
  triangles: Uint32Array;
  /** Zone per vertex: scalp, forehead, brow, eye, nose, cheek, lips, chin, jaw, ear, neck. */
  zone: string[];
  /** Closest point of S (ears and the neck skipped unless `all`). */
  closest(p: ArrayLike<number>, all?: boolean): SurfacePoint;
  lines: string[];
}

const cache = new Map<string, HeadSurface>();

function dataDir(): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "data");
}

/** The head's smooth reference surface S of a base. */
export function loadHeadSurface(sex: "female" | "male"): HeadSurface {
  const hit = cache.get(sex);
  if (hit) return hit;
  const j = JSON.parse(
    fs.readFileSync(path.join(dataDir(), `head-smooth-${sex}.json`), "utf8"),
  ) as {
    positions: string;
    triangles: string;
    index: "uint16" | "uint32";
    zones: string[];
    zone: string;
    note: string;
  };
  const pb = Buffer.from(j.positions, "base64");
  const pf = new Float32Array(pb.buffer, pb.byteOffset, pb.byteLength / 4);
  const positions = Float64Array.from(pf);
  const tb = Buffer.from(j.triangles, "base64");
  const triangles =
    j.index === "uint16"
      ? Uint32Array.from(
          new Uint16Array(tb.buffer, tb.byteOffset, tb.byteLength / 2),
        )
      : Uint32Array.from(
          new Uint32Array(tb.buffer, tb.byteOffset, tb.byteLength / 4),
        );
  const zb = Buffer.from(j.zone, "base64");
  const zone = [...zb].map((k) => j.zones[k]);
  const skin = (t: number) =>
    [0, 1, 2].every((k) => !/^(ear|neck)$/.test(zone[triangles[t * 3 + k]]));
  let grid: SurfaceGrid | null = null;
  let gridAll: SurfaceGrid | null = null;
  const s: HeadSurface = {
    sex,
    positions,
    triangles,
    zone,
    closest(p, all = false) {
      if (all)
        return (gridAll ??= new SurfaceGrid(
          positions,
          triangles,
          undefined,
          0.01,
        )).closest(p);
      return (grid ??= new SurfaceGrid(
        positions,
        triangles,
        skin,
        0.01,
      )).closest(p);
    },
    lines: [
      `head surface ${sex}: ${positions.length / 3} vertices, ${triangles.length / 3} triangles; ${j.note}`,
    ],
  };
  cache.set(sex, s);
  return s;
}

/**
 * The old-to-new vertex maps (P7.10): for each vertex of an earlier base (hash `from`:
 * 45862f2685f45beb before the head remesh, 46ebdfad05b2b475 the dense remeshed head), the closest
 * point of the current base (face, barycentric; the head template, not its eyeballs or sockets).
 * Hair, clothing and other assets bound to old vertex ids carry their bindings with it.
 */
export function loadVertexMap(
  sex: "female" | "male",
  from = "45862f2685f45beb",
): { from: string; to: string; face: Uint32Array; bary: Float32Array } {
  const j = JSON.parse(
    fs.readFileSync(path.join(dataDir(), `vertex-map-${from}.json`), "utf8"),
  ) as Record<string, unknown>;
  const s = j[sex] as { face: string; bary: string };
  const fb = Buffer.from(s.face, "base64"),
    bb = Buffer.from(s.bary, "base64");
  return {
    from: j.from as string,
    to: j.to as string,
    face: Uint32Array.from(
      new Uint32Array(fb.buffer, fb.byteOffset, fb.byteLength / 4),
    ),
    bary: Float32Array.from(
      new Float32Array(bb.buffer, bb.byteOffset, bb.byteLength / 4),
    ),
  };
}
