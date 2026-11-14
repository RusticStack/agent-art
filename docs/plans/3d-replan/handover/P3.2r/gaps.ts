// Use helper for P3.2r (not product code): the model's silhouette in an orthographic view against a traced
// outline, as outline gaps in picture px and metres, and an overlay of both on the picture.
// Built on the compare service's raster tools (fillTriangles, fillPolygon, distanceTo, sampleSegments).
import sharp from "sharp";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import {
  distanceTo,
  fillPolygon,
  fillTriangles,
  sampleSegments,
  type Grid,
  type P2,
} from "../../../../../src/core3d/compare/project.ts";

export type GapOptions = {
  view: string; // top | left | front | back
  origin: [number, number]; // picture px of the world origin
  mpp: number;
  ref: number[][]; // the traced outline's segments_px
  size: [number, number]; // picture size px
  length: number; // the craft's length, m (1 % of it is the "within" figure)
  regions?: RegExp; // only these regions of the model
  fitVertical?: boolean; // search the vertical place (views seen a little from above)
};
export type Gaps = {
  text: string;
  model: Uint8Array;
  refEdge: Uint8Array;
  modelEdge: Uint8Array;
  w: number;
  h: number;
  shift: number;
};

function project(
  view: string,
  o: [number, number],
  m: number,
  p: number[],
): P2 {
  const [x, y, z] = p;
  if (view === "top") return [o[0] + x / m, o[1] + z / m];
  if (view === "left") return [o[0] - z / m, o[1] - y / m];
  if (view === "front") return [o[0] + x / m, o[1] - y / m];
  return [o[0] - x / m, o[1] - y / m];
}
function edgeOf(mask: Uint8Array, w: number, h: number): Uint8Array {
  const e = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      if (
        x === 0 ||
        y === 0 ||
        x === w - 1 ||
        y === h - 1 ||
        !mask[i - 1] ||
        !mask[i + 1] ||
        !mask[i - w] ||
        !mask[i + w]
      )
        e[i] = 1;
    }
  return e;
}
const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};

export function silhouetteGaps(mesh: RegionMesh, o: GapOptions): Gaps {
  const [w, h] = o.size;
  const g: Grid = { x0: 0, y0: 0, k: 1, w, h };
  const refPoly = sampleSegments(o.ref, 1);
  const refMask = fillPolygon(g, refPoly);
  const refEdge = edgeOf(refMask, w, h);
  const dRef = distanceTo(refEdge, w, h);
  const modelAt = (shift: number) => {
    const tris: P2[][] = [];
    const T = mesh.triangles;
    const P = mesh.positions;
    for (let t = 0; t < T.length / 3; t++) {
      if (o.regions && !o.regions.test(mesh.regions[mesh.region[t]].name))
        continue;
      const tri: P2[] = [];
      for (let k = 0; k < 3; k++) {
        const v = T[t * 3 + k];
        const q = project(o.view, o.origin, o.mpp, [
          P[v * 3],
          P[v * 3 + 1],
          P[v * 3 + 2],
        ]);
        tri.push([q[0], q[1] + shift]);
      }
      tris.push(tri);
    }
    return fillTriangles(g, tris);
  };
  const meanGap = (mm: Uint8Array) => {
    const e = edgeOf(mm, w, h);
    let s = 0;
    let n = 0;
    for (let i = 0; i < e.length; i++) if (e[i]) ((s += dRef[i]), n++);
    return n ? s / n : 1e9;
  };
  let shift = 0;
  let model = modelAt(0);
  if (o.fitVertical) {
    let best = meanGap(model);
    for (const step of [16, 4, 1])
      for (let d = -8; d <= 8; d++) {
        const s = shift + d * step;
        if (Math.abs(s) > 250) continue;
        const mm = modelAt(s);
        const v = meanGap(mm);
        if (v < best) ((best = v), (shift = s), (model = mm));
      }
  }
  const modelEdge = edgeOf(model, w, h);
  const dModel = distanceTo(modelEdge, w, h);
  // traced outline -> model outline (does the model reach every part of the outline)
  const a: number[] = [];
  let worst = 0;
  let worstAt: P2 = [0, 0];
  for (let i = 0; i < refEdge.length; i++)
    if (refEdge[i]) {
      a.push(dModel[i]);
      if (dModel[i] > worst)
        ((worst = dModel[i]), (worstAt = [i % w, Math.floor(i / w)]));
    }
  const b: number[] = [];
  let worstB = 0;
  let worstBAt: P2 = [0, 0];
  for (let i = 0; i < modelEdge.length; i++)
    if (modelEdge[i]) {
      b.push(dRef[i]);
      if (dRef[i] > worstB)
        ((worstB = dRef[i]), (worstBAt = [i % w, Math.floor(i / w)]));
    }
  const lim = (0.01 * o.length) / o.mpp;
  const within = a.length ? a.filter((d) => d <= lim).length / a.length : 0;
  let inter = 0;
  let uni = 0;
  for (let i = 0; i < model.length; i++) {
    if (model[i] && refMask[i]) inter++;
    if (model[i] || refMask[i]) uni++;
  }
  const f = (px: number) =>
    `${px.toFixed(1)} px (${(px * o.mpp).toFixed(2)} m)`;
  const text =
    `outline to model median ${f(median(a))}, worst ${f(worst)} at px (${worstAt.join(", ")}); ` +
    `model to outline median ${f(median(b))}, worst ${f(worstB)} at px (${worstBAt.join(", ")}); ` +
    `outline within 1 % of the length (${(lim * o.mpp).toFixed(3)} m): ${(within * 100).toFixed(0)} %; ` +
    `overlap ${((inter / Math.max(1, uni)) * 100).toFixed(1)} %` +
    (o.fitVertical ? `; placed ${shift} px vertically by best fit` : "");
  return { text, model, refEdge, modelEdge, w, h, shift };
}

/** The picture with the traced outline (cyan), the model's silhouette (red tint) and its outline (red). */
export async function overlayPng(
  picture: string,
  g: Gaps,
  out: string,
): Promise<void> {
  const rgba = Buffer.alloc(g.w * g.h * 4);
  for (let i = 0; i < g.w * g.h; i++) {
    if (g.model[i]) ((rgba[i * 4] = 255), (rgba[i * 4 + 3] = 50));
    if (g.modelEdge[i])
      ((rgba[i * 4] = 255), (rgba[i * 4 + 1] = 40), (rgba[i * 4 + 3] = 255));
    if (g.refEdge[i])
      ((rgba[i * 4 + 1] = 255),
        (rgba[i * 4 + 2] = 255),
        (rgba[i * 4 + 3] = 255));
  }
  const layer = await sharp(rgba, {
    raw: { width: g.w, height: g.h, channels: 4 },
  })
    .png()
    .toBuffer();
  await sharp(picture)
    .composite([{ input: layer }])
    .png()
    .toFile(out);
}
