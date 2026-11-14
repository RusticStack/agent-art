// Compare over a perspective picture, part by part. The picture parts are masks (a part model's
// candidate, an accepted outline filled, or what is left of the whole silhouette once the other
// parts are taken out); the model parts are triangles of the mesh. Each model part is rendered
// through the fitted camera with depth, so what another part hides is not counted, and its border
// is measured against the picture part's border both ways: mean and worst gap in pixels, and in
// metres at the part's depth (pixels x depth / focal length).

import { edt, type FitMesh, type V3 } from "../ref/camera.ts";
import { groupRenderBasis, type Basis } from "../ref/campairs.ts";

export type PerspectivePart = {
  name: string;
  /** Coverage 0..255 per picture pixel. */
  mask: Uint8Array;
  /** Triangles of the mesh that make the part. */
  tris: number[];
};

export type PerspectivePartResult = {
  name: string;
  /** Symmetric mean border distance, px. */
  meanPx: number;
  worstPx: number;
  /** Where the worst gap is, picture px, and which way. */
  worstAt: [number, number] | null;
  worstKind:
    "model outside the picture part" | "picture part outside the model" | null;
  /** Intersection over union of the part as seen and the picture part. */
  overlap: number;
  /** Mean distance of the part from the camera along the view, metres. */
  depthM: number;
  meanM: number;
  worstM: number;
  /** Model centre minus picture centre as seen, px. */
  centrePx: [number, number] | null;
  /** Share of the part hidden by the rest of the model (0..1). */
  hidden: number;
};

const r1 = (v: number) => Math.round(v * 10) / 10;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

function border(m: Uint8Array, w: number, h: number): Uint8Array {
  const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!m[i]) continue;
      if (
        x === 0 ||
        y === 0 ||
        x === w - 1 ||
        y === h - 1 ||
        !m[i - 1] ||
        !m[i + 1] ||
        !m[i - w] ||
        !m[i + w]
      )
        o[i] = 1;
    }
  return o;
}

/** Part by part against the picture through one camera. */
export function comparePerspectiveParts(
  mesh: FitMesh,
  B: Basis,
  W: number,
  H: number,
  parts: PerspectivePart[],
): { parts: PerspectivePartResult[]; lines: string[] } {
  const nt = mesh.indices.length / 3;
  const pos = mesh.positions;
  const results: PerspectivePartResult[] = [];
  for (const p of parts) {
    const group = new Int32Array(nt).fill(-1);
    for (const t of p.tris) group[t] = 0;
    const { ids } = groupRenderBasis(mesh, group, B, W, H, 1);
    const alone = new Int32Array(nt).fill(-2);
    for (const t of p.tris) alone[t] = 0;
    const solo = groupRenderBasis(mesh, alone, B, W, H, 1).ids;
    // the box round both, with a margin, is all that is measured
    let x0 = W;
    let y0 = H;
    let x1 = -1;
    let y1 = -1;
    let nModel = 0;
    let nSolo = 0;
    let nPic = 0;
    let inter = 0;
    let mx = 0;
    let my = 0;
    let px = 0;
    let py = 0;
    for (let i = 0; i < W * H; i++) {
      const a = ids[i] === 0;
      const b = p.mask[i] >= 128;
      if (solo[i] === 0) nSolo++;
      if (!a && !b) continue;
      const x = i % W;
      const y = (i / W) | 0;
      if (a) {
        nModel++;
        mx += x;
        my += y;
      }
      if (b) {
        nPic++;
        px += x;
        py += y;
      }
      if (a && b) inter++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    // depth of the part: mean over its vertices along the view
    let dz = 0;
    let nz = 0;
    const idx = mesh.indices;
    for (const t of p.tris)
      for (let k = 0; k < 3; k++) {
        const v = idx[3 * t + k];
        dz +=
          (pos[3 * v] - B.P[0]) * B.f[0] +
          (pos[3 * v + 1] - B.P[1]) * B.f[1] +
          (pos[3 * v + 2] - B.P[2]) * B.f[2];
        nz++;
      }
    const depth = nz ? dz / nz : 0;
    const res: PerspectivePartResult = {
      name: p.name,
      meanPx: Infinity,
      worstPx: Infinity,
      worstAt: null,
      worstKind: null,
      overlap: r3(inter / Math.max(1, nModel + nPic - inter)),
      depthM: r3(depth),
      meanM: Infinity,
      worstM: Infinity,
      centrePx:
        nModel && nPic
          ? [r1(mx / nModel - px / nPic), r1(my / nModel - py / nPic)]
          : null,
      hidden: nSolo ? r3(Math.max(0, 1 - nModel / nSolo)) : 1,
    };
    if (nModel && nPic) {
      const m = 8;
      x0 = Math.max(0, x0 - m);
      y0 = Math.max(0, y0 - m);
      x1 = Math.min(W - 1, x1 + m);
      y1 = Math.min(H - 1, y1 + m);
      const w = x1 - x0 + 1;
      const h = y1 - y0 + 1;
      const A = new Uint8Array(w * h);
      const Bm = new Uint8Array(w * h);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = (y + y0) * W + x + x0;
          A[y * w + x] = ids[i] === 0 ? 1 : 0;
          Bm[y * w + x] = p.mask[i] >= 128 ? 1 : 0;
        }
      const ba = border(A, w, h);
      const bb = border(Bm, w, h);
      const da = edt(ba, w, h);
      const db = edt(bb, w, h);
      let s1 = 0;
      let n1 = 0;
      let s2 = 0;
      let n2 = 0;
      let worst = 0;
      let at = 0;
      let kind: PerspectivePartResult["worstKind"] = null;
      for (let i = 0; i < w * h; i++) {
        if (ba[i]) {
          s1 += db[i];
          n1++;
          if (db[i] > worst) {
            worst = db[i];
            at = i;
            kind = "model outside the picture part";
          }
        }
        if (bb[i]) {
          s2 += da[i];
          n2++;
          if (da[i] > worst) {
            worst = da[i];
            at = i;
            kind = "picture part outside the model";
          }
        }
      }
      const mean = 0.5 * (s1 / (n1 || 1) + s2 / (n2 || 1));
      const k = depth / B.F;
      res.meanPx = r1(mean);
      res.worstPx = r1(worst);
      res.worstAt = [(at % w) + x0, ((at / w) | 0) + y0];
      res.worstKind = kind;
      res.meanM = r3(mean * k);
      res.worstM = r3(worst * k);
    }
    results.push(res);
  }
  const lines = results.map((r) =>
    Number.isFinite(r.meanPx)
      ? `${r.name}: gap mean ${r.meanPx} px (${Math.round(r.meanM * 1000)} mm at ${r1(r.depthM)} m), worst ${r.worstPx} px (${Math.round(r.worstM * 1000)} mm) at [${r.worstAt![0]},${r.worstAt![1]}]: ${r.worstKind}; overlap ${r.overlap}${r.hidden > 0.05 ? `, ${Math.round(r.hidden * 100)} % hidden` : ""}`
      : `${r.name}: ${r.overlap === 0 && r.centrePx === null ? "not seen through this camera, or no picture part" : "no overlap"}`,
  );
  return { parts: results, lines };
}

export type { V3 };
