// Surface detail on a face: a field of small cuts in an outline (grip texture), a padded rim
// round a framed opening, a narrow groove along a line across faces (a panel line). Each is
// one recipe step on input 0 and is built from the feature and pattern kinds, so it works on
// any face, with symmetry and pieces like they do.
//
// - texture_cut { face, outline, at?, cell: "diamond" | "hex" | "stipple" | "bars", pitch,
//   depth, margin?, max? }: cells `pitch` apart inside the outline (less `margin` at its
//   border). Up to `max` cells (default TEXTURE_MAX) they are cut as real geometry; above it
//   the outline is cut 0.05 mm deep and its floor named `<id>:texture` (a region for a normal
//   map later), and the reply says so.
// - padded_rim { opening: "<framed step id>", round? }: the frame of a framed opening rounded
//   over its top: faces `<id>:pad`.
// - panel_line { on: [faces], points: [[x, y, z], ...], width, depth }: a groove along the
//   open line through the points; each straight piece is cut on the first listed face that
//   holds it.

import type { Cad, Vec3 } from "../backends/cad.ts";
import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { KernelError, fmt } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import type { Relation } from "../place/index.ts";
import { applyFeature } from "./features.ts";
import type { OutlineSpec } from "./features.ts";
import {
  bounds2,
  insidePoly,
  outlinePoints,
  outlinePrims,
} from "./features-outline.ts";
import { applyPattern } from "./patterns.ts";
import { addRefLine } from "./refs.ts";
import { checking, hasPrint } from "./check-mode.ts";

export const TEXTURE_MAX = 300;
/** A diamond cell's half sizes along u and v, as shares of the pitch. */
const DIAMOND = [0.42, 0.3] as const;
const CELLS = ["diamond", "hex", "stipple", "bars"] as const;
type Cell = (typeof CELLS)[number];

export interface TextureSpec {
  face: string;
  outline: OutlineSpec;
  at?: Relation[];
  cell: Cell;
  pitch: number;
  depth: number;
  margin?: number;
  max?: number;
  turn?: number;
  one_side?: boolean;
  /** Openings inside the outline the cells keep out of (a ring ref gives its opening). */
  holes?: OutlineSpec[];
  /** The outline is a band round an opening (set by a ref with ring: true). */
  ring?: boolean;
}

function bad(cause: string, where: string, retry: string): never {
  throw new KernelError("detail.spec", cause, where, retry);
}

/** The cut of one cell: a diamond, a hexagon, a round dimple or a bar, `pitch` across. */
function cellOutline(cell: Cell, pitch: number): OutlineSpec {
  // a diamond: corners on the u and v axes, longer along u, rows half a pitch apart
  if (cell === "diamond") {
    const a = pitch * DIAMOND[0];
    const b = pitch * DIAMOND[1];
    return {
      loop: {
        start: [a, 0],
        segments: [{ to: [0, b] }, { to: [-a, 0] }, { to: [0, -b] }],
        close: true,
      },
    };
  }
  if (cell === "hex") return { polygon: 6, size: pitch * 0.8 };
  if (cell === "stipple") return { circle: pitch * 0.45 };
  return { rect: [pitch * 0.4, pitch * 2.2] };
}

export function applyTexture(
  cad: Cad,
  body: Part,
  id: string,
  s: TextureSpec,
): string {
  const label = `texture_cut "${id}"`;
  if (!CELLS.includes(s.cell))
    bad(
      `${label}: cell "${s.cell}" is not a cell.`,
      "",
      `use ${CELLS.join(", ")}`,
    );
  if (!(s.pitch > 0) || !(s.depth > 0))
    bad(
      `${label}: pitch and depth must be above 0.`,
      "",
      "give pitch: 0.0015, depth: 0.0003",
    );
  const poly = outlinePoints(outlinePrims(s.outline));
  const holes = (s.holes ?? []).map((h) => outlinePoints(outlinePrims(h)));
  const b = bounds2(poly);
  const margin = s.margin ?? s.pitch / 2;
  const max = s.max ?? TEXTURE_MAX;
  const pu = s.pitch;
  const pv =
    s.cell === "bars"
      ? s.pitch * 3
      : s.cell === "hex"
        ? s.pitch * 0.866
        : s.cell === "diamond"
          ? s.pitch / 2
          : s.pitch;
  const stagger = s.cell !== "bars";
  // how far a cell's cut reaches from its centre along u and v
  const half =
    s.cell === "bars"
      ? [pu * 0.2, pv * 0.37]
      : s.cell === "diamond"
        ? [pu * DIAMOND[0], pu * DIAMOND[1]]
        : s.cell === "hex"
          ? [pu * 0.4, pu * 0.4]
          : [pu * 0.45, pu * 0.45];
  // as many cells as fit inside the margin on every side, the grid centred, so the margin is
  // the same on opposite sides (to within a pitch)
  const fit = (size: number, h: number, p: number) =>
    Math.max(1, Math.floor((size - 2 * margin - 2 * h + 1e-9) / p) + 1);
  const cols = fit(b.size[0], half[0], pu);
  const rows = fit(b.size[1], half[1], pv);
  // cells whose cut leaves the outline (less the margin) are dropped
  const reach = [half[0] + margin, half[1] + margin];
  const cx = (b.min[0] + b.max[0]) / 2;
  const cy = (b.min[1] + b.max[1]) / 2;
  const turn = ((s.turn ?? 0) * Math.PI) / 180;
  const points: [number, number, number][] = [];
  let dropped = 0;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      // staggered rows hold one cell fewer, shifted half a pitch, so both ends stay inside
      const odd = stagger && r % 2 === 1;
      if (odd && c === cols - 1 && cols > 1) continue;
      const u = cx + (c - (cols - 1) / 2) * pu + (odd ? pu / 2 : 0);
      const v = cy + (r - (rows - 1) / 2) * pv;
      const ok = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
        [0, 1],
        [0, -1],
        [1, 0],
        [-1, 0],
      ].every(([du, dv]) => {
        const q: [number, number] = [u + du! * reach[0]!, v + dv! * reach[1]!];
        return insidePoly(poly, q) && !holes.some((h) => insidePoly(h, q));
      });
      if (!ok) {
        dropped++;
        continue;
      }
      // placed by points (offsets from the outline's place), turned with the outline
      const x = u - cx;
      const y = v - cy;
      points.push([
        x * Math.cos(turn) - y * Math.sin(turn),
        x * Math.sin(turn) + y * Math.cos(turn),
        s.turn ?? 0,
      ]);
    }
  const n = points.length;
  if (!n)
    bad(
      `${label}: no ${s.cell} cell of ${fmt(s.pitch)} m fits the outline with a ${fmt(margin)} m margin.`,
      `outline ${fmt(b.size[0])} x ${fmt(b.size[1])} m`,
      "give a smaller pitch or margin",
    );
  if (n > max) {
    // above the limit: the outline as a shallow region kept for a normal map
    applyFeature(cad, body, id, "pocket", {
      face: s.face,
      outline: s.outline,
      depth: 0.00005,
      ...(s.at ? { at: s.at } : {}),
      ...(s.turn ? { turn: s.turn } : {}),
      ...(s.one_side ? { one_side: true } : {}),
      ...(s.ring ? { ring: true } : {}),
      allow_overlap: true,
    });
    body.rename(
      (f) =>
        f.op === id && /^floor/.test(f.role)
          ? `${id}:texture${f.role.slice(5)}`
          : null,
      { merge: true },
    );
    body.fine.set(id, "texture");
    const line = `texture_cut ${id}: ${n} ${s.cell} cells (pitch ${fmt(s.pitch)} m, ${fmt(s.depth)} m deep) are over the ${max} cut as geometry; the outline is kept as region "${id}:texture" (cut 0.00005 m deep) for a normal map later`;
    addRefLine(body, line);
    return line;
  }
  applyPattern(cad, body, id, {
    on: s.face,
    feature: {
      kind: "pocket",
      outline: cellOutline(s.cell, s.pitch),
      depth: s.depth,
    },
    layout: { type: "points", points },
    ...(s.at ? { at: s.at } : {}),
    clip: true,
    allow_overlap: true,
    ...(s.one_side ? { one_side: true } : {}),
  });
  // fine detail: a finish leaves the cells' edges out by default
  body.fine.set(id, "texture");
  const line = `texture_cut ${id}: ${n} ${s.cell} cells cut as geometry (pitch ${fmt(s.pitch)} m, ${fmt(s.depth)} m deep, margin ${fmt(margin)} m on every side; ${dropped} dropped at the outline, whole cells only; at most ${max} are cut, more are kept as a region)`;
  addRefLine(body, line);
  return line;
}

export function applyPaddedRim(
  _cad: Cad,
  body: Part,
  id: string,
  s: { opening: string; round?: number },
): string {
  const label = `padded_rim "${id}"`;
  const rim = `${s.opening}:rim`;
  const rimFaces = body
    .names()
    .filter(
      (n) => n === rim || n.startsWith(`${rim}.`) || n.startsWith(`${rim}#`),
    );
  // check mode places the frame but does not cut it: the round waits for the build
  if (!rimFaces.length && checking() && hasPrint(s.opening)) {
    const line = `padded_rim ${id}: checked: "${s.opening}" is a frame check mode placed but did not cut; its top is rounded in the build`;
    addRefLine(body, line);
    return line;
  }
  if (!rimFaces.length)
    bad(
      `${label}: "${s.opening}" has no frame (faces ${rim}...).`,
      "",
      'give opening: the id of a framed step (kind "framed" with rim)',
    );
  // the edges of the frame's top: where the rim meets its outer and inner slopes
  const top = new RegExp(
    `^${s.opening}:rim(\\.left|\\.right|\\.far)?(#\\d+)?$`,
  );
  const tops = body.names().filter((n) => top.test(n));
  const edges = body
    .edges({ faces: tops })
    .items.filter(
      (e) =>
        e.faces.some((f) => top.test(f)) &&
        e.faces.some(
          (f) => f.startsWith(`${rim}.out`) || f.startsWith(`${rim}.in`),
        ),
    );
  if (!edges.length)
    bad(
      `${label}: the frame's top has no edges to round.`,
      rim,
      "check the framed step",
    );
  const width = Math.min(...edges.map((e) => e.length)) / 2;
  let size = s.round ?? 0.0015;
  for (let k = 0; k < 6; k++) {
    if (
      body.finishSet(
        "fillet",
        id,
        edges.map((e) => ({ edge: e.name, size: Math.min(size, width) })),
      )
    )
      break;
    size /= 2;
    if (k === 5 || size < 1e-4)
      bad(
        `${label}: the library refused a round of the frame down to ${fmt(size * 2)} m.`,
        rim,
        "give the framed step a wider and taller rim",
      );
  }
  body.rename((f) => (f.op === id ? `${id}:pad` : null), { merge: true });
  const line = `padded_rim ${id}: the frame of "${s.opening}" rounded ${fmt(size)} m over its top (${edges.length} edges), faces "${id}:pad"`;
  addRefLine(body, line);
  return line;
}

export function applyPanelLine(
  cad: Cad,
  body: Part,
  id: string,
  s: {
    on: string[];
    points: Vec3[];
    width: number;
    depth: number;
    one_side?: boolean;
  },
): string {
  const label = `panel_line "${id}"`;
  if (!Array.isArray(s.points) || s.points.length < 2)
    bad(
      `${label}: needs two or more points.`,
      "",
      "give points: [[x, y, z], [x, y, z]]",
    );
  if (!Array.isArray(s.on) || !s.on.length)
    bad(`${label}: no faces.`, "", 'give on: ["body:side_left"]');
  const done: string[] = [];
  const missed: string[] = [];
  for (let i = 0; i + 1 < s.points.length; i++) {
    const a0 = s.points[i]!;
    const b = s.points[i + 1]!;
    const len0 = Math.hypot(b[0] - a0[0], b[1] - a0[1], b[2] - a0[2]);
    // a piece after the first starts just clear of the groove before it (a cut cannot sit on
    // an earlier cut's walls; the slot reaches half its width past its ends): 0.05 of the width
    // is left between them at the corner
    const skip = i > 0 ? Math.min(1.05 * s.width, len0 / 2) : 0;
    const a: Vec3 = a0.map((v, k) => v + ((b[k]! - v) * skip) / len0) as Vec3;
    const len = len0 - skip;
    const mid: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    let ok = false;
    let why = "";
    for (const face of s.on) {
      try {
        // the slot runs along the segment: its turn on the face from the face's across axis
        applyFeature(cad, body, `${id}.${i}`, "pocket", {
          face,
          outline: { slot: [len + s.width, s.width] },
          depth: s.depth,
          at: [{ rel: "offset_from", point: mid, by: [0, 0] } as Relation],
          turn: turnOn(body, face, a, b),
          allow_overlap: true,
          ...(s.one_side ? { one_side: true } : {}),
        });
        done.push(`${i}:${face}`);
        ok = true;
        break;
      } catch (e) {
        // the next face
        why = (e as Error).message.split(" Where:")[0]!;
      }
    }
    if (!ok)
      missed.push(
        `piece ${i} (${a0.map(fmt).join(", ")} to ${b.map(fmt).join(", ")} m: ${why})`,
      );
  }
  if (!done.length)
    bad(
      `${label}: no piece of the line lies on the faces given.`,
      missed.join("; "),
      "give points on those faces (metres), or other faces",
    );
  const line = `panel_line ${id}: ${done.length} piece(s) cut ${fmt(s.width)} m wide, ${fmt(s.depth)} m deep${missed.length ? `; not on any face given: ${missed.join("; ")}` : ""}`;
  addRefLine(body, line);
  return line;
}

/** Degrees from a face's across axis to the segment a-b seen on the face (its frame by name). */
function turnOn(body: Part, face: string, a: Vec3, b: Vec3): number {
  let f;
  try {
    f = body.frameOn(face);
  } catch {
    // a side in pieces: a flat piece gives the frame (the pieces of one side are parallel; a
    // piece the library keeps as a ruled surface is not flat to it)
    const pieces = body.faces({}).items.filter((x) => x.base === face);
    const piece = pieces.find((x) => x.planar) ?? pieces[0];
    if (!piece) return 0;
    f = body.frameOn(piece.name);
  }
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const x = f.xDir;
  const n = f.normal;
  const y: Vec3 = [
    n[1] * x[2] - n[2] * x[1],
    n[2] * x[0] - n[0] * x[2],
    n[0] * x[1] - n[1] * x[0],
  ];
  const du = d[0] * x[0] + d[1] * x[1] + d[2] * x[2];
  const dv = d[0] * y[0] + d[1] * y[1] + d[2] * y[2];
  return (Math.atan2(dv, du) * 180) / Math.PI;
}

/** The surface-detail kinds for a document evaluator. */
export function surfaceDetailKinds(cad: Cad) {
  const one =
    (kind: string, fn: (p: Part, id: string, params: never) => string) =>
    (a: EvalArgs<Part>): EvalOutput<Part> => {
      const src = a.inputs[0]?.value;
      if (!(src instanceof Part))
        bad(
          `${kind} "${a.op.id}" needs input 0 to be an exact body.`,
          `inputs ${JSON.stringify(a.op.inputs)}`,
          'give inputs: ["<body step>"]',
        );
      const p = src.copy();
      try {
        fn(p, a.op.id, a.params as never);
      } catch (e) {
        p.dispose();
        throw e;
      }
      return { value: p, names: [...new Set(p.names())] };
    };
  return {
    texture_cut: one("texture_cut", (p, id, s) => applyTexture(cad, p, id, s)),
    padded_rim: one("padded_rim", (p, id, s) => applyPaddedRim(cad, p, id, s)),
    panel_line: one("panel_line", (p, id, s) => applyPanelLine(cad, p, id, s)),
  };
}

export const SURFACE_DETAIL_HELP = [
  `texture_cut: a field of small cuts in an outline. { face: "frame:side_left", outline: { rounded: [0.017, 0.045, 0.003] }, cell: "diamond", pitch: 0.0015, depth: 0.0003 } (cell diamond, hex, stipple or bars; margin default half the pitch; at most ${TEXTURE_MAX} cells are cut, more are kept as region <id>:texture for a normal map later).`,
  'padded_rim: the frame of a framed opening rounded over its top. { opening: "guard", round: 0.0012 }; faces <id>:pad.',
  'panel_line: a narrow groove along a line across faces. { on: ["shroud:side_left", "shroud:chamfer_2_left"], points: [[0.017, 0.05, 0.1], [0.017, 0.05, 0.02]], width: 0.0006, depth: 0.0004 }.',
  "plate, boss or panel with label: true: the top face is <id>:label, a region kept for lettering (the lettering itself is a later phase).",
].join("\n");
