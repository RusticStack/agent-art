// Shaped pieces: a profile body whose section is pillowed instead of flat sides with a bevel.
//   profile { outline, width, swell?, across: { pillow: { edge, reach, steps?, curve? } } }
// - width (or the swell's width at u): the full thickness in the middle of the piece.
// - edge: the thickness at the outline, metres (less than the width); with a swell it scales
//   with the width there, so a thinner part keeps the same share of shaping.
// - reach: how far in from the outline the thickness falls, metres; a number or stations
//   [{ at: <u metres>, reach }] (each outline edge takes the reach at its middle).
// - steps: flat facets across the fall (default 3); curve: "round" (a quarter ellipse, default:
//   it leaves the outline's wall upright and meets the middle level) or "line" (straight).
// The fall is offset rings of the outline (border.ts, wavefront.ts): each ring a flat facet per
// outline edge, mitred at the corners, the rings merging where the body is narrower than twice
// the reach. Faces: the wall keeps the outline's side names, the middle is side_left /
// side_right as on a flat profile (one face, or one per piece where the body is narrow, or flat
// strips where a swell changes the thickness), the facets <id>:pillow_left / pillow_right.

import type { Cad } from "../backends/cad.ts";
import { KernelError, fmt } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import { resolveSection, samples } from "../kernel/exact/section.ts";
import type {
  CircleSpec,
  LoopSpec,
  PlaneName,
  V2,
} from "../kernel/exact/section.ts";
import { addRefLine } from "./refs.ts";
import { buildBorderBody, middleLine } from "./border.ts";

export { triangulate } from "./border.ts";

export interface PillowSpec {
  edge: number;
  reach: number | { at: number; reach: number }[];
  steps?: number;
  curve?: "round" | "line";
}

export const isPillow = (a: unknown): a is { pillow: PillowSpec } =>
  !!a && typeof a === "object" && "pillow" in (a as object);

function bad(id: string, cause: string, retry: string): never {
  throw new KernelError("profile.spec", `profile "${id}": ${cause}`, "", retry);
}

const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const len = (a: V2) => Math.hypot(a[0], a[1]);
const cross2 = (a: V2, b: V2) => a[0] * b[1] - a[1] * b[0];

/** The outline as a counter-clockwise polyline with each edge's side name; arcs in pieces of at most `deg` degrees. */
export function outlinePolyline(
  outline: LoopSpec,
  deg = 12,
): { pts: V2[]; names: string[] } {
  const r = resolveSection({ ...outline, plane: "front" } as never);
  const pts: V2[] = [];
  const names: string[] = [];
  for (const p of r.loops[0]!) {
    let n = 1;
    if (p.kind === "arc") {
      const a0 = Math.atan2(p.a[1] - p.c[1], p.a[0] - p.c[0]);
      const a1 = Math.atan2(p.b[1] - p.c[1], p.b[0] - p.c[0]);
      let sw = Math.abs(a1 - a0);
      if (sw > Math.PI) sw = 2 * Math.PI - sw;
      n = Math.max(2, Math.ceil((sw * 180) / Math.PI / deg));
    } else if (p.kind === "circle") n = Math.ceil(360 / deg);
    const s = samples(p, n);
    for (const q of s.slice(0, -1)) {
      pts.push(q);
      names.push(p.name);
    }
  }
  let area = 0;
  for (let i = 0; i < pts.length; i++)
    area += cross2(pts[i]!, pts[(i + 1) % pts.length]!);
  if (area < 0) {
    // reverse: edge i ran from i to i+1; reversed edges keep their names
    const P = pts.slice().reverse();
    const N = names.slice().reverse();
    // after reversal edge j runs from P[j] to P[j+1], which was edge (n-2-j) mod n
    const n = pts.length;
    const N2 = P.map((_, j) => N[(j + 1) % n]!);
    return { pts: P, names: N2 };
  }
  return { pts, names };
}

export interface PillowShape {
  /** The middle thickness at u (the width, or the swell's width there). */
  widthAt: (u: number) => number;
  /** u range over which the thickness changes (the middle is cut in flat strips there). */
  changes: [number, number] | null;
}

/** Builds the pillowed profile body. */
export function buildPillow(
  cad: Cad,
  id: string,
  spec: {
    outline: LoopSpec;
    plane?: PlaneName;
    width: number;
    centre?: number;
    holes?: (LoopSpec | CircleSpec)[];
    views?: unknown[];
  },
  pillow: PillowSpec,
  shape: PillowShape,
): Part {
  const W = spec.width;
  const fix =
    "give across: { pillow: { edge: 0.018, reach: 0.008, steps: 3 } } (edge: the thickness at the outline, reach: how far in it falls)";
  if (!(
    pillow &&
    typeof pillow.edge === "number" &&
    pillow.edge > 0 &&
    pillow.edge < W
  ))
    bad(
      id,
      `pillow edge ${JSON.stringify(pillow?.edge)} m is not between 0 and the width ${fmt(W)} m.`,
      fix,
    );
  const steps = pillow.steps ?? 3;
  if (!(Number.isInteger(steps) && steps >= 1 && steps <= 8))
    bad(
      id,
      `pillow steps ${JSON.stringify(steps)} is not a whole number from 1 to 8.`,
      fix,
    );
  const curve = pillow.curve ?? "round";
  if (curve !== "round" && curve !== "line")
    bad(id, `pillow curve "${curve}" is not "round" or "line".`, fix);
  const reachSt = Array.isArray(pillow.reach)
    ? [...pillow.reach].sort((a, b) => a.at - b.at)
    : null;
  if (
    reachSt
      ? !reachSt.length ||
        reachSt.some((s) => !(s.reach > 0) || typeof s.at !== "number")
      : !(typeof pillow.reach === "number" && pillow.reach > 0)
  )
    bad(
      id,
      `pillow reach ${JSON.stringify(pillow.reach)} is not a size above 0 or stations [{ at, reach }].`,
      fix,
    );
  if (spec.views?.length)
    bad(
      id,
      "a pillowed profile takes no views.",
      "leave across: { pillow } out to cut the body to other views",
    );
  const reachAt = (u: number): number => {
    if (!reachSt) return pillow.reach as number;
    if (u <= reachSt[0]!.at) return reachSt[0]!.reach;
    const last = reachSt[reachSt.length - 1]!;
    if (u >= last.at) return last.reach;
    let i = 0;
    while (reachSt[i + 1]!.at <= u) i++;
    const a = reachSt[i]!;
    const b = reachSt[i + 1]!;
    const t = (u - a.at) / (b.at - a.at);
    const s = t * t * (3 - 2 * t);
    return a.reach + (b.reach - a.reach) * s;
  };
  const { part, info } = buildBorderBody(cad, id, {
    outline: spec.outline,
    holes: spec.holes,
    plane: spec.plane ?? "left",
    width: W,
    centre: spec.centre ?? 0,
    widthAt: shape.widthAt,
    changes: shape.changes,
    weight: (_, u) => reachAt(u),
    drop: (W - pillow.edge) / 2,
    scaleDrop: true,
    profile: curve === "line" ? "chamfer" : "round",
    facets: steps,
    sides: { plus: true, minus: true },
    word: "pillow",
  });
  // reply: the shape in numbers
  const { pts } = outlinePolyline(spec.outline);
  const Hs = pts.map((p) => shape.widthAt(p[0]));
  const Hmax = Math.max(...Hs);
  const Hmin = Math.min(...Hs);
  const edgeShare = pillow.edge / W;
  let line = `pillow: thickness ${fmt(Hmax)} m${Hmin < Hmax - 1e-6 ? ` to ${fmt(Hmin)} m` : ""} in the middle, ${fmt(edgeShare * Hmax)} m${Hmin < Hmax - 1e-6 ? ` to ${fmt(edgeShare * Hmin)} m` : ""} at the outline; falls over ${fmt(info.wmax)} m${info.wmin < info.wmax - 1e-6 ? ` (least ${fmt(info.wmin)} m)` : ""} in ${steps} ${curve} step(s) of offset rings; ${info.faces} faces, ${info.facetFaces} of them pillow facets; one closed solid. The middle ${info.plusName} is ${info.middle.plus} face(s)`;
  line += middleLine(info);
  addRefLine(part, line);
  return part;
}

export interface RidgeSpec {
  /** The outline sides the ridges stand along, by name, in order (a traced side number or a segment name). */
  side: string | string[];
  count: number;
  /** Across the ridge along the outline, metres. */
  width: number;
  /** How far it stands out of the body, metres. */
  height: number;
  /** How far each ridge runs into the flat sides from the outline: one length, [first, last] (blended), or one per ridge. */
  length: number | number[];
  /** Metres left free at each end of the stretch (default half a pitch). */
  margin?: number;
}

/**
 * Ridges that wrap round a stretch of a profile's outline: each a bar `width` wide that stands
 * `height` out of the body all round its section there (over the outline's side and on along
 * both flat sides), running `length` in from the outline and ending in a round tip. Made as the
 * body grown by `height` (the same statement, outline offset out and width wider) cut to a
 * stadium across the outline at each ridge's place, and joined to the body. Faces:
 * <id>:ridge_top (the outer faces, following the body's own section), <id>:ridge_side (the walls
 * and the round tip).
 */
export function addRidges(
  cad: Cad,
  id: string,
  spec: {
    outline: LoopSpec;
    plane?: PlaneName;
    width: number;
    centre?: number;
    swell?: unknown;
    across?: unknown;
  },
  r: RidgeSpec,
  build: (s: never) => Part,
): Part {
  const fix =
    'give ridges: { side: "front", count: 10, width: 0.004, height: 0.003, length: [0.012, 0.006] }';
  if (!r || typeof r !== "object") bad(id, "ridges must be an object.", fix);
  const sides = Array.isArray(r.side) ? r.side.map(String) : [String(r.side)];
  if (!(Number.isInteger(r.count) && r.count >= 1))
    bad(
      id,
      `ridges count ${JSON.stringify(r.count)} is not a whole number above 0.`,
      fix,
    );
  if (!(r.width > 0 && r.height > 0))
    bad(id, "ridges need width and height above 0.", fix);
  const lens = Array.isArray(r.length) ? r.length : [r.length];
  if (!lens.length || lens.some((x) => !(typeof x === "number" && x > 0)))
    bad(
      id,
      `ridges length ${JSON.stringify(r.length)} is not a size above 0, [first, last] or one per ridge.`,
      fix,
    );
  if (lens.length > 2 && lens.length !== r.count)
    bad(
      id,
      `ridges length has ${lens.length} values for ${r.count} ridges.`,
      "give one length, [first, last], or one per ridge",
    );
  const lengthOf = (k: number) =>
    lens.length === 1
      ? lens[0]!
      : lens.length === 2
        ? lens[0]! + ((lens[1]! - lens[0]!) * k) / Math.max(1, r.count - 1)
        : lens[k]!;
  const { pts, names } = outlinePolyline(spec.outline, 6);
  const n = pts.length;
  // the stretch: the outline's edges with the stated names, in order round the outline
  const on = pts.map((_, i) => sides.includes(names[i]!));
  if (!on.some(Boolean))
    bad(
      id,
      `no outline side is named ${sides.map((s) => `"${s}"`).join(", ")}.`,
      `name sides of the outline: ${[...new Set(names)].slice(0, 16).join(", ")}`,
    );
  let start = on.findIndex((x, i) => x && !on[(i - 1 + n) % n]);
  if (start < 0) start = 0;
  const chain: number[] = [];
  for (let k = 0; k < n && on[(start + k) % n]; k++)
    chain.push((start + k) % n);
  const segLen = chain.map((i) => len(sub(pts[(i + 1) % n]!, pts[i]!)));
  const total = segLen.reduce((a, b) => a + b, 0);
  const pitch = total / r.count;
  const margin = r.margin ?? pitch / 2;
  const span = total - 2 * margin;
  if (span < 0 || (r.count > 1 && span / (r.count - 1) <= r.width * 1.05))
    bad(
      id,
      `${r.count} ridges ${fmt(r.width)} m wide do not fit the ${fmt(total)} m stretch of side ${sides.join(", ")} (margin ${fmt(margin)} m).`,
      `give count at most ${Math.max(1, Math.floor((total - 2 * margin) / (r.width * 1.1)) + 1)}, or a smaller width`,
    );
  const at = (s: number): { q: V2; t: V2 } => {
    let acc = 0;
    for (let k = 0; k < chain.length; k++) {
      const i = chain[k]!;
      if (s <= acc + segLen[k]! || k === chain.length - 1) {
        const a = pts[i]!;
        const b = pts[(i + 1) % n]!;
        const f = Math.min(1, Math.max(0, (s - acc) / segLen[k]!));
        const e = sub(b, a);
        const l = len(e);
        return {
          q: [a[0] + e[0] * f, a[1] + e[1] * f],
          t: [e[0] / l, e[1] / l],
        };
      }
      acc += segLen[k]!;
    }
    return { q: pts[0]!, t: [1, 0] };
  };
  const h = r.height;
  const grownSpec = growSpec(spec, h);
  const body = build(spec as never);
  let grown: Part;
  try {
    grown = build(grownSpec as never);
  } catch (e) {
    body.dispose();
    throw e;
  }
  grown.rename((f) => (f.op === id ? `${id}:ridge_top` : null), {
    merge: true,
  });
  const plane = spec.plane ?? "left";
  const D = spec.width / 2 + 2 * h + 0.01;
  const v0 = body.measure().volume;
  const made: number[] = [];
  try {
    for (let k = 0; k < r.count; k++) {
      const s = r.count === 1 ? total / 2 : margin + (span * k) / (r.count - 1);
      const { q, t } = at(s);
      const m: V2 = [-t[1], t[0]]; // inward of a counter-clockwise outline
      const L = Math.max(lengthOf(k), r.width / 2 + 1e-4);
      const o = 2 * h + 0.002;
      const w2 = r.width / 2;
      const P = (a: number, c: number): V2 => [
        q[0] + m[0] * a + t[0] * c,
        q[1] + m[1] * a + t[1] * c,
      ];
      const loop = {
        start: P(-o, w2),
        segments: [
          { to: P(L - w2, w2) },
          { to: P(L - w2, -w2), through: P(L, 0) },
          { to: P(-o, -w2) },
        ],
        close: true,
      };
      const slab = Part.extrude(cad, {
        id,
        section: { ...loop, plane, at: spec.centre ?? 0 } as never,
        distance: [D, D],
      });
      slab.rename((f) => (f.op === id ? `${id}:ridge_side` : null), {
        merge: true,
      });
      const g = grown.copy();
      try {
        slab.intersect(g);
      } catch (e) {
        slab.dispose();
        throw e;
      }
      const before = body.measure().volume;
      body.join(slab);
      made.push(body.measure().volume - before);
    }
  } catch (e) {
    grown.dispose();
    body.dispose();
    throw e;
  }
  grown.dispose();
  const m = body.measure();
  if (!m.closed || m.solids !== 1)
    throw new KernelError(
      "profile.ridges",
      `profile "${id}": the ridges did not make one closed solid (${m.solids} solids).`,
      "",
      "give a smaller height or fewer ridges",
    );
  const L0 = Math.min(...made.map((_, k) => lengthOf(k)));
  const L1 = Math.max(...made.map((_, k) => lengthOf(k)));
  const faces = body
    .faces({})
    .items.filter((f) => /:ridge_(top|side)/.test(f.base)).length;
  addRefLine(
    body,
    `ridges: ${made.filter((v) => v > 1e-12).length} of ${r.count} ridge(s) ${fmt(r.width)} m wide, ${fmt(h)} m high, ${fmt(pitch)} m pitch along ${fmt(total)} m of side ${sides.join(", ")}, ${fmt(L0)}${L1 > L0 + 1e-9 ? ` to ${fmt(L1)}` : ""} m into the sides with round tips; ${faces} ridge faces; volume +${fmt((m.volume - v0) * 1e6)} cm3`,
  );
  return body;
}

/** The same statement grown by `h`: outline out by h, every width (and pillow edge) 2h wider. */
function growSpec<
  T extends {
    outline: LoopSpec;
    width: number;
    swell?: unknown;
    across?: unknown;
  },
>(spec: T, h: number): T {
  const sw = spec.swell as
    | { at: number; width: number }[]
    | { stations: { at: number; width: number }[] }
    | undefined;
  const wider = (l: { at: number; width: number }[]) =>
    l.map((s) => ({ ...s, width: s.width + 2 * h }));
  const across = isPillow(spec.across)
    ? {
        pillow: {
          ...spec.across.pillow,
          edge: spec.across.pillow.edge + 2 * h,
        },
      }
    : spec.across;
  return {
    ...spec,
    outline: { ...spec.outline, offset: (spec.outline.offset ?? 0) + h },
    width: spec.width + 2 * h,
    ...(sw
      ? {
          swell: Array.isArray(sw)
            ? wider(sw)
            : { ...sw, stations: wider(sw.stations) },
        }
      : {}),
    across,
  };
}
