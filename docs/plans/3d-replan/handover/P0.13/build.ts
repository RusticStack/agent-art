// P0.13 weapon slice: the foregrip section of the compact weapon, written on the CAD backend
// from traced outlines. Trial code, not product code.
//
//   node build.ts <private dir with the trace state files> <out dir> [--round 2]
//
// Writes <out>/foregrip.json (mesh for the look command), <out>/foregrip-parts.json
// (per part: face names, ops, lines of input) and prints one line per part.
//
// Axes (status.md): Y up, muzzle to +Z, the weapon's left side is +X. The side view is the
// `left` view (camera on +X). Picture pixel (px, py) -> z = (PX0 - px) * S, y = (PY0 - py) * S.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import type {
  Cad,
  Frame,
  Outline,
  Segment as CadSegment,
  Vec2,
} from "../../../../../src/core3d/backends/cad.ts";
import { ExactPart } from "../../../../../src/core3d/kernel/exact.ts";
import { fitPath } from "../../../../../src/core3d/ref/fit.ts";

type Pt = [number, number];
type TraceSeg =
  | { kind: "line"; from: Pt; to: Pt }
  | {
      kind: "arc";
      from: Pt;
      to: Pt;
      center: Pt;
      radius: number;
      sweep: number;
    };

// ---------- scale and placement (assumptions, see the note) ----------
export const MM_PER_PX = 0.45; // whole weapon about 1540 px long taken as 700 mm
const S = MM_PER_PX / 1000; // metres per picture pixel
export const PX0 = 320; // picture point placed at z = 0
export const PY0 = 540; // picture point placed at y = 0

const args = process.argv.slice(2);
const dir = args[0];
const out = args[1];
const round = args.includes("--round") ? Number(args[args.indexOf("--round") + 1]) : 1;
if (!dir || !out) {
  console.error("usage: node build.ts <state dir> <out dir> [--round 2]");
  process.exit(1);
}
mkdirSync(out, { recursive: true });

// ---------- depth (across the weapon, X), millimetres ----------
const D = {
  block: 24, // estimate: opening wall seen in the flat four-magazine view at about a third of the opening width
  pad: round >= 2 ? 34 : 32, // pad stands proud of the block on both faces (same view)
  bar: 30,
  bottomPlate: 26,
  rimPocket: round >= 2 ? 1.2 : 2, // lining sits below the block face
  rimChamfer: round >= 2 ? 3.2 : 1.0, // fabric band 6 to 7 px wide
  grooves: 2,
  boltBore: 1.5,
  plate: 2,
};
const mm = (v: number) => v / 1000;

// ---------- outlines from the trace states ----------
type State = {
  outlines: {
    name: string;
    accepted: boolean;
    closed: boolean;
    followed: Pt[] | null;
    segments: TraceSeg[] | null;
  }[];
};
// Fit tolerance (px) for the outlines handed to the CAD library; 0 = the trace's own fit (0.8 px).
const REFIT = Number(process.env.REFIT ?? (round >= 2 ? 1.5 : 1.2));
function stateOutline(file: string, name: string, offset: Pt = [0, 0]): TraceSeg[] {
  const st = JSON.parse(readFileSync(join(dir, file), "utf8")) as State;
  const o = st.outlines.filter((x) => x.name === name && x.accepted).pop();
  if (!o || !o.segments) throw new Error(`no accepted outline ${name} in ${file}`);
  const sh = (p: Pt): Pt => [p[0] + offset[0], p[1] + offset[1]];
  const segs =
    REFIT > 0 && o.followed
      ? (fitPath(o.followed, o.closed, { tol: REFIT }) as unknown as TraceSeg[])
      : o.segments;
  return segs.map((s) =>
    s.kind === "line"
      ? { kind: "line", from: sh(s.from), to: sh(s.to) }
      : { ...s, from: sh(s.from), to: sh(s.to), center: sh(s.center) },
  );
}

// picture px -> frame 2D (metres). Frames are set so that frame u = -z and v = y on the +X side.
const toUV = (p: Pt): Vec2 => [(p[0] - PX0) * S, (PY0 - p[1]) * S];

/** Traced segments -> CAD outline. Segments shorter than `minPx` (fit hooks) are dropped. */
function toCad(segs: TraceSeg[], minPx = 1.6): Outline {
  const keep = segs.filter((s) => Math.hypot(s.to[0] - s.from[0], s.to[1] - s.from[1]) >= minPx);
  const start = keep[0].from;
  const out: CadSegment[] = [];
  let cur: Pt = start;
  keep.forEach((s, i) => {
    const to: Pt = i === keep.length - 1 ? start : s.to;
    if (s.kind === "arc" && Math.abs(s.sweep) > 0.05) {
      // through point: the arc's middle, from its own centre
      const a0 = Math.atan2(s.from[1] - s.center[1], s.from[0] - s.center[0]);
      const am = a0 + s.sweep / 2;
      const through: Pt = [s.center[0] + s.radius * Math.cos(am), s.center[1] + s.radius * Math.sin(am)];
      // drop arcs whose ends moved so far that the three points fold back
      const chord = Math.hypot(to[0] - cur[0], to[1] - cur[1]);
      if (chord > 0.5) out.push({ to: toUV(to), through: toUV(through) });
      else out.push({ to: toUV(to) });
    } else out.push({ to: toUV(to) });
    cur = to;
  });
  return { start: toUV(start), segments: out };
}

/**
 * Round 2: an opening as straight sides with tangent round corners. Sides are the fitted lines
 * of at least `minLen` px (neighbours within 12 degrees merged by a least-squares line through
 * both), corners at their intersections, each rounded with radius `r` px (shrunk to fit).
 */
function roundedPolygon(segs: TraceSeg[], minLen: number, r: number): { outline: Outline; sides: number } {
  type L = { p: Pt; d: Pt; pts: Pt[] };
  const ls: L[] = [];
  for (const s of segs) {
    if (s.kind !== "line") continue;
    const len = Math.hypot(s.to[0] - s.from[0], s.to[1] - s.from[1]);
    if (len < minLen) continue;
    ls.push({ p: s.from, d: [(s.to[0] - s.from[0]) / len, (s.to[1] - s.from[1]) / len], pts: [s.from, s.to] });
  }
  const ang = (a: Pt, b: Pt) => Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1])));
  const fitL = (pts: Pt[]): L => {
    const c: Pt = [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
    let sxx = 0, sxy = 0, syy = 0;
    for (const p of pts) { const x = p[0] - c[0], y = p[1] - c[1]; sxx += x * x; sxy += x * y; syy += y * y; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    let d: Pt = [Math.cos(th), Math.sin(th)];
    const v: Pt = [pts.at(-1)![0] - pts[0][0], pts.at(-1)![1] - pts[0][1]];
    if (d[0] * v[0] + d[1] * v[1] < 0) d = [-d[0], -d[1]];
    return { p: c, d, pts };
  };
  let merged: L[] = [];
  for (const l of ls) {
    const last = merged.at(-1);
    if (last && ang(last.d, l.d) < (12 * Math.PI) / 180) merged[merged.length - 1] = fitL([...last.pts, ...l.pts]);
    else merged.push(l);
  }
  if (merged.length > 2 && ang(merged[0].d, merged.at(-1)!.d) < (12 * Math.PI) / 180) {
    merged[0] = fitL([...merged.at(-1)!.pts, ...merged[0].pts]);
    merged = merged.slice(0, -1);
  }
  const n = merged.length;
  const X = (a: L, b: L): Pt => {
    const den = a.d[0] * b.d[1] - a.d[1] * b.d[0];
    const t = ((b.p[0] - a.p[0]) * b.d[1] - (b.p[1] - a.p[1]) * b.d[0]) / den;
    return [a.p[0] + a.d[0] * t, a.p[1] + a.d[1] * t];
  };
  const corners = merged.map((l, i) => X(l, merged[(i + 1) % n])); // corner i between side i and i+1
  const sideLen = merged.map((_, i) => {
    const a = corners[(i - 1 + n) % n], b = corners[i];
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
  });
  const pieces: { a: Pt; b: Pt; m: Pt }[] = [];
  corners.forEach((c, i) => {
    const d1 = merged[i].d, d2 = merged[(i + 1) % n].d;
    const turn = Math.acos(Math.max(-1, Math.min(1, d1[0] * d2[0] + d1[1] * d2[1])));
    const half = (Math.PI - turn) / 2;
    let rr = r;
    let t = rr / Math.tan(half);
    const tmax = 0.45 * Math.min(sideLen[i], sideLen[(i + 1) % n]);
    if (t > tmax) { t = tmax; rr = t * Math.tan(half); }
    const a: Pt = [c[0] - d1[0] * t, c[1] - d1[1] * t];
    const b: Pt = [c[0] + d2[0] * t, c[1] + d2[1] * t];
    const bis: Pt = [d2[0] - d1[0], d2[1] - d1[1]];
    const bl = Math.hypot(bis[0], bis[1]);
    const dc = rr / Math.sin(half);
    const cen: Pt = [c[0] + (bis[0] / bl) * dc, c[1] + (bis[1] / bl) * dc];
    const mDir: Pt = [c[0] - cen[0], c[1] - cen[1]];
    const ml = Math.hypot(mDir[0], mDir[1]);
    pieces.push({ a, b, m: [cen[0] + (mDir[0] / ml) * rr, cen[1] + (mDir[1] / ml) * rr] });
  });
  const segsOut: CadSegment[] = [];
  pieces.forEach((pc, i) => {
    segsOut.push({ to: toUV(pc.b), through: toUV(pc.m) });
    segsOut.push({ to: toUV(pieces[(i + 1) % n].a) });
  });
  return { outline: { start: toUV(pieces[0].a), segments: segsOut }, sides: n };
}

const poly = (pts: Pt[]): Outline => ({
  start: toUV(pts[0]),
  segments: [...pts.slice(1), pts[0]].map((p) => ({ to: toUV(p) })),
});
const circle = (c: Pt, rPx: number): Outline => ({ circle: { center: toUV(c), radius: rPx * S } });

/** Least-squares circle through the fitted outline's sample points (fastener heads). */
function circleOf(segs: TraceSeg[]): { c: Pt; r: number } {
  const pts: Pt[] = [];
  for (const s of segs) {
    pts.push(s.from);
    if (s.kind === "arc") {
      const a0 = Math.atan2(s.from[1] - s.center[1], s.from[0] - s.center[0]);
      for (let k = 1; k < 8; k++) {
        const a = a0 + (s.sweep * k) / 8;
        pts.push([s.center[0] + s.radius * Math.cos(a), s.center[1] + s.radius * Math.sin(a)]);
      }
    }
  }
  // Kasa fit
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
  for (const [x, y] of pts) {
    const z = x * x + y * y;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z;
  }
  const n = pts.length;
  const A = [
    [sxx, sxy, sx],
    [sxy, syy, sy],
    [sx, sy, n],
  ];
  const b = [sxz, syz, sz];
  const det = (m: number[][]) =>
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const d0 = det(A);
  const col = (i: number) => A.map((row, j) => row.map((v, k) => (k === i ? b[j] : v)));
  const [a1, b1, c1] = [det(col(0)) / d0, det(col(1)) / d0, det(col(2)) / d0];
  const cx = a1 / 2, cy = b1 / 2;
  return { c: [cx, cy], r: Math.sqrt(c1 + cx * cx + cy * cy) };
}

// ---------- frames ----------
// A frame on the plane x = xMm. side +1: normal +X (extrudes towards +X); side -1: normal -X.
// For both, frame y = +Y. With normal +X, xDir = -Z so u = -z (matches toUV); with normal -X,
// xDir = +Z so u = z: a picture outline drawn on a -X frame comes out mirrored in z, which is
// why cuts from the far side use mirrorZ on their outline.
const frameAt = (xMm: number, side: 1 | -1): Frame =>
  side === 1
    ? { origin: [mm(xMm), 0, 0], xDir: [0, 0, -1], normal: [1, 0, 0] }
    : { origin: [mm(xMm), 0, 0], xDir: [0, 0, 1], normal: [-1, 0, 0] };
function mirrorU(o: Outline): Outline {
  if ("circle" in o) return { circle: { center: [-o.circle.center[0], o.circle.center[1]], radius: o.circle.radius } };
  return {
    ...(o.inset !== undefined ? { inset: o.inset } : {}),
    start: [-o.start[0], o.start[1]],
    segments: o.segments.map((s) =>
      "through" in s ? { to: [-s.to[0], s.to[1]], through: [-s.through[0], s.through[1]] } : { to: [-s.to[0], s.to[1]] },
    ),
  };
}

// ---------- the parts ----------
type PartOut = { id: string; part: ExactPart; inputLines: number; notes: string[] };
const parts: PartOut[] = [];
let lines = 0;
const say = (n: number) => (lines += n);

function finish(p: ExactPart, id: string, q: [string, string], size: number, notes: string[]) {
  const r = p.chamfer({ id, edges: { between: q }, distance: mm(size) });
  if (!r.ok) {
    notes.push(`chamfer ${id} ${size} mm refused: ${r.message.slice(0, 200)}`);
    if (r.largestWorking) {
      const r2 = p.chamfer({ id, edges: { between: q }, distance: r.largestWorking * 0.95 });
      notes.push(`  retried at ${(r.largestWorking * 950).toFixed(2)} mm: ${r2.ok ? "ok" : "refused"}`);
    }
  } else notes.push(`chamfer ${id} ${size} mm on ${r.edges} edges`);
}
function finishFillet(p: ExactPart, id: string, q: [string, string], size: number, notes: string[]) {
  const r = p.fillet({ id, edges: { between: q }, radius: mm(size) });
  if (!r.ok) {
    notes.push(`fillet ${id} ${size} mm refused: ${r.message.slice(0, 200)}`);
    if (r.largestWorking) {
      const r2 = p.fillet({ id, edges: { between: q }, radius: r.largestWorking * 0.95 });
      notes.push(`  retried at ${(r.largestWorking * 950).toFixed(2)} mm: ${r2.ok ? "ok" : "refused"}`);
    }
  } else notes.push(`fillet ${id} ${size} mm on ${r.edges} edges`);
}

async function main() {
  const cad: Cad = await loadCad();
  const t0 = performance.now();

  // traced outlines
  const rimOuter = stateOutline("fg.json", "rim-outer");
  const hole = stateOutline("fg.json", "hole");
  const pad = stateOutline("fgc.json", "pad", [133, 452]);
  let block = stateOutline("blk.json", "block", [150, 425]);
  const screwA = circleOf(stateOutline("blk.json", "screwA", [150, 425]));
  const screwB = circleOf(stateOutline("blk.json", "screwB", [150, 425]));

  // Hand correction of the block outline: from (439, 435) to (500, 533) the trace followed the
  // chrome bracket plate, not the block. Replaced by the hidden corner under the plate.
  {
    const i0 = block.findIndex((s) => s.from[0] > 437 && s.from[1] < 440 && s.to[1] > 440);
    const i1 = block.findIndex((s, i) => i > i0 && s.to[0] > 498 && s.to[1] > 530);
    const a = block[i0].from;
    const b = block[i1].to;
    const corner: Pt = [b[0], a[1]];
    block = [
      ...block.slice(0, i0),
      { kind: "line", from: a, to: corner },
      { kind: "line", from: corner, to: b },
      ...block.slice(i1 + 1),
    ];
  }

  // ---- block: extruded across X, centred ----
  {
    const notes: string[] = [];
    const T = D.block;
    const p = ExactPart.extrude(cad, { id: "block", outline: toCad(block), frame: frameAt(-T / 2, 1), depth: mm(T) });
    say(1);
    const bo = toCad(block);
    notes.push(`outline ${"segments" in bo ? bo.segments.length : 0} segments, valid after extrude ${cad.isValid(p.shape)}`);
    // opening: lining pocket of the outer rim outline on both faces, then the hole through
    let rimO = toCad(rimOuter);
    let holeO = toCad(hole);
    if (round >= 2) {
      // Rounded polygons from the fitted lines did not hold (a short side lost, corners far off;
      // kept for the record). Hand correction: the hole's eight sides read off the hole overlay
      // at zoom 8 (corner points on the edge), rounded at 7 px; the rim is the hole grown by 11.5 px.
      const auto = [roundedPolygon(rimOuter, 8, 9).sides, roundedPolygon(hole, 6, 7).sides];
      const hp: Pt[] = [[321, 528], [345, 484], [402, 483], [461, 545], [461, 567], [428, 607], [365, 607], [321, 550]];
      const hs: TraceSeg[] = hp.map((p, i) => ({ kind: "line", from: p, to: hp[(i + 1) % hp.length] }));
      const ho = roundedPolygon(hs, 1, 7);
      holeO = ho.outline;
      rimO = { ...(ho.outline as { start: Vec2; segments: CadSegment[] }), inset: -11.5 * S };
      notes.push(`opening: automatic rounded polygons gave rim ${auto[0]} and hole ${auto[1]} sides; used the hand-read 8-sided hole`);
      // the block runs on under the pad: a web from the pad's back edge to the block's hidden edge
      const web = ExactPart.extrude(cad, { id: "web", outline: poly([[240, 478], [292, 500], [402, 706], [388, 714]]), frame: frameAt(-T / 2, 1), depth: mm(T) });
      parts.push({ id: "web", part: web, inputLines: 0, notes: ["hidden filler between pad and block (no union in cad.ts)"] });
      say(1);
    }
    p.cut({ id: "rimL", outline: mirrorU(rimO), frame: frameAt(T / 2 + 1, -1), depth: mm(1 + D.rimPocket) });
    p.cut({ id: "rimR", outline: rimO, frame: frameAt(-T / 2 - 1, 1), depth: mm(1 + D.rimPocket) });
    p.cut({ id: "hole", outline: holeO, frame: frameAt(-T / 2 - 1, 1), depth: mm(T + 2) });
    say(3);
    // fastener bores (counterbores) on the near face; the far face is not seen in any view
    for (const [id, sc] of [["boreA", screwA], ["boreB", screwB]] as const) {
      p.cut({ id, outline: mirrorU(circle(sc.c, sc.r + 2.2)), frame: frameAt(T / 2 + 1, -1), depth: mm(1 + D.boltBore) });
      say(1);
    }
    // finishes last
    if (process.env.DEBUG_RIM) {
      const walls = [...new Set(p.names().filter((n) => n.startsWith("hole:wall")))];
      for (const w of walls) {
        const r = p.chamfer({ id: "dbg", edges: { between: ["rimL:floor", w] }, distance: mm(1) });
        console.log("dbg", w, r.ok ? "ok" : r.message.slice(0, 120));
        if (r.ok) break;
      }
    }
    finish(p, "rimslopeL", ["rimL:floor", "hole:wall.*"], D.rimChamfer, notes);
    finish(p, "rimslopeR", ["rimR:floor", "hole:wall.*"], D.rimChamfer, notes);
    finish(p, "edge", ["block:cap.*", "block:side.*"], round >= 2 ? 1.0 : 0.8, notes);
    finish(p, "rimlip", ["block:cap.*", "rim*:wall.*"], 0.5, notes);
    say(3);
    parts.push({ id: "block", part: p, inputLines: 0, notes });
  }

  // ---- pad (ribbed front grip), thicker than the block ----
  {
    const notes: string[] = [];
    const T = D.pad;
    const p = ExactPart.extrude(cad, { id: "pad", outline: toCad(pad), frame: frameAt(-T / 2, 1), depth: mm(T) });
    say(1);
    finishFillet(p, "padedge", ["pad:cap.*", "pad:side.*"], round >= 2 ? 3 : 0.6, notes);
    // grooves between the ribs: 13 rib tips measured on the side view (pad-local tips + offset)
    const tip0: Pt = [133 + 100, 452 + 43];
    const step: Pt = [11.2, 17.6]; // pitch along the pad, px (20.9 px = 9.4 mm)
    const d: Pt = [-0.825, 0.565]; // rib direction, towards the front edge
    const n: Pt = [d[1], -d[0]];
    const nRibs = 13;
    const w = round >= 2 ? 11 : 13; // groove width px
    for (let k = 0; k < nRibs - 1 + 1; k++) {
      // groove k lies between rib k and rib k+1 (the last one below the last rib)
      const m: Pt = [tip0[0] + step[0] * (k + 0.5) - d[0] * 8, tip0[1] + step[1] * (k + 0.5) - d[1] * 8];
      const L = 70;
      const a: Pt = [m[0] + (n[0] * w) / 2, m[1] + (n[1] * w) / 2];
      const b: Pt = [m[0] - (n[0] * w) / 2, m[1] - (n[1] * w) / 2];
      const c: Pt = [b[0] + d[0] * L, b[1] + d[1] * L];
      const e: Pt = [a[0] + d[0] * L, a[1] + d[1] * L];
      // rounded inner end: arc from a to b through m - d * w/2
      const thr: Pt = [m[0] - (d[0] * w) / 2, m[1] - (d[1] * w) / 2];
      const o: Outline = {
        start: toUV(a),
        segments: [{ to: toUV(b), through: toUV(thr) }, { to: toUV(c) }, { to: toUV(e) }, { to: toUV(a) }],
      };
      p.cut({ id: `grooveL${k}`, outline: mirrorU(o), frame: frameAt(T / 2 + 1, -1), depth: mm(1 + D.grooves) });
      p.cut({ id: `grooveR${k}`, outline: o, frame: frameAt(-T / 2 - 1, 1), depth: mm(1 + D.grooves) });
    }
    say(3);
    finish(p, "groove", ["groove*:floor", "groove*:wall.*"], 0.4, notes);
    say(1);
    parts.push({ id: "pad", part: p, inputLines: 0, notes });
  }

  // ---- bar above (hand-read straight edges, see the note) ----
  {
    const notes: string[] = [];
    const T = D.bar;
    const p = ExactPart.extrude(cad, {
      id: "bar",
      outline: poly([[150, 366], [505, 366], [505, 436], [150, 436]]),
      frame: frameAt(-T / 2, 1),
      depth: mm(T),
    });
    // long slot ending at px 305 with a sloped end, and the step line under it
    p.cut({ id: "slot", outline: mirrorU(poly([[140, 368], [300, 368], [306, 374], [306, 381], [140, 381]])), frame: frameAt(T / 2 + 1, -1), depth: mm(1 + 3) });
    p.cut({ id: "step", outline: mirrorU(poly([[140, 410], [515, 410], [515, 440], [140, 440]])), frame: frameAt(T / 2 + 1, -1), depth: mm(1 + 0.8) });
    p.cut({ id: "line1", outline: mirrorU(poly([[306, 374.5], [515, 374.5], [515, 376], [306, 376]])), frame: frameAt(T / 2 + 1, -1), depth: mm(1 + 0.6) });
    say(5);
    finish(p, "edge", ["bar:cap.*", "bar:side.*"], 0.8, notes);
    say(1);
    parts.push({ id: "bar", part: p, inputLines: 0, notes });
  }

  // ---- bottom plate (stacked plate under the block, hand-read) ----
  {
    const notes: string[] = [];
    const T = D.bottomPlate;
    const p = ExactPart.extrude(cad, {
      id: "plate",
      outline: poly(round >= 2 ? [[343, 729], [463, 684], [468, 698], [349, 746]] : [[346, 733], [466, 688], [471, 702], [352, 750]]),
      frame: frameAt(-T / 2, 1),
      depth: mm(T),
    });
    p.cut({ id: "lines", outline: mirrorU(poly([[340, 740], [480, 692], [480, 694], [340, 742.5]])), frame: frameAt(T / 2 + 1, -1), depth: mm(1 + 0.5) });
    say(2);
    finish(p, "edge", ["plate:cap.*", "plate:side.*"], 0.5, notes);
    say(1);
    parts.push({ id: "plate", part: p, inputLines: 0, notes });
  }

  // ---- plates on the near face: chrome bracket and pin plate (hand-read) ----
  const X0 = D.block / 2;
  const facePart = (id: string, pts: Pt[] | Outline, h: number, notes: string[]) => {
    const o = Array.isArray(pts) ? poly(pts) : pts;
    const p = ExactPart.extrude(cad, { id, outline: o, frame: frameAt(X0 - 0.2, 1), depth: mm(h + 0.2) });
    return p;
  };
  {
    const notes: string[] = [];
    const br: Pt[] =
      round >= 2
        ? [[438, 452], [452, 440], [497, 440], [500, 528], [478, 528], [440, 476]]
        : [[437, 450], [495, 432], [505, 528], [470, 524]];
    const p = facePart("bracket", br, D.plate, notes);
    p.cut({ id: "boltC", outline: mirrorU(circle([450, 467], 9.5)), frame: frameAt(X0 + D.plate + 1, -1), depth: mm(1 + 0.8) });
    p.cut({ id: "boltD", outline: mirrorU(circle([488, 515], 9.5)), frame: frameAt(X0 + D.plate + 1, -1), depth: mm(1 + 0.8) });
    say(3);
    finish(p, "edge", ["bracket:cap.*", "bracket:side.*"], 0.4, notes);
    parts.push({ id: "bracket", part: p, inputLines: 0, notes });
  }
  {
    const notes: string[] = [];
    // pin plate: the stretch of the block trace that follows it, closed along the block's right edge
    const p = facePart("pinplate", [[499, 591], [458, 639], [455, 654], [463, 673], [500, 673]], 1.5, notes);
    say(1);
    finish(p, "edge", ["pinplate:cap.*", "pinplate:side.*"], 0.4, notes);
    parts.push({ id: "pinplate", part: p, inputLines: 0, notes });
  }

  // ---- fastener heads, each its own solid seated in its bore ----
  const heads: [string, Pt, number, number][] = [
    ["headA", screwA.c, screwA.r, X0 - D.boltBore],
    ["headB", screwB.c, screwB.r, X0 - D.boltBore],
    ["headC", [450, 467], 6.5, X0 + D.plate - 0.8],
    ["headD", [488, 515], 6.5, X0 + D.plate - 0.8],
    ["pin", [480, 647], 4, X0 + 1.5],
  ];
  for (const [id, c, r, x] of heads) {
    const notes: string[] = [];
    const h = id === "pin" ? 1 : 1.8;
    const p = ExactPart.extrude(cad, { id, outline: circle(c, r), frame: frameAt(x, 1), depth: mm(h) });
    if (id !== "pin") p.cut({ id: "socket", outline: mirrorU({ circle: { center: toUV(c), radius: r * 0.42 * S } }), frame: frameAt(x + h + 1, -1), depth: mm(1 + 1) });
    finish(p, "edge", [`${id}:cap.end`, `${id}:side.*`], id === "pin" ? 0.3 : 0.5, notes);
    say(3);
    parts.push({ id, part: p, inputLines: 0, notes });
  }

  // ---- mesh all parts into one look mesh, colour per part ----
  const colour: Record<string, [number, number, number]> = {
    block: [0.55, 0.6, 0.62],
    pad: [0.42, 0.47, 0.5],
    bar: [0.6, 0.62, 0.66],
    plate: [0.75, 0.78, 0.8],
    bracket: [0.88, 0.88, 0.9],
    pinplate: [0.66, 0.7, 0.72],
    pin: [0.95, 0.75, 0.5],
  };
  const positions: number[] = [];
  const indices: number[] = [];
  const faceColors: number[] = [];
  const report: Record<string, unknown> = {};
  for (const { id, part, notes } of parts) {
    const m = cad.mesh(part.shape, 0.00005, 0.2);
    const base = positions.length / 3;
    for (const v of m.positions) positions.push(v);
    for (const i of m.triangles) indices.push(base + i);
    const col = colour[id] ?? [0.85, 0.85, 0.87];
    for (let t = 0; t < m.triangles.length / 3; t++) faceColors.push(...col);
    const names = part.names();
    report[id] = {
      faces: names.length,
      unnamed: part.unnamedCount,
      valid: cad.isValid(part.shape),
      volume_cm3: +(cad.volume(part.shape) * 1e6).toFixed(2),
      ops: part.log.map((l) => `${l.kind} ${l.op} ${l.ms.toFixed(0)}ms faces ${l.faces}`),
      notes,
      names: [...new Set(names.map((n) => n.replace(/\.\d+/g, ".N")))],
    };
    console.log(`${id}: ${names.length} faces, unnamed ${part.unnamedCount}, valid ${cad.isValid(part.shape)}; ${notes.join("; ")}`);
  }
  writeFileSync(join(out, "foregrip.json"), JSON.stringify({ positions, indices, faceColors }));
  writeFileSync(join(out, "foregrip-parts.json"), JSON.stringify({ round, D, MM_PER_PX, statements: lines, report }, null, 1));
  console.log(`built ${parts.length} parts, ${indices.length / 3} triangles, ${lines} statements, ${(performance.now() - t0).toFixed(0)} ms`);
}
await main();
