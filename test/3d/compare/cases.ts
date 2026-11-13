// Generated compare cases: a model of boxes, reference outlines made from its own projection and
// written straight into a tracing state (document with pictures, scale, outlines and ledger).
import fs from "node:fs";
import path from "node:path";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { box } from "../../../src/core3d/kernel/mesh/make.ts";
import {
  makeMesh,
  type RegionMesh,
} from "../../../src/core3d/kernel/mesh/types.ts";
import {
  addOutline,
  addPicture,
  segsFromPx,
  setScale,
} from "../../../src/core3d/ref/refset.ts";
import {
  orthoProjector,
  viewAngles,
  type P2,
  type V3,
} from "../../../src/core3d/compare/project.ts";

export type PartBox = { name: string; min: V3; max: V3 };

/** A compact weapon of six boxes, every one touching the body. Metres; faces +Z. */
export const PARTS: PartBox[] = [
  { name: "body", min: [-0.02, -0.03, -0.15], max: [0.02, 0.03, 0.15] },
  { name: "barrel", min: [-0.008, 0, 0.15], max: [0.008, 0.016, 0.3] },
  { name: "grip", min: [-0.015, -0.12, -0.06], max: [0.015, -0.03, -0.02] },
  { name: "mag", min: [-0.012, -0.1, 0.02], max: [0.012, -0.03, 0.06] },
  { name: "stock", min: [-0.015, -0.025, -0.3], max: [0.015, 0.025, -0.15] },
  { name: "sight", min: [-0.006, 0.03, -0.05], max: [0.006, 0.05, 0] },
];

export function modelOf(parts: PartBox[]): RegionMesh {
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  const names: string[] = [];
  for (const p of parts) {
    const b = box(p.name, p.min, p.max, "solid");
    const base = pos.length / 3;
    pos.push(...b.positions);
    for (const t of b.triangles) tri.push(t + base);
    for (let t = 0; t < b.triangles.length / 3; t++) reg.push(names.length);
    names.push(`${p.name}:solid`);
  }
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
  });
}

export const MPP = 0.001;
export const ORIGIN: P2 = [400, 300];

function rectOf(p: PartBox, view: string): [number, number, number, number] {
  const [az, el] = viewAngles(view) as [number, number];
  const pr = orthoProjector(az, el, MPP, ORIGIN, false);
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (let i = 0; i < 8; i++) {
    const q = pr.px([
      i & 1 ? p.max[0] : p.min[0],
      i & 2 ? p.max[1] : p.min[1],
      i & 4 ? p.max[2] : p.min[2],
    ]);
    x0 = Math.min(x0, q[0]);
    x1 = Math.max(x1, q[0]);
    y0 = Math.min(y0, q[1]);
    y1 = Math.max(y1, q[1]);
  }
  return [x0, y0, x1, y1];
}

const rectSegs = (r: [number, number, number, number]): number[][] => [
  [r[0], r[1], r[2], r[1]],
  [r[2], r[1], r[2], r[3]],
  [r[2], r[3], r[0], r[3]],
  [r[0], r[3], r[0], r[1]],
];

/** Outer boundary of a union of rectangles (one piece, no holes), as line segments. */
function unionOutline(rects: [number, number, number, number][]): number[][] {
  const xs = [...new Set(rects.flatMap((r) => [r[0], r[2]]))].sort(
    (a, b) => a - b,
  );
  const ys = [...new Set(rects.flatMap((r) => [r[1], r[3]]))].sort(
    (a, b) => a - b,
  );
  const W = xs.length - 1;
  const H = ys.length - 1;
  const inside = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= W || j >= H) return false;
    const cx = (xs[i] + xs[i + 1]) / 2;
    const cy = (ys[j] + ys[j + 1]) / 2;
    return rects.some((r) => cx > r[0] && cx < r[2] && cy > r[1] && cy < r[3]);
  };
  // directed edges with the inside on the right of travel (clockwise in picture terms)
  const next = new Map<string, [number, number]>();
  const add = (a: [number, number], b: [number, number]) =>
    next.set(`${a[0]},${a[1]}`, b);
  for (let i = 0; i < W; i++)
    for (let j = 0; j < H; j++) {
      if (!inside(i, j)) continue;
      if (!inside(i, j - 1)) add([i, j], [i + 1, j]);
      if (!inside(i + 1, j)) add([i + 1, j], [i + 1, j + 1]);
      if (!inside(i, j + 1)) add([i + 1, j + 1], [i, j + 1]);
      if (!inside(i - 1, j)) add([i, j + 1], [i, j]);
    }
  const [k0] = next.keys();
  const start = k0.split(",").map(Number) as [number, number];
  const loop: [number, number][] = [start];
  let cur = next.get(k0) as [number, number];
  while (!(cur[0] === start[0] && cur[1] === start[1])) {
    loop.push(cur);
    cur = next.get(`${cur[0]},${cur[1]}`) as [number, number];
  }
  return loop.map((p, i) => {
    const q = loop[(i + 1) % loop.length];
    return [xs[p[0]], ys[p[1]], xs[q[0]], ys[q[1]]];
  });
}

/** Writes a tracing state with pictures for `views`, each part's outline and the silhouette. */
export function writeState(
  dir: string,
  parts: PartBox[],
  views: string[],
): string {
  let doc = createDoc({ name: "testgun" }).doc;
  for (const view of views) {
    const pic = `pic_${view}`;
    doc = addPicture(doc, {
      name: pic,
      file: path.join(dir, `${pic}.png`),
      view,
      size_px: [800, 600],
    }).doc;
    doc = setScale(doc, pic, [0, 0], [100, 0], 100 * MPP).doc;
    const rects = parts.map((p) => rectOf(p, view));
    parts.forEach((p, i) => {
      doc = addOutline(doc, {
        name: p.name,
        picture: pic,
        closed: true,
        made_by: "agent",
        simplify_px: 2,
        segments: segsFromPx(rectSegs(rects[i])),
      }).result.doc;
    });
    doc = addOutline(doc, {
      name: "silhouette",
      picture: pic,
      closed: true,
      made_by: "agent",
      simplify_px: 2,
      segments: segsFromPx(unionOutline(rects)),
    }).result.doc;
  }
  const docFile = path.join(dir, "trace.asset.json");
  fs.writeFileSync(docFile, JSON.stringify(doc));
  const state = path.join(dir, "trace.json");
  fs.writeFileSync(state, JSON.stringify({ doc: docFile }));
  return state;
}

/** Copy of the parts with changes by name; `null` drops the part. */
export function edited(
  parts: PartBox[],
  change: Record<string, PartBox | null>,
): PartBox[] {
  return parts.flatMap((p) => {
    if (!(p.name in change)) return [p];
    const c = change[p.name];
    return c ? [c] : [];
  });
}
