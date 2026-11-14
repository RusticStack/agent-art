// Stored outlines in metres. A stored outline is lines and arcs in picture pixels; its corners
// (the start of each side, and the last end of an open outline) are its points, numbered from 0.
// `listOutline` gives them in metres in the craft's axes for the outline's view (front: x, y; left:
// z, y; top: x, z), each with its number, simplified within a tolerance, limited to a count and
// optionally to a box in metres. `restateOutline` moves, deletes or inserts points by number in
// metres, or replaces the stretch between two numbers; the reply gives the change in area and the
// largest move; the first stored version is kept on the outline and `restore` puts it back.
// `sectionByRegion` proposes a designed section's numbers from the part of a front or rear outline
// inside a box or span, and says which points it used (the planform's own proposal takes the whole
// outline's envelope; this hands on numbers to state).
// Axes: metres, Y up, the asset faces +Z, its left is +X.
import type { AssetDoc } from "../doc/index.ts";
import { viewAxes } from "../compare/form.ts";
import { sampleSegments, type P2 } from "../compare/project.ts";
import {
  addOutline,
  putOutline,
  refsOf,
  segsFromPx,
  setViewFacts,
  type RefOutline,
} from "./refset.ts";
import { findOutline, largestOutline, viewFrame } from "./views.ts";
import { proposeParams, type DesignParams } from "../soft/designed.ts";

export class OutlineMetresError extends Error {
  readonly retry: string;
  constructor(message: string, retry: string) {
    super(message);
    this.name = "OutlineMetresError";
    this.retry = retry;
  }
}

type Stored = RefOutline & {
  restated_from?: {
    segments_px: number[][];
    bounds_px: [number, number, number, number];
    simplify_px: number;
    made_by: RefOutline["made_by"];
  };
};

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r4 = (v: number) => Math.round(v * 10000) / 10000;

function frameFor(doc: AssetDoc, o: RefOutline, origin_px?: P2) {
  const refs = refsOf(doc);
  const f = viewFrame(refs, o.picture, origin_px ? { origin_px } : {});
  return { f, ax: viewAxes(f) };
}

/** The outline's corners in px, and per side its arc's middle point (null: a line). */
function cornersOf(o: RefOutline): { pts: P2[]; mids: (P2 | null)[] } {
  const s = o.segments_px;
  const pts: P2[] = s.map((v) => [v[0], v[1]]);
  if (!o.closed && s.length) {
    const l = s[s.length - 1];
    pts.push([l[2], l[3]]);
  }
  return { pts, mids: s.map((v) => (v.length >= 6 ? [v[4], v[5]] : null)) };
}

function outlineIn(doc: AssetDoc, name: string, picture?: string): Stored {
  try {
    return findOutline(refsOf(doc), name, picture) as Stored;
  } catch (e) {
    throw new OutlineMetresError(
      (e as Error).message.replace(/ Fix: .*/, ""),
      (e as Error).message.replace(/.* Fix: /, ""),
    );
  }
}

const boxOf = (b: unknown): [number, number, number, number] | null => {
  if (b === undefined) return null;
  const v = b as number[];
  if (!Array.isArray(v) || v.length !== 4 || !v.every(Number.isFinite))
    throw new OutlineMetresError(
      "box must be [a0, b0, a1, b1] in metres, in the view's two axes",
      '"box":[3.5, -1.5, 5.2, 0.5]',
    );
  return [
    Math.min(v[0], v[2]),
    Math.min(v[1], v[3]),
    Math.max(v[0], v[2]),
    Math.max(v[1], v[3]),
  ];
};

const inBox = (p: P2, b: [number, number, number, number] | null) =>
  !b || (p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3]);

function segDist(p: P2, a: P2, b: P2): number {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const L = ex * ex + ey * ey || 1;
  const t = Math.max(
    0,
    Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / L),
  );
  return Math.hypot(p[0] - a[0] - t * ex, p[1] - a[1] - t * ey);
}

/** Indices kept after removing points within `tol` of the line through their kept neighbours. */
function simplifyIdx(pts: P2[], closed: boolean, tol: number): number[] {
  const keep = pts.map((_, i) => i);
  if (tol <= 0) return keep;
  for (;;) {
    let best = -1;
    let bd = Infinity;
    const n = keep.length;
    if (n <= (closed ? 3 : 2)) break;
    for (let k = closed ? 0 : 1; k < (closed ? n : n - 1); k++) {
      const a = pts[keep[(k - 1 + n) % n]];
      const b = pts[keep[(k + 1) % n]];
      const d = segDist(pts[keep[k]], a, b);
      if (d < bd) ((bd = d), (best = k));
    }
    if (best < 0 || bd > tol) break;
    keep.splice(best, 1);
  }
  return keep;
}

/**
 * The outline's points in metres in the view's axes, each with its number.
 * Call: { outline, picture?, limit? (default 40), simplify? (metres, default 0), box? [a0,b0,a1,b1] }.
 */
export function listOutline(
  doc: AssetDoc,
  call: Record<string, unknown>,
): Record<string, unknown> {
  const name = String(call.outline ?? "");
  if (!name)
    throw new OutlineMetresError(
      "outline: give the stored outline's name",
      '{"op":"outline_points","outline":"front_all","box":[3.5,-1.5,5.2,0.5]}',
    );
  const o = outlineIn(doc, name, call.picture as string | undefined);
  const { f, ax } = frameFor(doc, o, call.origin_px as P2 | undefined);
  const limit = Math.max(3, Number(call.limit ?? 40));
  const box = boxOf(call.box);
  const { pts } = cornersOf(o);
  const m = pts.map((p) => ax.fromPx(p));
  let tol = Math.max(0, Number(call.simplify ?? 0));
  let keep = simplifyIdx(m, o.closed, tol);
  let shown = keep.filter((i) => inBox(m[i], box));
  let raised = false;
  while (shown.length > limit) {
    tol = tol > 0 ? tol * 1.5 : f.mpp;
    raised = true;
    keep = simplifyIdx(m, o.closed, tol);
    shown = keep.filter((i) => inBox(m[i], box));
  }
  const inside = m.filter((p) => inBox(p, box)).length;
  return {
    ok: true,
    outline: o.name,
    picture: o.picture,
    view: f.view,
    axes: ax.names,
    points_total: m.length,
    ...(box ? { in_box: inside } : {}),
    shown: shown.length,
    simplify_m: r4(tol),
    ...(raised
      ? {
          note: `simplified at ${r4(tol)} m to show at most ${limit} points; "limit" or a smaller "box" shows more`,
        }
      : {}),
    origin: `${f.originFrom} at px [${f.origin.map((v) => Math.round(v * 10) / 10).join(", ")}]`,
    points: shown.map((i) => [i, r3(m[i][0]), r3(m[i][1])]),
    next: `points are [number, ${ax.names[0]}, ${ax.names[1]}] in metres; restate by number: {"op":"restate","outline":"${o.name}","move":{"${shown[0] ?? 0}":[${ax.names[0]}, ${ax.names[1]}]}}`,
  };
}

/** Area (shoelace, metres) and sampled points (metres) of a px outline. */
function measureOf(
  segs: number[][],
  ax: ReturnType<typeof viewAxes>,
  step: number,
): { area: number; pts: P2[] } {
  const pts = sampleSegments(segs, step).map((p) => ax.fromPx(p));
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return { area: Math.abs(a / 2), pts };
}

function nearest(p: P2, poly: P2[], closed: boolean): number {
  let d = Infinity;
  const n = poly.length;
  for (let i = 0; i < (closed ? n : n - 1); i++)
    d = Math.min(d, segDist(p, poly[i], poly[(i + 1) % n]));
  return d;
}

const asM = (v: unknown, what: string): P2 => {
  const a = v as number[];
  if (!Array.isArray(a) || a.length !== 2 || !a.every(Number.isFinite))
    throw new OutlineMetresError(
      `${what} must be a point [a, b] in metres in the view's axes`,
      '"move":{"5":[4.1, -0.35]}',
    );
  return [a[0], a[1]];
};

/**
 * Change a stored outline by point numbers in metres. Call: { outline, picture?, move?: {"n": [a, b]},
 * delete?: [n], insert?: [{ after: n, at: [a, b] }], replace?: { from: n, to: n, points: [[a, b]] } }
 * or { outline, restore: true }. Numbers are those of `listOutline` before this call.
 */
export function restateOutline(
  doc: AssetDoc,
  call: Record<string, unknown>,
): { doc: AssetDoc; reply: Record<string, unknown> } {
  const name = String(call.outline ?? "");
  const o = outlineIn(doc, name, call.picture as string | undefined);
  const { f, ax } = frameFor(doc, o, call.origin_px as P2 | undefined);
  const before = measureOf(o.segments_px, ax, 1);
  let d = doc;
  const notes: string[] = [];
  // a picture whose origin comes from this outline's bounds keeps that origin
  const refs = refsOf(d);
  const pic = refs.pictures.find((p) => p.name === o.picture);
  const big = largestOutline(refs, o.picture);
  if (pic && !pic.origin_px && !call.origin_px && big?.name === o.name) {
    d = setViewFacts(d, o.picture, { origin_px: f.origin }).doc;
    notes.push(
      `the picture's origin came from this outline's bounds; now stated at px [${f.origin.map((v) => Math.round(v * 10) / 10).join(", ")}] so the other outlines do not move`,
    );
  }
  let segs: number[][];
  let made: RefOutline["made_by"];
  let simp: number;
  let changed = "";
  let straight = 0;
  if (call.restore) {
    if (!o.restated_from)
      throw new OutlineMetresError(
        `outline ${o.name} was never restated; nothing to restore`,
        `{"op":"outline_points","outline":"${o.name}"}`,
      );
    segs = o.restated_from.segments_px;
    made = o.restated_from.made_by;
    simp = o.restated_from.simplify_px;
    changed = "restored the stored original";
  } else {
    const { pts, mids } = cornersOf(o);
    const n = pts.length;
    const idx = (v: unknown, what: string) => {
      const i = Number(v);
      if (!(Number.isInteger(i) && i >= 0 && i < n))
        throw new OutlineMetresError(
          `${what}: point ${String(v)} is not a number 0 to ${n - 1} of ${o.name}`,
          `{"op":"outline_points","outline":"${o.name}"} lists the numbers`,
        );
      return i;
    };
    const moved = new Map<number, P2>();
    const gone = new Set<number>();
    const after = new Map<number, P2[]>();
    const what: string[] = [];
    for (const [k, v] of Object.entries((call.move as object) ?? {})) {
      moved.set(idx(k, "move"), ax.toPx(asM(v, `move ${k}`)));
    }
    if (moved.size) what.push(`${moved.size} moved`);
    for (const v of (call.delete as unknown[]) ?? [])
      gone.add(idx(v, "delete"));
    if (gone.size) what.push(`${gone.size} deleted`);
    let ins = 0;
    for (const e of (call.insert as { after: unknown; at: unknown }[]) ?? []) {
      const i = idx(e.after, "insert after");
      const l = after.get(i) ?? [];
      l.push(ax.toPx(asM(e.at, "insert at")));
      after.set(i, l);
      ins++;
    }
    if (ins) what.push(`${ins} inserted`);
    const rep = call.replace as
      { from: unknown; to: unknown; points: unknown[] } | undefined;
    if (rep) {
      const a = idx(rep.from, "replace from");
      const b = idx(rep.to, "replace to");
      if (!o.closed && b <= a)
        throw new OutlineMetresError(
          `replace: on an open outline "to" (${b}) must come after "from" (${a})`,
          `{"op":"restate","outline":"${o.name}","replace":{"from":${Math.min(a, b)},"to":${Math.max(a, b)},"points":[[a,b],...]}}`,
        );
      let k = (a + 1) % n;
      let c = 0;
      while (k !== b) {
        gone.add(k);
        k = (k + 1) % n;
        c++;
      }
      const l = after.get(a) ?? [];
      l.push(
        ...(rep.points ?? []).map((p, i) =>
          ax.toPx(asM(p, `replace point ${i}`)),
        ),
      );
      after.set(a, l);
      what.push(
        `${c} between ${a} and ${b} replaced by ${(rep.points ?? []).length}`,
      );
    }
    if (!what.length)
      throw new OutlineMetresError(
        "nothing to change",
        `{"op":"restate","outline":"${o.name}","move":{"3":[a,b]}} or "delete":[n], "insert":[{"after":n,"at":[a,b]}], "replace":{"from":n,"to":m,"points":[[a,b],...]}, "restore":true`,
      );
    // the new corners, each with whether it is an original unchanged one
    const out: { p: P2; orig: number }[] = [];
    for (let i = 0; i < n; i++) {
      if (!gone.has(i))
        out.push({ p: moved.get(i) ?? pts[i], orig: moved.has(i) ? -1 : i });
      for (const q of after.get(i) ?? []) out.push({ p: q, orig: -1 });
    }
    if (out.length < (o.closed ? 3 : 2))
      throw new OutlineMetresError(
        `only ${out.length} points would be left`,
        "delete fewer points, or move them instead",
      );
    segs = [];
    const m = out.length;
    for (let k = 0; k < (o.closed ? m : m - 1); k++) {
      const a = out[k];
      const b = out[(k + 1) % m];
      const s = [a.p[0], a.p[1], b.p[0], b.p[1]];
      // an arc stays only where both its ends are the same original neighbours
      const arcOk =
        a.orig >= 0 &&
        b.orig >= 0 &&
        b.orig === (a.orig + 1) % n &&
        a.orig < mids.length &&
        mids[a.orig];
      if (arcOk) s.push(mids[a.orig]![0], mids[a.orig]![1]);
      else if (a.orig >= 0 && a.orig < mids.length && mids[a.orig]) straight++;
      segs.push(s.map((v) => Math.round(v * 100) / 100));
    }
    made = "agent";
    simp = o.simplify_px;
    changed = what.join(", ");
  }
  const r = addOutline(d, {
    name: o.name,
    picture: o.picture,
    closed: o.closed,
    made_by: made,
    simplify_px: simp,
    segments: segsFromPx(segs),
  });
  const fresh = r.outline as Stored;
  const keep: Stored = {
    ...o,
    segments_px: fresh.segments_px,
    bounds_px: fresh.bounds_px,
    made_by: made,
    simplify_px: simp,
  };
  if (fresh.loop) keep.loop = fresh.loop;
  if (fresh.size_m) keep.size_m = fresh.size_m;
  if (call.restore) delete keep.restated_from;
  else
    keep.restated_from = o.restated_from ?? {
      segments_px: o.segments_px,
      bounds_px: o.bounds_px,
      simplify_px: o.simplify_px,
      made_by: o.made_by,
    };
  d = putOutline(r.result.doc, keep).doc;
  const after = measureOf(keep.segments_px, ax, 1);
  let worst = 0;
  let at: P2 = after.pts[0] ?? [0, 0];
  for (const p of before.pts) {
    const e = nearest(p, after.pts, o.closed);
    if (e > worst) ((worst = e), (at = p));
  }
  for (const p of after.pts) {
    const e = nearest(p, before.pts, o.closed);
    if (e > worst) ((worst = e), (at = p));
  }
  if (straight)
    notes.push(
      `${straight} arc side(s) next to a changed point became straight lines`,
    );
  if (refsOf(d).outlines.some((x) => x.name === `${o.name}.fair`))
    notes.push(
      `${o.name}.fair exists and the bodies build on it: restate ${o.name}.fair too, or fair again: {"op":"fair","outline":"${o.name}"}`,
    );
  const dA = after.area - before.area;
  return {
    doc: d,
    reply: {
      ok: true,
      outline: o.name,
      view: f.view,
      axes: ax.names,
      changed,
      ...(o.closed
        ? {
            area_m2: {
              before: r4(before.area),
              after: r4(after.area),
              change: r4(dA),
            },
            area_change_pct:
              before.area > 0 ? Math.round((dA / before.area) * 1000) / 10 : 0,
          }
        : {}),
      largest_move_m: r3(worst),
      largest_move_at: [r3(at[0]), r3(at[1])],
      points: keep.segments_px.length + (o.closed ? 0 : 1),
      ...(notes.length ? { notes } : {}),
      kept: call.restore
        ? "the original is back; no restated copy kept"
        : `the original (${keep.restated_from!.segments_px.length} sides) is kept: {"op":"restate","outline":"${o.name}","restore":true} puts it back`,
      next: `{"op":"outline_points","outline":"${o.name}"} lists the new numbers (they changed where points were added or deleted)`,
    },
  };
}

/**
 * A designed section's numbers from the part of a front or rear outline inside a box (metres, the
 * view's axes) or a span [x0, x1]: the upper and lower line at 25 places from the span's middle out,
 * as the planform measures its section. Call: { outline, picture?, span? | box?, name?, held numbers }.
 */
export function sectionByRegion(
  doc: AssetDoc,
  call: Record<string, unknown>,
): Record<string, unknown> {
  const name = String(call.outline ?? "");
  const o = outlineIn(doc, name, call.picture as string | undefined);
  const { f, ax } = frameFor(doc, o, call.origin_px as P2 | undefined);
  if (ax.names[0] !== "x" || ax.names[1] !== "y")
    throw new OutlineMetresError(
      `${o.name} is on a ${f.view} picture; a section needs a front or rear outline (x across, y up)`,
      `{"op":"section","outline":"<front outline>","box":[x0,y0,x1,y1]}`,
    );
  const box = boxOf(call.box);
  const span = call.span as number[] | undefined;
  if (
    !box &&
    !(Array.isArray(span) && span.length === 2 && span.every(Number.isFinite))
  )
    throw new OutlineMetresError(
      "give the region: a box [x0, y0, x1, y1] or a span [x0, x1] in metres",
      `{"op":"section","outline":"${o.name}","box":[3.5,-1.5,5.2,0.5],"name":"pod"}`,
    );
  const x0 = box ? box[0] : Math.min(span![0], span![1]);
  const x1 = box ? box[2] : Math.max(span![0], span![1]);
  const y0 = box ? box[1] : -Infinity;
  const y1 = box ? box[3] : Infinity;
  const poly = sampleSegments(o.segments_px, 0.5).map((p) => ax.fromPx(p));
  const n = poly.length;
  // crossings of a vertical line with the outline, inside the box's height
  const cross = (x: number): number[] => {
    const ys: number[] = [];
    for (let i = 0; i < (o.closed ? n : n - 1); i++) {
      const a = poly[i];
      const b = poly[(i + 1) % n];
      if (a[0] <= x !== b[0] <= x) {
        const y = a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
        ys.push(y);
      }
    }
    return ys;
  };
  const xc = (x0 + x1) / 2;
  const w = Math.max(0.01, (x1 - x0) / 2);
  const env = (x: number): { t: number; b: number } | null => {
    const all = cross(x);
    const ys = all.filter((y) => y >= y0 && y <= y1);
    if (ys.length < 2 || ys.length % 2) return null;
    // the box's top or bottom must not cut through the outline here (a fin above the pod)
    const inside = (y: number) => all.filter((v) => v > y).length % 2 === 1;
    if (Number.isFinite(y1) && inside(y1)) return null;
    if (Number.isFinite(y0) && inside(y0)) return null;
    return { t: Math.max(...ys), b: Math.min(...ys) };
  };
  // the middle's section (or the nearest place to it the box does not cut, a fin on the middle)
  let c = env(xc);
  for (let k = 1; !c && k <= 12; k++)
    c = env(xc + (k / 24) * w) ?? env(xc - (k / 24) * w);
  if (!c)
    throw new OutlineMetresError(
      `${o.name} has no section at x ${r3(xc)} m inside the region`,
      `{"op":"outline_points","outline":"${o.name}","box":[${r3(x0)},-5,${r3(x1)},5]} to see where it lies`,
    );
  const H = c.t - c.b;
  const up: [number, number][] = [];
  const lo: [number, number][] = [];
  let skipped = 0;
  for (let k = 0; k <= 24; k++) {
    const u = k / 24;
    const v = env(xc + u * w * 0.999);
    if (!v) {
      skipped++;
      continue;
    }
    up.push([u, (v.t - c.b) / H]);
    lo.push([u, (v.b - c.b) / H]);
  }
  const held: Partial<DesignParams> = {};
  for (const k of [
    "shoulder",
    "top",
    "belly",
    "n",
    "n_bottom",
    "side",
  ] as const)
    if (call[k] !== undefined) held[k] = Number(call[k]);
  const fit = proposeParams([...up, ...lo.reverse()], held, w / H);
  const p = fit.params;
  // the stored points used: corners inside the region
  const { pts } = cornersOf(o);
  const used = pts
    .map((q, i) => [i, ax.fromPx(q)] as const)
    .filter(([, q]) => q[0] >= x0 && q[0] <= x1 && q[1] >= y0 && q[1] <= y1)
    .map(([i]) => i);
  const sname = String(call.name ?? "section");
  const stated = {
    name: sname,
    span: [r3(x0), r3(x1)],
    shoulder: r3(p.shoulder),
    top: r3(p.top),
    belly: r3(p.belly),
    n: r3(p.n),
    n_bottom: r3(p.n_bottom),
    side: r3(p.side),
  };
  return {
    ok: true,
    outline: o.name,
    region: box
      ? `box x ${r3(x0)} to ${r3(x1)}, y ${r3(y0)} to ${r3(y1)} m`
      : `span x ${r3(x0)} to ${r3(x1)} m (all heights)`,
    section: `${r3(2 * w)} x ${r3(H)} m at x ${r3(xc)} (y ${r3(c.b)} to ${r3(c.t)})`,
    used: `${used.length} of ${pts.length} points of ${o.name} lie in the region${used.length ? ` (numbers ${compactRuns(used)})` : ""}; ${25 - skipped} of 25 places across the half span read${skipped ? `, ${skipped} skipped (the outline leaves the box there)` : ""}`,
    proposed: stated,
    match_m: { median: r3(fit.median * H), largest: r3(fit.max * H) },
    flat_top_m: r3(2 * p.top * w),
    top_corner_m: r3((1 - p.top) * w),
    next: `state it on the planform: "sections":[${JSON.stringify(stated)}] (stated numbers, no "ref"); correct any number by hand first`,
  };
}

/** "3-7, 9, 12-15" from sorted numbers. */
function compactRuns(v: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < v.length;) {
    let j = i;
    while (j + 1 < v.length && v[j + 1] === v[j] + 1) j++;
    out.push(j > i ? `${v[i]}-${v[j]}` : `${v[i]}`);
    i = j + 1;
  }
  return out.join(", ");
}
