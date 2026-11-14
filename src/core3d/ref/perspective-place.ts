// An accepted outline of a perspective picture at its place: carried through the picture's
// camera onto its stated plane, in the 2D metres of the plain view the picture stands for. The
// result has the same form as a flat view's (placed.ts), so `{ ref }` works the same.
import type { PlacedOutline } from "./placed.ts";
import type { RefOutline, RefPicture } from "./refset.ts";
import {
  PerspRefusal,
  carrySegments,
  outlinePlane,
  project,
  type PerspRecord,
} from "./perspective.ts";

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

export function placedPerspective(
  o: RefOutline,
  pic: RefPicture,
): PlacedOutline {
  const rec = pic.perspective as unknown as PerspRecord;
  const side = rec.stands_for;
  let offset: number;
  let carried: ReturnType<typeof carrySegments>;
  try {
    offset = outlinePlane(rec, o.name).offset;
    carried = carrySegments(rec.basis, side, offset, o.segments_px, o.closed);
  } catch (e) {
    const err = new Error(
      `Outline "${o.name}" on perspective picture "${pic.name}": ${(e as Error).message}`,
    ) as Error & { retry: string };
    err.retry =
      e instanceof PerspRefusal
        ? `state its plane: { op: "perspective", on: { "${o.name}": { offset: <m> } } }`
        : "solve the picture's camera again (op perspective)";
    throw err;
  }
  const loop = {
    ...carried.loop,
    segments: carried.loop.segments.map((s, k) => ({
      ...s,
      name: `side_${k + 1}`,
    })),
  };
  if (!o.closed) (loop as { close?: boolean }).close = false;
  if (o.closed && o.simplify_px) {
    // the smallest feature in metres at the outline's place
    const b = o.bounds_px;
    const span = Math.hypot(
      carried.max[0] - carried.min[0],
      carried.max[1] - carried.min[1],
    );
    const pxSpan = Math.hypot(b[2], b[3]) || 1;
    loop.simplify = r6((o.simplify_px * span) / pxSpan);
  }
  const { min, max } = carried;
  const origin = project(rec.basis, [0, 0, 0]) ?? rec.statements.origin;
  const b = o.bounds_px;
  return {
    name: o.name,
    picture: pic.name,
    view: side,
    plane: side,
    closed: o.closed,
    loop,
    min,
    max,
    centre: [r6((min[0] + max[0]) / 2), r6((min[1] + max[1]) / 2)],
    size: [r6(max[0] - min[0]), r6(max[1] - min[1])],
    origin_px: origin,
    origin_from: "stated",
    metres_per_px:
      Math.hypot(max[0] - min[0], max[1] - min[1]) /
      (Math.hypot(b[2], b[3]) || 1),
    camera: rec.basis,
    offset,
  };
}
