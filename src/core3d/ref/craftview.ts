// The perspective picture as a view to compare in: the camera of the picture fitted from the
// craft's outline mask and its part masks (craftcam.ts), or a stored one, and then per body its
// outline through that camera against its mask (compare/outlines.ts, `perspectiveGaps`), with the
// craft drawn beside and over the picture. One call; the camera is stored in a file for the runs
// after it. Used by the trace runner's `craft_camera` op and by craft runners.
import fs from "node:fs";
import {
  decode,
  encodePng,
  renderCrop,
  type Raster,
} from "../backends/picture.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { perspectiveGaps, type PerspectiveGap } from "../compare/outlines.ts";
import type { Basis } from "./campairs.ts";
import { craftCamera, type PictureMask } from "./craftcam.ts";
import { depthRender, meshEdges, overlaySvg, shadedRender } from "./depth.ts";
import { maskFromPolygon } from "./mask.ts";
import type { Pt } from "./contour.ts";

export type CraftPictureSpec = {
  /** The perspective picture (file). */
  picture: string;
  /** The craft's outline: a mask PNG (file) or polygon(s) in picture px. */
  outline?: string | PictureMask;
  /** 2 or 3 parts for the fit: a body (a mirrored body counts with both copies) and its mask. */
  parts?: { body: string; mask?: string | PictureMask; polygons?: Pt[][] }[];
  /** Bodies compared in the picture (default: the parts). */
  compare?: { body: string; mask?: string | PictureMask; polygons?: Pt[][] }[];
  side?: "above" | "below";
  fov?: [number, number];
  /** File of the stored camera: read when it exists and `fit` is not true, written after a fit. */
  store?: string;
  fit?: boolean;
  /** Sheet files: the picture and the craft beside it, the craft's edges over the picture. */
  beside?: string;
  over?: string;
};

async function maskOf(
  m: string | PictureMask | undefined,
  polys: Pt[][] | undefined,
  W: number,
  H: number,
): Promise<Uint8Array> {
  const out = new Uint8Array(W * H);
  if (typeof m === "string") {
    const r = await decode(m);
    if (r.width !== W || r.height !== H)
      throw new Error(
        `mask ${m} is ${r.width} x ${r.height} px, the picture ${W} x ${H} px: give the mask made on this picture`,
      );
    for (let i = 0; i < out.length; i++)
      out[i] = r.data[i * r.channels]! >= 128 ? 255 : 0;
    return out;
  }
  if (m instanceof Uint8Array) return m;
  const list: Pt[][] =
    polys ??
    (m ? (Array.isArray(m[0]?.[0]) ? (m as Pt[][]) : [m as Pt[]]) : []);
  for (const p of list) {
    const c = maskFromPolygon(p, W, H);
    for (let i = 0; i < out.length; i++) if (c.a[i]! >= 0.5) out[i] = 255;
  }
  return out;
}

/** Fit (or read) the picture's camera and compare the craft's bodies in the picture. */
export async function craftInPicture(
  mesh: RegionMesh,
  spec: CraftPictureSpec,
): Promise<{
  basis: Basis;
  fov: number;
  gaps: PerspectiveGap[];
  lines: string[];
}> {
  const pic = await decode(spec.picture);
  const W = pic.width;
  const H = pic.height;
  const lines: string[] = [];
  let basis: Basis;
  let fov: number;
  const stored =
    spec.store && !spec.fit && fs.existsSync(spec.store)
      ? (JSON.parse(fs.readFileSync(spec.store, "utf8")) as {
          basis: Basis;
          fov: number;
          lines: string[];
        })
      : null;
  if (stored) {
    basis = stored.basis;
    fov = stored.fov;
    lines.push(`camera (stored in ${spec.store}): ${stored.lines[0] ?? ""}`);
  } else {
    if (spec.outline === undefined || !spec.parts?.length)
      throw new Error(
        'the camera needs the craft\'s outline and 2 or 3 parts: { "outline": "<mask png>", "parts": [{ "body": "pod", "polygons": [[[x,y], ...], [[x,y], ...]] }, { "body": "rear", "polygons": [...] }] }',
      );
    const outline = await maskOf(spec.outline, undefined, W, H);
    const parts = [];
    for (const p of spec.parts)
      parts.push({
        body: p.body,
        mask: await maskOf(p.mask, p.polygons, W, H),
      });
    const c = await craftCamera(mesh, spec.picture, {
      outline,
      parts,
      ...(spec.side ? { side: spec.side } : {}),
      ...(spec.fov ? { fov: spec.fov } : {}),
    });
    basis = c.basis;
    fov = c.fov;
    lines.push(...c.lines);
    if (spec.store) {
      fs.writeFileSync(
        spec.store,
        JSON.stringify({ basis, fov, lines: c.lines }, null, 1),
      );
      lines.push(`camera stored in ${spec.store}; later calls read it`);
    }
  }
  const E = meshEdges(mesh);
  const D = depthRender(E, basis, W, H);
  const cmp = spec.compare ?? spec.parts ?? [];
  const masks = [];
  for (const p of cmp)
    masks.push({ body: p.body, mask: await maskOf(p.mask, p.polygons, W, H) });
  const g = perspectiveGaps(D.body, E.bodies, D.iz, basis.F, W, H, masks);
  lines.push(...g.lines);
  if (spec.over)
    await renderCrop(
      spec.picture,
      { x: 0, y: 0, w: W, h: H },
      1,
      { left: 0, top: 0 },
      overlaySvg(E, basis, W, H, {}),
      spec.over,
      true,
    );
  if (spec.beside) {
    const shaded = shadedRender(mesh, basis, W, H);
    const rs: Raster[] = [pic, shaded];
    const Wt = rs.reduce((s, x) => s + x.width, 0);
    const data = new Uint8Array(Wt * H * 3);
    let x0 = 0;
    for (const q of rs) {
      for (let y = 0; y < H; y++)
        for (let x = 0; x < q.width; x++)
          for (let k = 0; k < 3; k++)
            data[3 * (y * Wt + x0 + x) + k] =
              q.data[
                q.channels * (y * q.width + x) + Math.min(k, q.channels - 1)
              ]!;
      x0 += q.width;
    }
    await encodePng({ width: Wt, height: H, channels: 3, data }, spec.beside);
  }
  return { basis, fov, gaps: g.gaps, lines };
}
