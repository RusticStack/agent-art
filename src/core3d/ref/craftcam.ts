// The camera of a perspective picture of a soft craft, in one call, from what is already here:
// - point pairs ("this model point is at this picture point"): the point camera of depth.ts;
// - or the craft's outline in the picture plus 2 or 3 part masks, each stated as a body of the
//   craft: the silhouette camera of camera.ts with the parts as mask pairs (they break the mirror
//   answer and the view near the horizon).
// No new solver. The reply measures the result the same way for both: the overlap of the craft's
// render with the outline mask and of each part's render with its mask (hidden pieces left out),
// and the sheet shows the picture, the craft rendered through the camera beside it, and the
// craft's seen edges over the picture.
import { decode, encodePng, renderCrop } from "../backends/picture.ts";
import type { Raster } from "../backends/picture.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { camBasis, trianglesNamed } from "./campairs.ts";
import type { Basis, CamPair } from "./campairs.ts";
import { fitCameraToMask, meshCentre } from "./camera.ts";
import {
  bodyOfRegion,
  depthRender,
  DepthRefusal,
  meshEdges,
  overlaySvg,
  shadedRender,
  solvePointCamera,
} from "./depth.ts";
import type { PairResidual, PointPair } from "./depth.ts";
import { maskFromPolygon } from "./mask.ts";
import type { Pt } from "./contour.ts";

type V3 = [number, number, number];

/**
 * A mask in the picture: coverage 0..255 per pixel, a polygon in picture px, or several polygons
 * (their union: a mirrored body is one body with both copies).
 */
export type PictureMask = Uint8Array | Pt[] | Pt[][];

export type CraftCameraOptions = {
  /** Point pairs: model point (metres) to picture point (px). 4 at least. */
  pairs?: PointPair[];
  /** The craft's whole outline in the picture. */
  outline?: PictureMask;
  /** 2 or 3 parts: a body of the craft and its mask in the picture. */
  parts?: { body: string; mask: PictureMask }[];
  /** Field of view range, degrees (vertical). */
  fov?: [number, number];
  /** Which side of the craft's horizontal plane the camera is on (outline route). */
  side?: "above" | "below";
  /** The sheet's PNG path. */
  sheet?: string;
};

export type CraftCamera = {
  basis: Basis;
  fov: number;
  /** "pairs" or "outline and parts". */
  route: string;
  /** Craft render vs the outline mask (when given): overlap (intersection over union). */
  overlap?: number;
  /** Each part's render (hidden pieces left out) vs its mask. */
  parts: { body: string; overlap: number; centrePx: number }[];
  pairs?: PairResidual[];
  rmsPx?: number;
  lines: string[];
  sheet?: string;
};

function maskBytes(
  m: PictureMask,
  W: number,
  H: number,
  what: string,
): Uint8Array {
  if (m instanceof Uint8Array) {
    if (m.length !== W * H)
      throw new DepthRefusal(
        `${what}: a mask of ${m.length} px for a picture of ${W} x ${H} px; give one byte per picture pixel, or a polygon [[x,y], ...]`,
      );
    return m;
  }
  // one polygon, or several (a mirrored body's two copies): their union
  const polys: Pt[][] = Array.isArray(m[0]?.[0]) ? (m as Pt[][]) : [m as Pt[]];
  const out = new Uint8Array(W * H);
  for (const p of polys) {
    const c = maskFromPolygon(p, W, H);
    for (let i = 0; i < out.length; i++) if (c.a[i]! >= 0.5) out[i] = 255;
  }
  return out;
}

/** Overlap and centre distance of a render's pixels (by test) with a mask. */
function compare(
  seen: (i: number) => boolean,
  mask: Uint8Array,
  W: number,
): { overlap: number; centrePx: number } {
  let inter = 0;
  let uni = 0;
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  for (let i = 0; i < mask.length; i++) {
    const s = seen(i);
    const m = mask[i]! >= 128;
    if (s && m) inter++;
    if (s || m) uni++;
    const x = i % W;
    const y = (i - x) / W;
    if (s) {
      a[0] += x;
      a[1] += y;
      a[2]++;
    }
    if (m) {
      b[0] += x;
      b[1] += y;
      b[2]++;
    }
  }
  const centrePx =
    a[2] && b[2]
      ? Math.hypot(a[0] / a[2] - b[0] / b[2], a[1] / a[2] - b[1] / b[2])
      : Infinity;
  return { overlap: uni ? inter / uni : 0, centrePx };
}

/** Side by side rasters of the same height. */
function beside(rs: Raster[]): Raster {
  const H = rs[0]!.height;
  const W = rs.reduce((s, r) => s + r.width, 0);
  const data = new Uint8Array(W * H * 3);
  let x0 = 0;
  for (const r of rs) {
    for (let y = 0; y < Math.min(H, r.height); y++)
      for (let x = 0; x < r.width; x++)
        for (let k = 0; k < 3; k++)
          data[3 * (y * W + x0 + x) + k] =
            r.data[
              r.channels * (y * r.width + x) + Math.min(k, r.channels - 1)
            ]!;
    x0 += r.width;
  }
  return { width: W, height: H, channels: 3, data };
}

/**
 * Fit the camera of a perspective picture to a craft's mesh (the joined craft body, its regions
 * named `<body>:...`), from pairs or from the outline and 2 or 3 part masks; measure it and,
 * with `sheet`, write the picture, the craft through the camera beside it and its edges over it.
 */
export async function craftCamera(
  mesh: RegionMesh,
  picture: string,
  opts: CraftCameraOptions,
): Promise<CraftCamera> {
  const pic = await decode(picture);
  const W = pic.width;
  const H = pic.height;
  const names = mesh.regions.map((r) => r.name);
  const bodies = [...new Set(names.map(bodyOfRegion))];
  const parts = (opts.parts ?? []).map((p0, i) => {
    // a mirrored body's copy ("pod.m") is the same body: both copies count
    const p = { ...p0, body: p0.body.replace(/\.m$/, "") };
    if (!bodies.includes(p.body))
      throw new DepthRefusal(
        `parts[${i}]: no body "${p.body}" in the craft; its bodies: ${bodies.join(", ")}`,
      );
    return {
      body: p.body,
      mask: maskBytes(p.mask, W, H, `parts[${i}] (${p.body})`),
    };
  });
  const outline = opts.outline
    ? maskBytes(opts.outline, W, H, "outline")
    : undefined;
  const lines: string[] = [];
  let basis: Basis;
  let fov: number;
  let route: string;
  let pairRes: PairResidual[] | undefined;
  let rmsPx: number | undefined;
  if (opts.pairs?.length) {
    route = "pairs";
    const c = solvePointCamera(
      opts.pairs,
      W,
      H,
      opts.fov ? { fov: opts.fov } : {},
    );
    basis = c.basis;
    fov = c.fov;
    pairRes = c.pairs;
    rmsPx = c.rmsPx;
    lines.push(
      `camera from ${opts.pairs.length} point pairs (depth.ts):`,
      ...c.lines,
    );
  } else if (outline) {
    route = "outline and parts";
    if (parts.length < 2 || parts.length > 3)
      throw new DepthRefusal(
        `the outline route takes 2 or 3 part masks (${parts.length} given): the outline alone leaves the mirror answer and a view near the horizon; name parts on one side or off the middle, e.g. {"body":"fin","mask":[[x,y],...]}`,
      );
    const fm = { positions: mesh.positions, indices: mesh.triangles };
    const camPairs: CamPair[] = parts.map((p) => ({
      name: p.body,
      picture: { mask: p.mask },
      model: { tris: trianglesNamed(mesh.region, names, p.body) },
    }));
    const fit = fitCameraToMask(
      fm,
      { width: W, height: H, a: outline },
      {
        ...(opts.fov ? { fov: opts.fov } : {}),
        ...(opts.side ? { side: opts.side } : {}),
        pairs: camPairs,
      },
    );
    basis = camBasis(fit.params, meshCentre(fm).centre, W, H);
    fov = fit.params.fov;
    const p = fit.params;
    const r1 = (v: number) => Math.round(v * 10) / 10;
    lines.push(
      `camera from the outline and ${parts.length} part masks (camera.ts): az ${r1(p.az)}, el ${r1(p.el)}, roll ${r1(p.roll)}, fov ${r1(p.fov)} deg, distance ${p.distance.toFixed(3)} m; border mean ${r1(fit.meanPx)} px, worst ${r1(fit.worstPx)} px`,
    );
    if (fit.second)
      lines.push(
        `second answer ${r1(fit.second.apartDeg)} deg apart: overlap ${fit.second.iou.toFixed(3)}${fit.second.pairMeanPx !== undefined ? `, parts ${r1(fit.second.pairMeanPx)} px off` : ""}`,
      );
    if (fit.disagree?.length)
      lines.push(
        `parts that disagree with the rest: ${fit.disagree.join(", ")}`,
      );
  } else
    throw new DepthRefusal(
      'give "pairs" (4 at least: model point to picture point) or "outline" with 2 or 3 "parts" ({body, mask})',
    );
  // measured the same way for both routes
  const E = meshEdges(mesh);
  const D = depthRender(E, basis, W, H);
  let overlap: number | undefined;
  if (outline) {
    overlap = compare((i) => D.body[i]! >= 0, outline, W).overlap;
    lines.push(`craft render vs the outline: overlap ${overlap.toFixed(3)}`);
  }
  const partOut = parts.map((p) => {
    const ids = new Set(
      E.bodies.map((b, i) => (b === p.body ? i : -1)).filter((i) => i >= 0),
    );
    const c = compare((i) => ids.has(D.body[i]!), p.mask, W);
    lines.push(
      `${p.body} as seen (hidden pieces left out) vs its mask: overlap ${c.overlap.toFixed(3)}, centres ${c.centrePx.toFixed(1)} px apart`,
    );
    return { body: p.body, ...c };
  });
  let sheet: string | undefined;
  if (opts.sheet) {
    sheet = opts.sheet;
    const overFile = sheet.replace(/\.png$/i, "") + "-over.png";
    await renderCrop(
      picture,
      { x: 0, y: 0, w: W, h: H },
      1,
      { left: 0, top: 0 },
      overlaySvg(E, basis, W, H, pairRes ? { pairs: pairRes } : {}),
      overFile,
      true,
    );
    const over = await decode(overFile);
    const shaded = shadedRender(mesh, basis, W, H);
    await encodePng(beside([pic, shaded, over]), sheet);
    lines.push(
      `sheet ${sheet}: the picture, the craft through the camera beside it, its seen edges over the picture (one colour per body${pairRes ? "; cyan circles the picture points, orange dots where the model puts them" : ""})`,
    );
  }
  const P: V3 = basis.P;
  lines.push(
    `camera at [${P.map((v) => v.toFixed(3)).join(", ")}], looking along [${basis.f.map((v) => v.toFixed(3)).join(", ")}], fov ${fov.toFixed(1)} deg`,
  );
  return {
    basis,
    fov,
    route,
    ...(overlap !== undefined ? { overlap } : {}),
    parts: partOut,
    ...(pairRes ? { pairs: pairRes, rmsPx: rmsPx! } : {}),
    lines,
    ...(sheet ? { sheet } : {}),
  };
}
