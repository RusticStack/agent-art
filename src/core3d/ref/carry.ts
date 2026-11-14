// Readings carried through a turn of the picture: when the same source picture is opened again
// with another turn, the outlines on the reference set, its scale and origin, the marks and the
// pair points move with it (source -> old turn undone -> new turn). A perspective camera is
// solved again from its carried statements by the caller. Also: the `level` op, which proposes
// the turn that makes a stated line (or the longest straight edge found) level.
import type { AssetDoc, JsonObject } from "../doc/index.ts";
import { setSection } from "../doc/index.ts";
import type { Raster } from "../backends/picture.ts";
import { findLineStore } from "./linestore.ts";
import { refsOf } from "./refset.ts";
import { levelTurn, longestStraight, turnAny, unturnPoint } from "./rotate.ts";

type P2 = [number, number];
export type Turn = { rotate: number; flip: boolean };

/** A map from the old turned picture's pixels to the new one's. */
export function turnMap(
  W: number,
  H: number,
  from: Turn,
  to: Turn,
): (p: P2) => P2 {
  return (p) =>
    turnAny(
      unturnPoint(p, W, H, from.rotate, from.flip),
      W,
      H,
      to.rotate,
      to.flip,
    );
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Points of segments ([x0,y0,x1,y1(,xm,ym)]) moved by a map; arcs stay arcs (a turn is rigid). */
const mapSegs = (segs: number[][], f: (p: P2) => P2) =>
  segs.map((s) => {
    const out: number[] = [];
    for (let k = 0; k + 1 < s.length; k += 2) {
      const q = f([s[k]!, s[k + 1]!]);
      out.push(r2(q[0]), r2(q[1]));
    }
    return out;
  });

function boundsOf(segs: number[][]): [number, number, number, number] {
  const xs = segs.flatMap((s) => s.filter((_, k) => k % 2 === 0));
  const ys = segs.flatMap((s) => s.filter((_, k) => k % 2 === 1));
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  return [r2(x0), r2(y0), r2(Math.max(...xs) - x0), r2(Math.max(...ys) - y0)];
}

/** Everything read in pixels on one picture of the reference set, carried by `f`. */
export function carryDoc(
  doc: AssetDoc,
  picture: string,
  f: (p: P2) => P2,
): { doc: AssetDoc; outlines: number; perspective: boolean } {
  const refs = refsOf(doc);
  const pic = refs.pictures.find((p) => p.name === picture);
  let n = 0;
  for (const o of refs.outlines) {
    if (o.picture !== picture) continue;
    o.segments_px = mapSegs(o.segments_px, f);
    // arcs bulge past their points: grow the stored bounds by the old bulge
    o.bounds_px = boundsOf(o.segments_px);
    n++;
  }
  let persp = false;
  if (pic) {
    if (pic.scale) {
      pic.scale = {
        ...pic.scale,
        from: f(pic.scale.from),
        to: f(pic.scale.to),
      };
      pic.scale.metres_per_px =
        pic.scale.metres /
        Math.hypot(
          pic.scale.to[0] - pic.scale.from[0],
          pic.scale.to[1] - pic.scale.from[1],
        );
    }
    if (pic.origin_px) pic.origin_px = f(pic.origin_px);
    if (pic.perspective) {
      persp = true;
      const st = (pic.perspective as Record<string, unknown>)
        .statements as Record<string, unknown>;
      const deep = (v: unknown): unknown =>
        Array.isArray(v) &&
        v.length === 2 &&
        v.every((x) => typeof x === "number")
          ? f(v as P2)
          : Array.isArray(v)
            ? v.map(deep)
            : v && typeof v === "object"
              ? Object.fromEntries(
                  Object.entries(v as Record<string, unknown>).map(([k, x]) => [
                    k,
                    k === "model" || k === "offset" || k === "metres"
                      ? x
                      : deep(x),
                  ]),
                )
              : v;
      (pic.perspective as Record<string, unknown>).statements = {
        ...(deep(st) as Record<string, unknown>),
        fov: st.fov,
      } as JsonObject;
      (pic.perspective as Record<string, unknown>).stale = true;
    }
  }
  return {
    doc: setSection(doc, "references", refs as unknown as JsonObject).doc,
    outlines: n,
    perspective: persp,
  };
}

/** The `level` op: the turn that makes a line level (or upright), and the call that opens it so. */
export function levelOp(
  call: Record<string, unknown>,
  raster: Raster,
  current: Turn,
  picturePath: string,
): Record<string, unknown> {
  let a: P2;
  let b: P2;
  let from: string;
  const line = call.line as unknown;
  if (Array.isArray(line) && line.length === 2) {
    a = line[0] as P2;
    b = line[1] as P2;
    from = "the stated line";
  } else {
    const S = findLineStore(raster, undefined, { min_length: 40 });
    const l = longestStraight(S.lines);
    if (!l)
      return {
        ok: false,
        error:
          "no straight edge within 30 degrees of level or upright was found",
        next: 'state a line that should be level: {"op":"level","line":[[x,y],[x,y]]}',
      };
    a = l.a;
    b = l.b;
    from = `the longest straight edge found (${l.length.toFixed(0)} px from (${a.map(Math.round).join(", ")}) to (${b.map(Math.round).join(", ")}))`;
  }
  const t = levelTurn(a, b);
  const total =
    Math.round(((((current.rotate + t.rotate) % 360) + 360) % 360) * 100) / 100;
  return {
    ok: true,
    turn_deg: Math.round(t.rotate * 100) / 100,
    line: [a, b],
    lines: [
      `${from} becomes ${t.to} when the picture is turned ${Math.abs(t.rotate).toFixed(2)} deg ${t.rotate >= 0 ? "clockwise" : "anticlockwise"}${current.rotate ? ` (from the source: ${total} deg)` : ""}.`,
    ],
    next: `{"op":"open","picture":"${picturePath.replace(/\\/g, "/")}","rotate":${total}${current.flip ? ',"flip":true' : ""}}: outlines, marks and the scale already read on this picture are carried through the turn.`,
  };
}
