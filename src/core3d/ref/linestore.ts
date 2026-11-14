// The picture's straight lines, found once per tracing state and kept with fixed numbers (longest
// first) so that every later call (facet graphs, compares) names the same line by the same number.
// Found over the whole picture or a stated rectangle, never the model's box; `refresh` finds them
// again. Lines the agent marks as not a border (a reflection, paint, dirt) are kept as ignored with
// their number and reason. Corners are where lines meet, numbered top to bottom.
import type { Raster } from "../backends/picture.ts";
import { junctions, straightLines } from "./lines.ts";
import type { Px } from "./symmetry.ts";

export type StoredLine = {
  n: number;
  a: Px;
  b: Px;
  length: number;
  contrast: number;
};

/** Counts of one compare, per part key ("" for the whole picture), for the change since the last. */
export type CompareCounts = {
  creases: number;
  creases_on_line: number;
  lines: number;
  lines_with_crease: number;
};

export type LineStore = {
  rect: [number, number, number, number];
  sensitivity: number;
  min_length: number;
  lines: StoredLine[];
  corners: { n: number; at: Px }[];
  /** Line number -> reason ("reflection", "paint", ...): not a border, not counted. */
  ignored: Record<string, string>;
  /** The last compare's counts per part key. */
  compares?: Record<string, CompareCounts>;
};

const r2 = (v: number) => Math.round(v * 100) / 100;

export function findLineStore(
  r: Raster,
  rect: [number, number, number, number] | undefined,
  opts: { sensitivity?: number; min_length?: number } = {},
): LineStore {
  const R: [number, number, number, number] = rect ?? [0, 0, r.width, r.height];
  const sensitivity = opts.sensitivity ?? 1;
  const min_length = opts.min_length ?? 15;
  const found = straightLines(r, R, { sensitivity, min_length });
  found.sort((a, b) => b.length - a.length);
  const lines: StoredLine[] = found.map((l, i) => ({
    n: i + 1,
    a: [r2(l.a[0]), r2(l.a[1])],
    b: [r2(l.b[0]), r2(l.b[1])],
    length: Math.round(l.length * 10) / 10,
    contrast: Math.round(l.contrast * 10) / 10,
  }));
  const pts: Px[] = [];
  const near = (p: Px, d: number) =>
    pts.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < d);
  for (const j of junctions(found)) if (!near(j, 2.5)) pts.push(j);
  for (const l of found)
    for (const e of [l.a, l.b]) if (!near(e, 4)) pts.push(e);
  pts.sort(
    (a, b) => Math.floor(a[1] / 20) - Math.floor(b[1] / 20) || a[0] - b[0],
  );
  return {
    rect: R,
    sensitivity,
    min_length,
    lines,
    corners: pts.map((p, i) => ({ n: i + 1, at: [r2(p[0]), r2(p[1])] })),
    ignored: {},
  };
}

/** Lines of a store inside a rectangle (both ends within it, grown by `pad` px), ignored left out. */
export function linesIn(
  S: LineStore,
  rect: [number, number, number, number] | null,
  pad = 0,
  withIgnored = false,
): StoredLine[] {
  return S.lines.filter((l) => {
    if (!withIgnored && S.ignored[String(l.n)] !== undefined) return false;
    if (!rect) return true;
    const [x, y, w, h] = rect;
    const inR = (p: Px) =>
      p[0] >= x - pad &&
      p[0] <= x + w + pad &&
      p[1] >= y - pad &&
      p[1] <= y + h + pad;
    return inR(l.a) && inR(l.b);
  });
}
