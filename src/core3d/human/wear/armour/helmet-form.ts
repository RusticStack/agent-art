// A helmet as a designed form: levels of nodes round a vertical axis through the head, each level
// at a height stated from a landmark (so it fits both bases, the morphs and a rebuilt head), each
// node a standoff over the head under its sector or a stated radius. After the build, if any
// point of the head comes nearer the shell than `clear`, the whole form is scaled about its axis
// (never single nodes), so the design keeps its proportions.
import type { WearBody } from "../body.ts";
import { leafSet, pointOf } from "../body.ts";
import type { Layer } from "../soft.ts";
import type { FormEnd, FormNode, FormPiece, FormSpec } from "./form.ts";
import { buildForm } from "./form.ts";
import { TriTree } from "../../../rig/geom.ts";

export interface HelmetLevel {
  /** Height: a landmark's height plus `dy` metres. */
  y: { landmark: string; dy?: number };
  ring: FormNode[];
}

export interface HelmetSpec {
  name: string;
  kind: "armour";
  layer?: Layer;
  /** The levels from the lowest (chin point) to the top. */
  helmet: {
    /** Axis point (default the middle of the ear tops). */
    centre?: { landmark: string }[];
    levels: HelmetLevel[];
    ends?: { from?: FormEnd; to?: FormEnd };
  };
  /** Regions the standoffs are taken over (default head and neck). */
  regions?: string[];
  /** Least room between the head and the shell, metres (default 0.008). */
  clear?: number;
  family?: string;
  foldMax?: number;
}

/**
 * Builds a helmet form: `buildHelmetForm(body, HELMET.trooper)`. Reply: size, length over width,
 * how far the chin point drops below the chin, the scale applied for clearance.
 */
export function buildHelmetForm(body: WearBody, spec: HelmetSpec): FormPiece {
  const h = spec.helmet;
  const cl = h.centre ?? [
    { landmark: "left_ear_top" },
    { landmark: "right_ear_top" },
  ];
  const cs = cl.map((l) => pointOf(body, l));
  const C = [0, 1, 2].map(
    (k) => cs.reduce((s, p) => s + p[k], 0) / cs.length,
  ) as [number, number, number];
  const ys = h.levels.map(
    (l) => pointOf(body, { landmark: l.y.landmark })[1] + (l.y.dy ?? 0),
  );
  for (let i = 1; i < ys.length; i++)
    if (!(ys[i] > ys[i - 1]))
      throw new Error(
        `helmet ${spec.name}: level ${i} (${ys[i].toFixed(3)} m) is not above level ${i - 1} (${ys[i - 1].toFixed(3)} m) on this body; state the levels from the bottom up`,
      );
  const y0 = ys[0],
    y1 = ys[ys.length - 1];
  const regions = spec.regions ?? ["head", "neck"];
  const clear = spec.clear ?? 0.008;
  // the head's points (what must stay inside)
  const leaves = leafSet(
    body,
    regions.filter((r) => r !== "neck"),
  );
  const headV: [number, number, number][] = [];
  for (let v = 0; v < body.positions.length / 3; v++)
    if (leaves.has(body.leafOfVertex[v]) && body.positions[3 * v + 1] > y0)
      headV.push([
        body.positions[3 * v],
        body.positions[3 * v + 1],
        body.positions[3 * v + 2],
      ]);
  let scale = 1;
  let piece: FormPiece | null = null;
  let dmin = 0;
  for (let it = 0; it < 6; it++) {
    const form: FormSpec = {
      name: spec.name,
      kind: "armour",
      layer: spec.layer,
      bone: "head",
      axis: { from: [C[0], y0, C[2]], to: [C[0], y1, C[2]] },
      front: "front",
      regions,
      under: 0,
      stations: h.levels.map((l, i) => ({
        at: (ys[i] - y0) / (y1 - y0),
        ring: l.ring.map(([deg, v]) => [
          deg,
          typeof v === "number"
            ? v * scale + (scale - 1) * 0.1
            : { r: v.r * scale },
        ]) as FormNode[],
      })),
      ends: h.ends ?? { from: "return", to: "cap" },
      family: spec.family ?? "form",
      foldMax: spec.foldMax,
    };
    piece = buildForm(body, form);
    const tree = new TriTree({
      positions: piece.positions,
      triangles: piece.triangles,
    });
    dmin = Infinity;
    for (const p of headV)
      dmin = Math.min(dmin, tree.closest(p, 0.3).dist ?? Infinity);
    if (!(dmin < clear)) break;
    scale *= 1 + (clear - dmin + 0.001) / piece.form.R;
  }
  const p = piece!;
  // facts: length (front to back), width, chin point below the chin
  let lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < p.positions.length / 3; v++)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p.positions[3 * v + k]);
      hi[k] = Math.max(hi[k], p.positions[3 * v + k]);
    }
  const W = hi[0] - lo[0],
    L = hi[2] - lo[2],
    H = hi[1] - lo[1];
  const chin = pointOf(body, { landmark: "chin" })[1];
  const drop = chin - lo[1];
  p.reply += `\nhelmet ${spec.name}: ${Math.round(W * 1000)} wide x ${Math.round(L * 1000)} long x ${Math.round(H * 1000)} high mm, length over width ${(L / W).toFixed(2)}, chin point ${Math.round(drop * 1000)} mm below the chin, nearest head point ${(dmin * 1000).toFixed(1)} mm${scale !== 1 ? `, scaled x${scale.toFixed(3)} for ${clear * 1000} mm clearance` : ""}`;
  (p as FormPiece & { helmetFacts?: unknown }).helmetFacts = {
    W,
    L,
    H,
    drop,
    dmin,
    scale,
  };
  void lo;
  void hi;
  return p;
}
