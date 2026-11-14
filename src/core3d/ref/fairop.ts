// Fair outlines in the reference set: the fair line stored beside its trace (the trace is kept) as
// "<name>.fair" with `fair_of` naming the trace; the trace op `fair`; and the reference set the
// bodies build from, where every traced outline with a fair version stands for that version.
import type { P2 } from "../compare/project.ts";
import { sampleSegments } from "../compare/project.ts";
import { fairOutline, mirrorMismatch, type FairResult } from "./fair.ts";
import type { AssetDoc } from "../doc/index.ts";
import { clampRect, drawFair } from "./draw.ts";
import {
  putOutline,
  refsOf,
  type References,
  type RefOutline,
} from "./refset.ts";
import { viewFrame } from "./views.ts";

export const FAIR_SUFFIX = ".fair";
export const fairName = (name: string) => `${name}${FAIR_SUFFIX}`;

const r1 = (v: number) => Math.round(v * 10) / 10;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The points a trace was made of: segment ends and arc middles (its own spacing, its own noise). */
export function tracePoints(o: RefOutline): P2[] {
  const out: P2[] = [];
  for (const s of o.segments_px) {
    out.push([s[0], s[1]]);
    if (s.length >= 6) out.push([s[4], s[5]]);
  }
  if (!o.closed && o.segments_px.length) {
    const l = o.segments_px[o.segments_px.length - 1];
    out.push([l[2], l[3]]);
  }
  return out;
}

export interface FairCall {
  /** Tolerance, px (default 2: two picture pixels). */
  tol?: number;
  corners?: number;
  at?: P2[];
  angle?: number;
  /** true: about the view's middle line; false: never; default: when the trace is close to its mirror. */
  symmetric?: boolean | number;
  /** The view's middle line, px (default: the picture's world origin). */
  axis?: number;
  /** Names of other outlines on the same picture whose lines ends and corners stay on (default: all, for an open line). */
  touch?: string[];
}

export interface FairStored {
  outline: RefOutline;
  result: FairResult;
  lines: string[];
}

function boundsOf(pts: P2[]): [number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return [x0, y0, x1 - x0, y1 - y0];
}

/** The mirror axis for a closed trace in a view seen square to the middle plane, or undefined. */
function symmetryAxis(
  refs: References,
  o: RefOutline,
  trace: P2[],
  call: FairCall,
  tol: number,
): { axis?: number; why: string } {
  if (!o.closed || call.symmetric === false) return { why: "" };
  if (typeof call.symmetric === "number")
    return {
      axis: call.symmetric,
      why: `about x ${r1(call.symmetric)} px (stated)`,
    };
  const pic = refs.pictures.find((p) => p.name === o.picture);
  if (!pic || !["top", "bottom", "front", "back"].includes(pic.view)) {
    if (call.symmetric === true)
      return {
        why: `not symmetric: picture ${o.picture} is a ${pic?.view ?? "?"} view (the middle plane is not seen square)`,
      };
    return { why: "" };
  }
  let axis: number;
  try {
    axis = call.axis ?? viewFrame(refs, o.picture).origin[0];
  } catch {
    const b = o.bounds_px;
    axis = b[0] + b[2] / 2;
  }
  const b = boundsOf(trace);
  const leftW = axis - b[0];
  const rightW = b[0] + b[2] - axis;
  const straddles = leftW > 0.25 * b[2] && rightW > 0.25 * b[2];
  if (call.symmetric === true) {
    if (!straddles) axis = b[0] + b[2] / 2;
    return {
      axis,
      why: `about x ${r1(axis)} px (${straddles ? "the view's middle line" : "the outline's own middle"}, stated symmetric)`,
    };
  }
  if (!straddles) return { why: "" };
  const mm = mirrorMismatch(trace, axis);
  if (mm <= Math.max(3 * tol, 0.01 * b[2]))
    return {
      axis,
      why: `about the view's middle line x ${r1(axis)} px (the trace lies ${r1(mm)} px from its mirror; "symmetric": false keeps both sides)`,
    };
  return { why: "" };
}

/** Fair one accepted outline of the reference set (not stored). */
export function fairOf(
  refs: References,
  name: string,
  call: FairCall = {},
  picture?: string,
): FairStored {
  const o = refs.outlines.find(
    (x) => x.name === name && !x.fair_of && (!picture || x.picture === picture),
  );
  if (!o)
    throw new Error(
      `no traced outline "${name}"${picture ? ` on ${picture}` : ""}`,
    );
  const tol = call.tol ?? 2;
  const trace = tracePoints(o);
  const sym = symmetryAxis(refs, o, trace, call, tol);
  const touch =
    o.closed && !call.touch
      ? []
      : refs.outlines
          .filter(
            (x) =>
              x.picture === o.picture &&
              x.name !== o.name &&
              x.fair_of !== o.name &&
              (!call.touch ||
                call.touch.includes(x.name) ||
                call.touch.includes(x.fair_of ?? "")),
          )
          // a fair version stands for its trace
          .filter(
            (x) =>
              x.fair_of ||
              !refs.outlines.some(
                (y) => y.fair_of === x.name && y.picture === x.picture,
              ),
          )
          .map((x) => ({
            name: x.fair_of ?? x.name,
            pts: sampleSegments(x.segments_px, 1) as P2[],
          }));
  const res = fairOutline(trace, o.closed, {
    tol,
    ...(call.corners !== undefined ? { corners: call.corners } : {}),
    ...(call.at ? { at: call.at } : {}),
    ...(call.angle !== undefined ? { angle: call.angle } : {}),
    ...(sym.axis !== undefined ? { axis: sym.axis } : {}),
    touch,
  });
  const pic = refs.pictures.find((p) => p.name === o.picture);
  const mpp = pic?.scale?.metres_per_px;
  const m = (px: number) => (mpp ? ` (${r3(px * mpp)} m)` : "");
  const fo: RefOutline = {
    name: fairName(o.name),
    picture: o.picture,
    closed: o.closed,
    made_by: "fit",
    source: `fair of ${o.name}`,
    simplify_px: 0,
    segments_px: res.segments_px.map((s) =>
      s.map((v) => Math.round(v * 100) / 100),
    ),
    bounds_px: boundsOf(res.samples),
    fair_of: o.name,
    fair: {
      tol_px: tol,
      corners_px: res.corners.map((c) => [r1(c[0]), r1(c[1])]),
      pieces: res.pieces,
      dist_px: {
        max: r1(res.dist.max),
        median: r1(res.dist.median),
        at: [Math.round(res.dist.at[0]), Math.round(res.dist.at[1])],
      },
      ...(res.axis !== undefined ? { axis_px: r1(res.axis) } : {}),
    },
  };
  const kinds = res.spans.reduce(
    (a, s) =>
      s.kind === "line"
        ? { ...a, line: a.line + 1 }
        : { ...a, curve: a.curve + 1 },
    { line: 0, curve: 0 },
  );
  const lines = [
    `${o.name}: fair, ${res.corners.length} corners, ${res.pieces} pieces (${kinds.line} straight runs, ${kinds.curve} curves); from the trace largest ${r1(res.dist.max)} px${m(res.dist.max)} at [${Math.round(res.dist.at[0])}, ${Math.round(res.dist.at[1])}], median ${r1(res.dist.median)} px${m(res.dist.median)}; tolerance ${tol} px${m(tol)}`,
    `corners (px): ${res.corners.map((c, k) => `C${k + 1} [${Math.round(c[0])}, ${Math.round(c[1])}]`).join(", ") || "none (one smooth line)"}`,
  ];
  if (sym.why) lines.push(`symmetric ${sym.why}`);
  for (const s of res.snapped) lines.push(`kept on another outline: ${s}`);
  if (res.over.length)
    lines.push(
      `warning: ${res.over.length} stretch(es) stay over the tolerance with the most pieces: add a corner there ({"move"|"add"|"remove"} by number) or raise tol`,
    );
  return { outline: fo, result: res, lines };
}

/** Corner list after moves, additions and removals by number (1-based). */
export function editCorners(
  corners: P2[],
  edit: { move?: Record<string, P2>; add?: P2[]; remove?: number[] },
): P2[] {
  let out = corners.map((c) => [c[0], c[1]] as P2);
  for (const [k, p] of Object.entries(edit.move ?? {})) {
    const i = Number(k) - 1;
    if (!(i >= 0 && i < out.length))
      throw new Error(`no corner C${k} (there are ${out.length})`);
    out[i] = [p[0], p[1]];
  }
  const drop = new Set((edit.remove ?? []).map((n) => n - 1));
  for (const i of drop)
    if (!(i >= 0 && i < out.length))
      throw new Error(`no corner C${i + 1} (there are ${out.length})`);
  out = out.filter((_, i) => !drop.has(i));
  for (const p of edit.add ?? []) out.push([p[0], p[1]]);
  return out;
}

/**
 * The reference set the bodies build from: every traced outline with a stored fair version stands
 * for that version (same name, the fair lines). `auto`: an outline without one is faired with the
 * defaults first. Returns the outlines used and their distances.
 */
export function fairRefs(
  refs: References,
  opts: { auto?: boolean } = {},
): {
  refs: References;
  used: { name: string; picture: string; fair: RefOutline }[];
} {
  const used: { name: string; picture: string; fair: RefOutline }[] = [];
  const outlines = refs.outlines.map((o) => {
    if (o.fair_of) return o;
    let f = refs.outlines.find(
      (x) => x.fair_of === o.name && x.picture === o.picture,
    );
    if (!f && opts.auto) {
      try {
        f = fairOf(refs, o.name, {}, o.picture).outline;
      } catch {
        f = undefined;
      }
    }
    if (!f) return o;
    used.push({ name: o.name, picture: o.picture, fair: f });
    return {
      ...o,
      segments_px: f.segments_px,
      bounds_px: f.bounds_px,
      fair: f.fair,
    };
  });
  return { refs: { ...refs, outlines }, used };
}

export interface FairOpDeps {
  loadDoc: () => AssetDoc;
  saveDoc: (d: AssetDoc) => void;
  /** The picture file of a picture name (the reference set's file, else the open picture). */
  pictureFile: (name: string) => string;
  out: (kind: string) => string;
}

/**
 * Trace op `fair`:
 * {"op":"fair","outline":"top_pod"} | {..,"tol":2,"corners":5,"symmetric":true,"angle":20}
 * {"op":"fair","outline":"top_pod","move":{"3":[x,y]},"add":[[x,y]],"remove":[2]}  (corners by number, refaired)
 * {"op":"fair","all":true}  (every traced outline without a fair version)
 */
export async function fairOp(
  call: Record<string, unknown>,
  deps: FairOpDeps,
): Promise<Record<string, unknown>> {
  let doc = deps.loadDoc();
  const refs = refsOf(doc);
  const names: string[] = call.all
    ? refs.outlines
        .filter(
          (o) => !o.fair_of && !refs.outlines.some((f) => f.fair_of === o.name),
        )
        .map((o) => o.name)
    : [String(call.outline ?? "")];
  if (!names[0] && !call.all)
    throw new Error(
      'fair needs outline: {"op":"fair","outline":"<accepted outline>"} (or "all": true)',
    );
  const lines: string[] = [];
  const pictures: string[] = [];
  for (const name of names) {
    const cur = refsOf(doc);
    const o = cur.outlines.find((x) => x.name === name && !x.fair_of);
    if (!o)
      throw new Error(
        `no traced outline "${name}"; fair one of ${cur.outlines
          .filter((x) => !x.fair_of)
          .map((x) => x.name)
          .slice(0, 8)
          .join(", ")}`,
      );
    const fc: FairCall = {};
    if (typeof call.tol === "number") fc.tol = call.tol;
    if (typeof call.corners === "number") fc.corners = call.corners;
    if (typeof call.angle === "number") fc.angle = call.angle;
    if (
      typeof call.symmetric === "boolean" ||
      typeof call.symmetric === "number"
    )
      fc.symmetric = call.symmetric;
    if (Array.isArray(call.touch)) fc.touch = call.touch as string[];
    if (call.move || call.add || call.remove) {
      const prev = cur.outlines.find(
        (x) => x.fair_of === name && x.picture === o.picture,
      );
      if (!prev?.fair)
        throw new Error(
          `"${name}" has no fair version yet: {"op":"fair","outline":"${name}"} first, then move, add or remove corners by number`,
        );
      fc.at = editCorners(prev.fair.corners_px, {
        move: call.move as Record<string, P2> | undefined,
        add: call.add as P2[] | undefined,
        remove: call.remove as number[] | undefined,
      });
      if (prev.fair.axis_px !== undefined && fc.symmetric === undefined)
        fc.symmetric = false;
      if (fc.tol === undefined) fc.tol = prev.fair.tol_px;
    }
    const r = fairOf(cur, name, fc, o.picture);
    doc = putOutline(doc, r.outline).doc;
    lines.push(...r.lines);
    if (!call.all || names.length <= 12) {
      const pad = 30;
      const b = boundsOf(r.result.samples);
      const size = cur.pictures.find((x) => x.name === o.picture)?.size_px ?? [
        1e5, 1e5,
      ];
      const rect = clampRect(
        { x: b[0] - pad, y: b[1] - pad, w: b[2] + 2 * pad, h: b[3] + 2 * pad },
        size[0],
        size[1],
      );
      const zoom = Math.max(1, Math.min(6, 1400 / Math.max(rect.w, rect.h)));
      const file = deps.out(`fair-${name}`);
      try {
        await drawFair(
          deps.pictureFile(o.picture),
          rect,
          zoom,
          sampleSegments(o.segments_px, 1) as P2[],
          r.result.samples,
          o.closed,
          r.result.corners,
          r.result.dist.at,
          file,
        );
        pictures.push(file);
      } catch (e) {
        lines.push(`(no picture drawn: ${(e as Error).message})`);
      }
    }
  }
  deps.saveDoc(doc);
  return {
    ok: true,
    lines,
    stored: names.map((n) => fairName(n)),
    ...(pictures.length ? { pictures } : {}),
    next: `Open the picture: the fair line (cyan) over the trace (orange dashes), corners numbered. A corner that cuts a real feature: {"op":"fair","outline":"${names[0]}","move":{"<n>":[x,y]}} (or "add":[[x,y]], "remove":[n]). Bodies now build on the fair line; "fair": false on a body keeps the trace.`,
  };
}

/** One line for a body's reply: the fair outlines it was built from. */
export function fairUsedLine(
  used: { name: string; fair: RefOutline }[],
  names: string[],
  mpp?: (picture: string) => number | undefined,
): string | null {
  const mine = used.filter((u) => names.includes(u.name));
  if (!mine.length) return null;
  return `fair outlines used (the traces kept; "fair": false builds on the traces): ${mine
    .map((u) => {
      const f = u.fair.fair!;
      const k = mpp?.(u.fair.picture);
      return `${u.name} ${f.corners_px.length} corners, ${f.pieces} pieces, largest ${f.dist_px.max} px${k ? ` (${r3(f.dist_px.max * k)} m)` : ""} from the trace`;
    })
    .join("; ")}`;
}
