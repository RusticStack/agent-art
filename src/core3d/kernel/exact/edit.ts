// Part-level edits that keep names and history: rename face roles, move rigidly, mirror, join
// with the mirror image, tight bounds. Each returns a new part; the input is unchanged.
//
//   renameFaces(part, { "body:cap.end": "muzzle" })      -> body:muzzle
//   renameFaces(part, (f) => f.role.startsWith("side.") ? `rail.${f.role.slice(5)}` : null)
//   transformPart(part, { move: [0, 0.02, 0], turn: [0, 90, 0] })
//   mirrorPart(part, "x")                                 -> every role + ".m"
//   joinMirror(half, "x")                                 -> half and image as one solid
//   partBounds(part), partBounds(part, "body:cap.end")    -> tight box, metres

import type { Bounds, MirrorPlane, Motion, Part, RenameSpec } from "./part.ts";

/** A new part with face roles renamed; names stay unique (`rename.clash` otherwise). */
export function renameFaces(part: Part, rename: RenameSpec, id?: string): Part {
  return part.renamed(rename, id);
}

/** A new part moved rigidly: `{ move, turn, about }` or a 3x4 row-major matrix. Names unchanged. */
export function transformPart(
  part: Part,
  motion: Motion | number[],
  id?: string,
): Part {
  return part.transformed(motion, id);
}

/** A new part mirrored across the plane; every role gets `suffix` (default ".m"). */
export function mirrorPart(
  part: Part,
  plane: MirrorPlane = "x",
  opts: { suffix?: string; id?: string } = {},
): Part {
  return part.mirrored(plane, opts);
}

/** The part and its mirror image joined into one solid (`boolean.pieces` when the half does not reach the plane). */
export function joinMirror(
  part: Part,
  plane: MirrorPlane = "x",
  opts: { suffix?: string; id?: string } = {},
): Part {
  return part.withMirror(plane, opts);
}

/** Tight box of the part or of one named face, metres, without the library's padding. */
export function partBounds(part: Part, faceName?: string): Bounds {
  return part.bounds(faceName);
}
