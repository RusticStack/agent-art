// The under-suit worn under armour: the body's own faces of the covered regions copied a few
// millimetres out along the body's normals, with the body's weights and correctives (read at
// anchors on the same vertices), so it moves exactly as the skin does and crosses only where the
// skin crosses itself. The skin under it is hidden. Fingers are covered; the head is not.
import type { WearBody } from "../body.ts";
import { leafSet } from "../body.ts";
import type { Dressed } from "../dress.ts";
import type { WearPiece } from "../soft.ts";
import { ROLE, finishPiece } from "../soft.ts";
import { makeAnchors } from "../anchor.ts";
import type { FitPose } from "../fit.ts";

export interface SuitSpec {
  name?: string;
  /** Regions left bare (default the head). */
  bare?: string[];
  /** Off the skin, metres (default 0.003). */
  thickness?: number;
}

/** `buildSuit(body)`: the under-suit as a piece (layer "under"), and the body faces it hides. */
export function buildSuit(
  body: WearBody,
  spec: SuitSpec = {},
): { piece: WearPiece; hidden: Uint8Array } {
  const t0 = performance.now();
  const name = spec.name ?? "undersuit";
  const th = spec.thickness ?? 0.003;
  if (!(th > 0 && th < 0.02))
    throw new Error(
      `under-suit: thickness ${th} m; use 0.002 to 0.006, e.g. 0.003`,
    );
  const bare = leafSet(body, spec.bare ?? ["head"]);
  const BT = body.triangles;
  const nf = BT.length / 3;
  const nv = body.positions.length / 3;
  const hidden = new Uint8Array(nf);
  const tri: number[] = [];
  const anchorOf = new Int32Array(nv).fill(-1);
  const cornerOf = new Int8Array(nv);
  for (let t = 0; t < nf; t++) {
    if (bare.has(body.leafOfFace[t])) continue;
    hidden[t] = 1;
    for (let k = 0; k < 3; k++) {
      const v = BT[3 * t + k];
      tri.push(v);
      if (anchorOf[v] < 0) ((anchorOf[v] = t), (cornerOf[v] = k));
    }
  }
  const P = new Float64Array(nv * 3);
  const anchors = makeAnchors(nv);
  for (let v = 0; v < nv; v++) {
    for (let k = 0; k < 3; k++)
      P[3 * v + k] = body.positions[3 * v + k] + body.normals[3 * v + k] * th;
    // an unused vertex keeps an anchor on any face of it (it carries no face)
    let t = anchorOf[v];
    let c = cornerOf[v];
    if (t < 0)
      for (let f = 0; f < nf && t < 0; f++)
        for (let k = 0; k < 3; k++) if (BT[3 * f + k] === v) ((t = f), (c = k));
    anchors.tri[v] = Math.max(0, t);
    anchors.bary[3 * v + c] = 1;
  }
  const T = Uint32Array.from(tri);
  const role = new Uint8Array(T.length / 3).fill(ROLE.outer);
  const piece = finishPiece(body, {
    name,
    kind: "soft",
    layer: "under",
    positions: P,
    triangles: T,
    role,
    panel: new Uint16Array(role.length),
    panels: ["suit"],
    anchors,
    t0,
  });
  let n = 0;
  for (const h of hidden) n += h;
  piece.reply = `under-suit ${name}: ${T.length / 3} faces ${Math.round(th * 1000)} mm off the skin, the body's weights and ${piece.correctives.length} correctives; ${n} skin faces hidden; bare: ${(spec.bare ?? ["head"]).join(", ")}`;
  return { piece, hidden };
}

/** The under-suit as a dressed person (what `dressArmour` lays armour over). */
export function dressSuit(
  body: WearBody,
  poses: FitPose[],
  spec: SuitSpec = {},
): Dressed {
  const t0 = performance.now();
  const { piece, hidden } = buildSuit(body, spec);
  let count = 0;
  for (const h of hidden) count += h;
  return {
    body,
    pieces: [piece],
    mask: { hidden, count, reply: `${count} body faces hidden under the suit` },
    fit: [],
    totals: [],
    poses,
    ms: Math.round(performance.now() - t0),
    reply: piece.reply,
  };
}
