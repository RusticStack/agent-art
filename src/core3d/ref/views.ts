// A picture's view as a frame: world metres to picture pixels and back, for the bodies built from
// views and the outline numbers of compare. The world origin's pixel is the stated one
// (`origin_px` on the picture), else the centre of the bounds of the largest closed outline on
// the picture (the subject's bounding box centre when the whole subject is traced on every view,
// so all views share one origin), else the picture centre; the frame says which.
// A plain side view with a stated `elevation` is seen from that many degrees above; with a
// `distance` also in perspective about the world origin (the scale holds at the origin's depth).
// Axes: metres, Y up, the asset faces +Z, its left is +X (compare/project.ts).
import {
  orthoProjector,
  sampleSegments,
  viewAngles,
  viewBasis,
  type P2,
  type Projector,
  type V3,
} from "../compare/project.ts";
import type { RefOutline, RefPicture, References } from "./refset.ts";

export type ViewFrame = {
  picture: string;
  view: string;
  /** Camera azimuth and elevation, degrees (the elevation includes a stated one). */
  az: number;
  el: number;
  /** The stated elevation of a side view, degrees (0 for a true elevation). */
  elevation: number;
  distance?: number;
  mpp: number;
  origin: P2;
  originFrom: "stated" | "outline bounds" | "picture centre";
  mirrored: boolean;
  right: V3;
  up: V3;
  /** Towards the camera. */
  toCam: V3;
  projector: Projector;
  /** Picture pixel to world, on the plane through the world origin that faces the camera. */
  toWorld(px: P2): V3;
  /** World to [right, up] metres in the view's plane (orthographic part only). */
  plane(p: V3): P2;
};

export class ViewError extends Error {
  readonly retry: string;
  constructor(message: string, retry: string) {
    super(`${message} Fix: ${retry}`);
    this.name = "ViewError";
    this.retry = retry;
  }
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The largest closed outline on a picture (by its bounds' area). */
export function largestOutline(
  refs: References,
  picture: string,
): RefOutline | null {
  let best: RefOutline | null = null;
  for (const o of refs.outlines)
    if (o.picture === picture && o.closed && !o.fair_of)
      if (
        !best ||
        o.bounds_px[2] * o.bounds_px[3] > best.bounds_px[2] * best.bounds_px[3]
      )
        best = o;
  return best;
}

/** The frame of a picture (see the module comment). `origin_px` overrides the stored origin. */
export function viewFrame(
  refs: References,
  picture: string,
  opts: { origin_px?: P2 | Record<string, P2> } = {},
): ViewFrame {
  const pic = refs.pictures.find((p) => p.name === picture) as
    RefPicture | undefined;
  if (!pic)
    throw new ViewError(
      `No picture "${picture}" in the reference set.`,
      `use one of ${refs.pictures.map((p) => p.name).join(", ") || "(none: open a picture first)"}`,
    );
  const ang = viewAngles(pic.view);
  if (!ang)
    throw new ViewError(
      `Picture "${picture}" has view "${pic.view}"; a frame needs a plain view or "az:el".`,
      `open it again with view "front", "back", "left", "right", "top" or "bottom"`,
    );
  if (!pic.scale)
    throw new ViewError(
      `Picture "${picture}" has no scale.`,
      `{ "op": "scale", "from": [x, y], "to": [x, y], "metres": <length> }`,
    );
  const side = Math.abs(ang[1]) < 1e-9;
  const elevation = side ? (pic.elevation ?? 0) : 0;
  const az = ang[0];
  const el = ang[1] + elevation;
  const mpp = pic.scale.metres_per_px;
  const given = opts.origin_px;
  const stated: P2 | undefined = Array.isArray(given)
    ? given
    : given
      ? given[pic.name]
      : undefined;
  let origin: P2;
  let originFrom: ViewFrame["originFrom"];
  if (stated) {
    origin = stated;
    originFrom = "stated";
  } else if (pic.origin_px) {
    origin = [pic.origin_px[0], pic.origin_px[1]];
    originFrom = "stated";
  } else {
    const big = largestOutline(refs, picture);
    if (big) {
      const b = big.bounds_px;
      origin = [b[0] + b[2] / 2, b[1] + b[3] / 2];
      originFrom = "outline bounds";
    } else {
      origin = [pic.size_px[0] / 2, pic.size_px[1] / 2];
      originFrom = "picture centre";
    }
  }
  const b = viewBasis(az, el);
  const s = pic.mirrored ? -1 : 1;
  const right: V3 = [s * b.right[0], s * b.right[1], s * b.right[2]];
  const up = b.up;
  const a = (az * Math.PI) / 180;
  const e = (el * Math.PI) / 180;
  const toCam: V3 = [
    Math.sin(a) * Math.cos(e),
    Math.sin(e),
    Math.cos(a) * Math.cos(e),
  ];
  const distance = side && pic.distance ? pic.distance : undefined;
  const ortho = orthoProjector(az, el, mpp, origin, pic.mirrored);
  const projector: Projector = distance
    ? {
        kind: "perspective",
        right,
        up,
        mpp,
        px: (p) => {
          // depth from the camera; the scale is exact at the origin's depth
          const depth = Math.max(1e-6, distance - dot(p, toCam));
          const k = distance / depth;
          return [
            origin[0] + (k * dot(p, right)) / mpp,
            origin[1] - (k * dot(p, up)) / mpp,
          ];
        },
      }
    : ortho;
  return {
    picture: pic.name,
    view: pic.view,
    az,
    el,
    elevation,
    distance,
    mpp,
    origin,
    originFrom,
    mirrored: pic.mirrored,
    right,
    up,
    toCam,
    projector,
    toWorld: (px) => {
      const u = (px[0] - origin[0]) * mpp;
      const v = -(px[1] - origin[1]) * mpp;
      return [
        u * right[0] + v * up[0],
        u * right[1] + v * up[1],
        u * right[2] + v * up[2],
      ];
    },
    plane: (p) => [dot(p, right), dot(p, up)],
  };
}

/** Closest names first (shared prefix, then length difference). */
export function nearestNames(name: string, names: string[], n = 4): string[] {
  const score = (s: string) => {
    let k = 0;
    while (k < s.length && k < name.length && s[k] === name[k]) k++;
    return -k * 10 + Math.abs(s.length - name.length);
  };
  return [...new Set(names)].sort((a, b) => score(a) - score(b)).slice(0, n);
}

/** An accepted outline by name (and picture when two pictures hold that name). */
export function findOutline(
  refs: References,
  name: string,
  picture?: string,
): RefOutline {
  const all = refs.outlines.filter(
    (o) => o.name === name && (!picture || o.picture === picture),
  );
  if (!all.length)
    throw new ViewError(
      `No accepted outline is named "${name}"${picture ? ` on picture "${picture}"` : ""}.`,
      `use one of ${nearestNames(
        name,
        refs.outlines.map((o) => o.name),
      ).join(", ")} (accept the outline first if it is missing)`,
    );
  if (all.length > 1)
    throw new ViewError(
      `Outline "${name}" is on ${all.length} pictures (${all.map((o) => o.picture).join(", ")}).`,
      `say which: { "ref": "${name}", "picture": "${all[0].picture}" }`,
    );
  return all[0];
}

/** An outline's points in picture pixels, every `step` px along its sides. */
export const outlinePoints = (o: RefOutline, step = 1): P2[] =>
  sampleSegments(o.segments_px, step);

/** World points of an outline on the plane through the origin (the hidden axis 0). */
export function outlineWorld(o: RefOutline, f: ViewFrame, step = 1): V3[] {
  return outlinePoints(o, step).map((p) => f.toWorld(p));
}
