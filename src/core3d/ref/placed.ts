// An accepted outline at its traced place: metres, in the 2D axes of its view's plane (u to the
// right as the view sees it, v up), measured from the world origin's point on the picture.
// Read only: nothing in the reference set changes.
//
// The reference set stores no world origin. The caller states it per picture
// (`origin_px`: the picture pixel where the world origin X = Y = Z = 0 projects); without
// one, the picture's centre stands for it and the result says so.
import type { Pt } from "./contour.ts";
import { segsFromPx } from "./refset.ts";
import type { RefOutline, RefPicture, References } from "./refset.ts";
import { toLoop } from "./simplify.ts";
import type { TracedLoop } from "./simplify.ts";
import type { Basis } from "./campairs.ts";
import { placedPerspective } from "./perspective-place.ts";

type V2 = [number, number];

/** A plain view and the plane its outlines lie in (same names). */
const PLANE_OF: Record<string, string> = {
  front: "front",
  back: "back",
  left: "left",
  right: "right",
  top: "top",
  bottom: "bottom",
};

export type PlacedOutline = {
  name: string;
  picture: string;
  view: string;
  /** Plane name of the view (front, back, left, right, top, bottom). */
  plane: string;
  closed: boolean;
  /** Section loop in the plane's 2D metres; segment k is named `side_<k+1>` (the overlay's numbers). */
  loop: TracedLoop & {
    segments: ({ name: string } & Record<string, unknown>)[];
  };
  /** Bounds of the loop in the plane, metres. */
  min: V2;
  max: V2;
  centre: V2;
  size: V2;
  /** The picture pixel taken as the world origin, and where it came from. */
  origin_px: V2;
  origin_from: "stated" | "picture centre";
  metres_per_px: number;
  /** A perspective picture: its camera, and the plane offset the outline was carried onto (metres). */
  camera?: Basis;
  offset?: number;
};

/** A reference set given as the set itself or as an asset document holding one. */
export type RefSource = References | { references: unknown };

export function referencesOf(src: RefSource): References {
  const r = ("pictures" in src ? src : src.references) as Partial<References>;
  return {
    pictures: r?.pictures ?? [],
    outlines: r?.outlines ?? [],
  };
}

export class RefLookupError extends Error {
  readonly retry: string;
  constructor(message: string, retry: string) {
    super(`${message} Fix: ${retry}`);
    this.name = "RefLookupError";
    this.retry = retry;
  }
}

/** Closest names first (shared prefix, then length difference). */
function nearest(name: string, names: string[], n = 4): string[] {
  const score = (s: string) => {
    let k = 0;
    while (k < s.length && k < name.length && s[k] === name[k]) k++;
    return -k * 10 + Math.abs(s.length - name.length);
  };
  return [...names].sort((a, b) => score(a) - score(b)).slice(0, n);
}

/**
 * The outline `name` at its traced place. `picture` picks one when two pictures hold an
 * outline of that name. `origin_px` per picture name (or one point for every picture).
 */
export function placedOutline(
  src: RefSource,
  name: string,
  opts: { picture?: string; origin_px?: V2 | Record<string, V2> } = {},
): PlacedOutline {
  const refs = referencesOf(src);
  const all = refs.outlines.filter(
    (o) => o.name === name && (!opts.picture || o.picture === opts.picture),
  );
  if (!all.length)
    throw new RefLookupError(
      `No accepted outline is named "${name}".`,
      `use one of ${nearest(
        name,
        refs.outlines.map((o) => o.name),
      ).join(", ")} (accept the outline first if it is missing)`,
    );
  if (all.length > 1)
    throw new RefLookupError(
      `Outline "${name}" is on ${all.length} pictures (${all.map((o) => o.picture).join(", ")}).`,
      `say which: { ref: "${name}", picture: "${all[0].picture}" }`,
    );
  const o: RefOutline = all[0];
  const pic: RefPicture | undefined = refs.pictures.find(
    (p) => p.name === o.picture,
  );
  if (!pic)
    throw new RefLookupError(
      `Outline "${name}" names picture "${o.picture}", which is not in the set.`,
      "add the picture again with its view",
    );
  if (pic.view === "perspective" && pic.perspective)
    return placedPerspective(o, pic);
  const plane = PLANE_OF[pic.view];
  if (!plane)
    throw new RefLookupError(
      `Outline "${name}" is on picture "${pic.name}" with view "${pic.view}"; only the six plain views have a plane.`,
      pic.view === "perspective"
        ? `solve the picture's camera first: { op: "perspective", stands_for: "left", origin: [x, y], length: {...}, along: [...] }`
        : "trace it on a front, back, left, right, top or bottom picture",
    );
  if (!pic.scale)
    throw new RefLookupError(
      `Picture "${pic.name}" has no scale, so outline "${name}" has no size in metres.`,
      `set the scale: { op: "scale", from: [x, y], to: [x, y], metres: <length> }`,
    );
  const m = pic.scale.metres_per_px;
  const given = opts.origin_px;
  const stated: V2 | undefined = Array.isArray(given)
    ? given
    : given
      ? given[pic.name]
      : undefined;
  const origin: V2 = stated ?? [pic.size_px[0] / 2, pic.size_px[1] / 2];
  const segs = segsFromPx(o.segments_px);
  const raw = toLoop(segs, o.closed, m, origin as Pt, {
    mirrored: pic.mirrored,
  });
  const loop = {
    ...raw,
    segments: raw.segments.map((s, k) => ({ ...s, name: `side_${k + 1}` })),
  };
  if (!o.closed) loop.close = false;
  const xs: number[] = [loop.start[0]];
  const ys: number[] = [loop.start[1]];
  for (const s of raw.segments) {
    xs.push(s.to[0]);
    ys.push(s.to[1]);
    if ("through" in s) {
      xs.push(s.through[0]);
      ys.push(s.through[1]);
    }
  }
  // arcs bulge past their three points; the stored picture bounds include the bulge
  const b = o.bounds_px;
  const sx = pic.mirrored ? -1 : 1;
  const u0 = sx * (b[0] - origin[0]) * m;
  const u1 = sx * (b[0] + b[2] - origin[0]) * m;
  const v0 = -(b[1] + b[3] - origin[1]) * m;
  const v1 = -(b[1] - origin[1]) * m;
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
  const min: V2 = [r6(Math.min(u0, u1, ...xs)), r6(Math.min(v0, ...ys))];
  const max: V2 = [r6(Math.max(u0, u1, ...xs)), r6(Math.max(v1, ...ys))];
  return {
    name,
    picture: pic.name,
    view: pic.view,
    plane,
    closed: o.closed,
    loop,
    min,
    max,
    centre: [r6((min[0] + max[0]) / 2), r6((min[1] + max[1]) / 2)],
    size: [r6(max[0] - min[0]), r6(max[1] - min[1])],
    origin_px: origin,
    origin_from: stated ? "stated" : "picture centre",
    metres_per_px: m,
  };
}
