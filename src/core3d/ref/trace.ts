// Tracing command: outlines of the parts of a reference picture, accepted by looking at an
// overlay, stored on the asset document as references, sections and parts ledger entries.
//   node src/core3d/ref/trace.ts <state.json> '<json>'      (or @call.json for the JSON)
// JSON in, one line of JSON out, pictures written next to the state file.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { basename, dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decode, size, type Raster, type Rect } from "../backends/picture.ts";
import { gradientAt, type Gradient } from "./edges.ts";
import {
  buildRibbon,
  candidates,
  clockwise,
  follow,
  orderCandidates,
  pathDistance,
  usedSides,
  type Pt,
  type Ribbon,
  type Candidate,
  type Followed,
} from "./contour.ts";
import { fitPath, residuals, type Segment } from "./fit.ts";
import { edgeNoise, lineToEdge, toleranceFor } from "./measure.ts";
import {
  fitCircleTo,
  fitEllipseTo,
  fitRegularTo,
  shapeSegments,
  type ShapeFit,
} from "./shapes.ts";
import { simplifySegments } from "./simplify.ts";
import {
  maskFromPng,
  maskFromPolygon,
  maskGradient,
  type Mask,
} from "./mask.ts";
import {
  addOutline,
  addPicture,
  checkView,
  listReferences,
  refsOf,
  setScale,
  segsFromPx,
} from "./refset.ts";
import { createDoc, validate, type AssetDoc } from "../doc/index.ts";
import {
  drawCrop,
  drawCandidates,
  drawOverlay,
  clampRect,
  boundsOf,
  COLOURS,
} from "./draw.ts";

export const HELP = `trace: outline the parts of a reference picture; each accepted outline goes on the asset document
(references, a section loop in metres once the picture has a scale, and a parts ledger entry).
All coordinates are the picture's own pixels (x right, y down), whatever the crop or zoom.
Call: node trace.ts <state.json> '<json>'   (or @file.json). One JSON line comes back. Open every picture it names.

Usual outline, three calls:
 {"op":"start","picture":"<path>","view":"left","name":"grip","points":[[x,y],...],"closed":true}
      rough points in order along ONE edge, at corners and along curves, within about 8 px of it
      (3 to 20 points; "radius" up to 20 when they are further). closed:false for an open line.
      "picture" and "view" only on the first start of a picture. Returns numbered contours near your points.
 {"op":"choose","contour":2}        follow contour 2; fit lines and arcs (a circle or ellipse when it fits); overlay
 {"op":"accept"}                    store it; then start the next part
Contour numbers, open or closed: 1 is the leftmost seen from your direction of travel (P0 to P1 to ...), then to the right.
Dashed lines are bridges: no edge was seen there. Orange rings mark where the line jumps from one contour to another.

Fixes after choose:
 {"op":"choose","contour":1,"from":3,"to":5}   use contour 1 only between points P3 and P5
 {"op":"move","point":3,"to":[x,y]}            put P3 on the edge you mean; the stretches next to it take the contour through it
 {"op":"add","after":3,"at":[x,y]} / {"op":"remove","point":3}
 {"op":"choose","shape":"circle"|"ellipse"|"lines"} or {"op":"choose","shape":"polygon","sides":8,"corner":3}
 {"op":"show","zoom":8}                        overlay again, closer
Other ops:
 {"op":"crop","rect":[x,y,w,h],"zoom":4}       gridded crop to read rough points off (after a first start or open)
 {"op":"open","picture":"<path>","view":"top","kind":"drawn","mirrored":false}   a picture without starting (kind photo, drawn or sheet)
 {"op":"scale","from":[x,y],"to":[x,y],"metres":0.12}   one known length on this picture: sizes and section loops in metres
 {"op":"mask","png":"<path>"} or {"op":"mask","polygon":[[x,y],...]}   a mask's border as one more contour
 {"op":"list"}                                  pictures, outlines and the parts ledger
Views: front, back, left, right, top, bottom, "az:el" in degrees (for example "30:15"), or "perspective".

Rules: the picture decides, not the numbers. Accept only when the line in the overlay sits on the edge you meant
along its whole length.`;

type Outline = {
  name: string;
  closed: boolean;
  points: Pt[];
  radius: number;
  /** Contour number per side (1-based, in the current numbering). */
  choice: number[] | null;
  /** Contour source per side, to keep a mask choice across renumbering. */
  followed: Pt[] | null;
  segments: Segment[] | null;
  shape: ShapeFit | null;
  /** "auto": a round shape replaces the lines when it fits; "lines": never; a shape name: always. */
  shapeMode: string;
  sides?: number;
  corner?: number;
  madeBy: "agent" | "mask" | "fit";
  /** Contour per stretch chosen as the one nearest the rough points (kept after moves). */
  nearest?: boolean;
  accepted: boolean;
};

type State = {
  picture: string;
  pictureName: string;
  width: number;
  height: number;
  view: string;
  mirrored: boolean;
  kind: "photo" | "drawn" | "sheet";
  doc: string;
  mask: { png?: string; polygon?: Pt[] } | null;
  outlines: Outline[];
  current: number;
  seq: number;
};

type Reply = Record<string, unknown>;

/** An error whose reply names what to change and the call that would work. */
class Fail extends Error {
  next: string;
  constructor(message: string, next: string) {
    super(message);
    this.next = next;
  }
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r1 = (v: number) => Math.round(v * 10) / 10;
const pt1 = (p: Pt): Pt => [r1(p[0]), r1(p[1])];

const cache = new Map<string, Raster>();
async function picture(st: State): Promise<Raster> {
  let r = cache.get(st.picture);
  if (!r) {
    r = await decode(st.picture);
    cache.set(st.picture, r);
  }
  return r;
}

function subRaster(r: Raster, rect: Rect): Raster {
  const c = r.channels;
  const data = new Uint8Array(rect.w * rect.h * c);
  for (let y = 0; y < rect.h; y++) {
    const src = ((rect.y + y) * r.width + rect.x) * c;
    data.set(r.data.subarray(src, src + rect.w * c), y * rect.w * c);
  }
  return { width: rect.w, height: rect.h, channels: c, data };
}

const maskCache = new Map<string, Mask>();
function maskOfState(st: State): Mask | null {
  if (!st.mask) return null;
  const key = JSON.stringify(st.mask) + st.picture;
  let m = maskCache.get(key);
  if (!m) {
    m = st.mask.png
      ? maskFromPng(st.mask.png, st.width, st.height)
      : maskFromPolygon(st.mask.polygon ?? [], st.width, st.height);
    maskCache.set(key, m);
  }
  return m;
}

type Work = { R: Ribbon; cs: Candidate[]; maskR?: Ribbon; G: Gradient };

/** Ribbon, candidates (picture edges and, when a mask is set, its border), in picture pixels. */
async function work(st: State, o: Outline): Promise<Work> {
  const full = await picture(st);
  const win = clampRect(
    boundsOf(o.points, o.radius + 14),
    full.width,
    full.height,
  );
  const G = gradientAt(subRaster(full, win), win.x, win.y);
  const R = buildRibbon(G, o.points, o.closed, o.radius);
  const cs = candidates(R);
  const m = maskOfState(st);
  let maskR: Ribbon | undefined;
  if (m) {
    maskR = buildRibbon(maskGradient(m, win), o.points, o.closed, o.radius);
    const mc = candidates(maskR).sort((a, b) => b.coverage - a.coverage)[0];
    if (mc) {
      mc.source = "mask";
      cs.push(mc);
      orderCandidates(cs);
    }
  }
  return { R, cs, maskR, G };
}

function autoZoom(rect: Rect, maxPx = 1400): number {
  return Math.max(1, Math.min(8, Math.floor(maxPx / Math.max(rect.w, rect.h))));
}

function outPath(stateFile: string, st: State, kind: string): string {
  st.seq += 1;
  const dir = join(
    dirname(stateFile),
    `trace-out-${basename(stateFile, ".json")}`,
  );
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return join(dir, `${String(st.seq).padStart(3, "0")}-${kind}.png`);
}

function numberingNote(o: Outline): string {
  if (!o.closed)
    return "1 is the leftmost seen from your direction of travel, then to the right.";
  return clockwise(o.points)
    ? "1 is the leftmost seen from your direction of travel; your points run clockwise, so 1 is the outermost."
    : "1 is the leftmost seen from your direction of travel; your points run anticlockwise, so 1 is the innermost.";
}

/**
 * Contour per side nearest an earlier followed path. On a `touched` side, the contour nearest the
 * moved point (at the side's start or end; "line": nearest the rough line as a whole).
 */
function rechoose(
  w: Work,
  o: Outline,
  touched: Map<number, "start" | "end" | "line">,
): number[] {
  const { R, cs } = w;
  const argmin = (v: number[]) => v.reduce((b, x, i) => (x < v[b] ? i : b), 0);
  return R.sides.map((S, s) => {
    const toOld: number[] = [];
    const toPoint: number[] = [];
    const toLine: number[] = [];
    const end = touched.get(s);
    cs.forEach((c) => {
      const off = c.offsets[s];
      const seen = c.seen[s];
      toOld.push(Infinity);
      toPoint.push(Infinity);
      toLine.push(Infinity);
      if (!off || !seen) return;
      const ds: number[] = [];
      const ts: number[] = [];
      const side: Pt[] = [];
      for (let i = 0; i < off.length; i++)
        if (seen[i] && S.t[i] >= 0 && S.t[i] <= S.length) {
          ds.push(off[i]);
          ts.push(S.t[i]);
          if (i % 2 === 0)
            side.push([
              S.pts[i][0] + S.normal[0] * off[i],
              S.pts[i][1] + S.normal[1] * off[i],
            ]);
        }
      if (!ds.length) return;
      const k = toOld.length - 1;
      if (o.followed) toOld[k] = pathDistance(side, o.followed);
      const sorted = ds.slice().sort((a, b) => a - b);
      toLine[k] = Math.abs(sorted[sorted.length >> 1]);
      // offsets seen within 6 px of the moved point
      const near = ds.filter((_, q) =>
        end === "start" ? ts[q] <= 6 : ts[q] >= S.length - 6,
      );
      if (near.length) toPoint[k] = Math.min(...near.map(Math.abs));
    });
    if (!o.followed || end === "line") return argmin(toLine) + 1;
    const keep = argmin(toOld);
    if (end !== "start" && end !== "end") return keep + 1;
    // a moved point switches its stretch only when it is clearly nearer another contour
    const pt = argmin(toPoint);
    return toPoint[keep] - toPoint[pt] > 1.5 ? pt + 1 : keep + 1;
  });
}

function stretchText(o: Outline, choice: number[], used: number[]): string {
  const parts: string[] = [];
  let start = used[0];
  for (let k = 1; k <= used.length; k++) {
    const s = used[k];
    if (k === used.length || choice[s] !== choice[start]) {
      const endPt = (used[k - 1] + 1) % o.points.length;
      parts.push(`${choice[start]} on P${start} to P${endPt}`);
      start = s;
    }
  }
  return parts.length === 1 ? String(choice[used[0]]) : parts.join(", ");
}

async function followAndFit(
  stateFile: string,
  st: State,
  o: Outline,
  w: Work,
  zoom?: number,
): Promise<Reply> {
  const choice = o.choice as number[];
  const per = w.R.sides.map(
    (_, s) => w.cs[Math.min(w.cs.length, Math.max(1, choice[s])) - 1],
  );
  const f: Followed = follow(w.R, per, 1.5, w.maskR);
  const noise = edgeNoise(f.pts, o.closed);
  const tol = toleranceFor(noise);
  let segs = fitPath(f.pts, o.closed, { tol });
  o.shape = null;
  // a round or regular shape, when asked or (auto) when it fits about as well as the lines
  // shapes are fitted to the stretches where the edge was seen, never to bridges
  const seenPts = f.pts.filter((_, i) => f.seen[i]);
  const fitPts = seenPts.length >= 12 ? seenPts : f.pts;
  if (o.closed && o.shapeMode !== "lines") {
    let fit: ShapeFit | null = null;
    if (o.shapeMode === "circle") fit = fitCircleTo(fitPts);
    else if (o.shapeMode === "ellipse") fit = fitEllipseTo(fitPts);
    else if (o.shapeMode === "polygon")
      fit = fitRegularTo(fitPts, o.sides ?? 6, o.corner);
    else if (segs.length >= 2) {
      const c = fitCircleTo(fitPts);
      const lim = Math.max(1, tol);
      if (c.worst <= lim) fit = c;
      else {
        const e = fitEllipseTo(fitPts);
        if (e && e.worst <= lim * 1.25) fit = e;
      }
    }
    if (fit) {
      o.shape = fit;
      segs = shapeSegments(fit);
    }
  }
  o.followed = f.pts.map((p) => [r2(p[0]), r2(p[1])]);
  o.segments = segs;
  const used = usedSides(w.R);
  const fromMask = used.some((s) => per[s].source === "mask");
  o.madeBy = o.shape ? "fit" : fromMask ? "mask" : "agent";
  // where the line jumps from one contour to another (between stretches, or inside one)
  const jumps: { at: Pt; text: string; info: Reply }[] = [];
  const joins = o.closed ? used.length : used.length - 1;
  for (let k = 0; k < joins && used.length > 1; k++) {
    const a = used[k];
    const b = used[(k + 1) % used.length];
    if (choice[a] === choice[b]) continue;
    const a1 = (a + 1) % o.points.length;
    const p = o.points[a1];
    // short sides between are corners crossed by the live-wire: name the whole corner
    const near = a1 === b ? `P${a1}` : `P${a1} to P${b}`;
    jumps.push({
      at: p,
      text: `J${jumps.length + 1}`,
      info: { at: pt1(p), from: choice[a], to: choice[b], near },
    });
  }
  for (const s of f.steps) {
    const near = [s.side, (s.side + 1) % o.points.length].sort(
      (x, y) =>
        Math.hypot(o.points[x][0] - s.at[0], o.points[x][1] - s.at[1]) -
        Math.hypot(o.points[y][0] - s.at[0], o.points[y][1] - s.at[1]),
    )[0];
    jumps.push({
      at: s.at,
      text: `J${jumps.length + 1}`,
      info: { at: pt1(s.at), step_px: r1(s.by), near: `P${near}` },
    });
  }
  // bridged stretches (no edge seen) and their segments
  const bridged: { from: Pt; to: Pt }[] = [];
  for (let i = 0; i < f.pts.length; i++) {
    if (f.seen[i]) continue;
    let j = i;
    while (j + 1 < f.pts.length && !f.seen[j + 1]) j++;
    if (j - i >= 2) bridged.push({ from: pt1(f.pts[i]), to: pt1(f.pts[j]) });
    i = j;
  }
  const segBridged = segs.map((s) => {
    if (o.shape) return false;
    let n = 0;
    let u = 0;
    for (let k = s.first; k !== s.last; k = (k + 1) % f.pts.length) {
      n++;
      if (!f.seen[k]) u++;
      if (n > f.pts.length) break;
    }
    return n > 0 && u / n > 0.5;
  });
  const strength = Math.min(...used.map((s) => per[s].strength || 1));
  const onEdge = lineToEdge(w.G, segs, 0.35 * strength);
  const roughD = o.points.map((p) =>
    r1(Math.min(...f.pts.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1])))),
  );
  const rect = clampRect(
    boundsOf(f.pts.concat(o.points), 10),
    st.width,
    st.height,
  );
  const z = zoom ?? autoZoom(rect);
  const out = outPath(stateFile, st, `overlay-${o.name}-x${z}`);
  await drawOverlay(st.picture, rect, z, o.points, segs, o.closed, out, {
    bridged: segBridged,
    jumps,
  });
  const lines = segs.filter((s) => s.kind === "line").length;
  const reply: Reply = {
    ok: true,
    outline: o.name,
    contour: stretchText(o, choice, used),
    segments: `${segs.length} (${lines} lines, ${segs.length - lines} arcs)`,
    line_to_edge_px: {
      median: r2(onEdge.median),
      worst: r2(onEdge.worst),
      within_2px: `${Math.round(onEdge.within2 * 100)}%`,
      no_edge: `${Math.round(onEdge.noEdge * 100)}%`,
    },
    tolerance_px: r2(tol),
    rough_to_line_px: roughD,
    picture: out,
  };
  if (o.shape) {
    const sh = o.shape;
    reply.shape =
      sh.shape === "circle"
        ? `circle r ${r1(sh.radius)} px at ${pt1(sh.centre)}, points within ${r2(sh.worst)} px`
        : sh.shape === "ellipse"
          ? `ellipse ${r1(sh.axes[0])} x ${r1(sh.axes[1])} px at ${pt1(sh.centre)}, angle ${r1(sh.angle)} deg, points within ${r2(sh.worst)} px`
          : `${sh.sides}-sided, apothem ${r1(sh.apothem)} px, corners r ${r1(sh.corner)} px, points within ${r2(sh.worst)} px`;
  }
  if (jumps.length)
    reply.jumps = jumps.map((j) => ({ mark: j.text, ...j.info }));
  if (bridged.length) reply.bridged = bridged;
  const far = roughD.map((d, i) => (d > 4 ? `P${i}` : "")).filter(Boolean);
  reply.next = jumps.length
    ? `Open the picture. Orange rings J1.. mark contour jumps: if the line leaves your edge there, {"op":"move","point":N,"to":[x,y]} onto your edge near it, or {"op":"choose","contour":M,"from":A,"to":B}. When the line is on your edge everywhere: {"op":"accept"}.`
    : `Open the picture. Line on your edge everywhere? {"op":"accept"}. If not: {"op":"move","point":N,"to":[x,y]} where it leaves, or {"op":"choose","contour":M}${o.closed ? ', or {"op":"choose","shape":"circle"}' : ""}.`;
  if (far.length)
    reply.note = `${far.join(", ")} more than 4 px from the line: check those points sit on the edge you mean.`;
  return reply;
}

async function showCandidates(
  stateFile: string,
  st: State,
  o: Outline,
): Promise<Reply> {
  const w = await work(st, o);
  if (!w.cs.length)
    throw new Fail(
      `no contour seen along at least half of the outline within ${o.radius} px of the points`,
      o.radius < 20
        ? `Put the points on the edge (crop first: {"op":"crop","rect":[x,y,w,h],"zoom":4}) or start again with "radius":${Math.min(20, o.radius + 6)}.`
        : 'Put the points on the edge: {"op":"crop","rect":[x,y,w,h],"zoom":4}, then start again with points read off its grid.',
    );
  const rect = clampRect(
    boundsOf(w.cs.flatMap((c) => c.pts).concat(o.points), 10),
    st.width,
    st.height,
  );
  const z = autoZoom(rect);
  const out = outPath(stateFile, st, `contours-${o.name}`);
  await drawCandidates(
    st.picture,
    rect,
    z,
    o.points,
    w.cs.map((c) => c.pts),
    o.closed,
    out,
    w.cs.map((c) => c.ptsSeen),
  );
  const names = [
    "red",
    "green",
    "blue",
    "yellow",
    "pink",
    "cyan",
    "orange",
    "purple",
  ];
  return {
    ok: true,
    outline: o.name,
    contours: w.cs.map((c, k) => {
      const e: Reply = {
        n: k + 1,
        colour: names[k % names.length],
        offset_px: r1(c.median),
        seen: `${Math.round(c.coverage * 100)}%`,
        strength: Math.round(c.strength),
      };
      if (c.source === "mask") e.from = "mask";
      return e;
    }),
    numbering: numberingNote(o),
    picture: out,
    zoom: z,
    next: 'Open the picture, find the contour that is the edge you mean, then {"op":"choose","contour":N}. Dashed = no edge seen there.',
  };
}

function load(stateFile: string): State | null {
  return existsSync(stateFile)
    ? (JSON.parse(readFileSync(stateFile, "utf8")) as State)
    : null;
}

function cur(st: State): Outline {
  const o = st.outlines[st.current];
  if (!o)
    throw new Fail(
      "no outline in progress",
      '{"op":"start","name":"part","points":[[x,y],...],"closed":true}',
    );
  return o;
}

function asPt(v: unknown, what: string): Pt {
  if (
    !Array.isArray(v) ||
    v.length !== 2 ||
    !v.every((x) => typeof x === "number" && Number.isFinite(x))
  )
    throw new Fail(
      `${what} must be [x,y] in picture pixels`,
      `give ${what} as two numbers, for example [120,48]`,
    );
  return [v[0], v[1]];
}

function loadDoc(st: State): AssetDoc {
  if (existsSync(st.doc)) {
    const d = JSON.parse(readFileSync(st.doc, "utf8")) as AssetDoc;
    validate(d);
    return d;
  }
  const name =
    basename(st.doc, ".json")
      .replace(/[^A-Za-z0-9_-]/g, "_")
      .replace(/^[^A-Za-z]+/, "") || "traced";
  return createDoc({ name: name.slice(0, 48) }).doc;
}

function saveDoc(st: State, d: AssetDoc): void {
  writeFileSync(st.doc, JSON.stringify(d, null, 1));
}

async function openPicture(
  stateFile: string,
  st: State | null,
  call: Record<string, unknown>,
): Promise<State> {
  const pic = resolve(String(call.picture ?? ""));
  if (!call.picture || !existsSync(pic))
    throw new Fail(
      `picture not found: ${call.picture ? pic : "(none given)"}`,
      'give "picture":"<path to the picture file>"',
    );
  const view = checkView(
    call.view ?? (st?.picture === pic ? st.view : "perspective"),
  );
  const { width, height } = await size(pic);
  const kind =
    (["photo", "drawn", "sheet"] as const).find((k) => k === call.kind) ??
    (st?.picture === pic ? st.kind : "photo");
  const same = st?.picture === pic;
  const ns: State = {
    picture: pic,
    pictureName: String(
      call.as ?? basename(pic).replace(/\.[^.]+$/, ""),
    ).replace(/[^A-Za-z0-9_.-]/g, "_"),
    width,
    height,
    view,
    mirrored:
      call.mirrored === undefined
        ? same
          ? (st as State).mirrored
          : false
        : !!call.mirrored,
    kind,
    doc: call.doc
      ? resolve(String(call.doc))
      : (st?.doc ??
        join(dirname(stateFile), `${basename(stateFile, ".json")}.asset.json`)),
    mask: same ? (st as State).mask : null,
    outlines: same ? (st as State).outlines : [],
    current: same ? (st as State).current : -1,
    seq: st?.seq ?? 0,
  };
  if (same) ns.pictureName = (st as State).pictureName;
  let d = loadDoc(ns);
  d = addPicture(d, {
    name: ns.pictureName,
    file: pic,
    view,
    size_px: [width, height],
    mirrored: ns.mirrored,
    kind,
  }).doc;
  saveDoc(ns, d);
  return ns;
}

function stretchSides(o: Outline, from: number, to: number): number[] {
  const n = o.points.length;
  if (!(from >= 0 && from < n && to >= 0 && to < n) || from === to)
    throw new Fail(
      `from and to must be two different point numbers 0 to ${n - 1}`,
      `{"op":"choose","contour":1,"from":0,"to":${Math.min(2, n - 1)}}`,
    );
  const sides: number[] = [];
  if (!o.closed && to < from) [from, to] = [to, from];
  for (let s = from; s !== to; s = (s + 1) % n) sides.push(s);
  return sides;
}

async function runOp(
  stateFile: string,
  op: string,
  call: Record<string, unknown>,
  st0: State | null,
): Promise<{ st: State; reply: Reply }> {
  let st = st0;
  if (op === "open") {
    st = await openPicture(stateFile, st, call);
    return {
      st,
      reply: {
        ok: true,
        picture_name: st.pictureName,
        view: st.view,
        size_px: [st.width, st.height],
        next: `{"op":"crop","rect":[x,y,w,h],"zoom":4} around a part (w and h up to about ${Math.min(st.width, 350)} px), or {"op":"start",...} with rough points.`,
      },
    };
  }
  if (op === "start" && call.picture)
    st = await openPicture(stateFile, st, call);
  if (!st)
    throw new Fail(
      "no picture open",
      '{"op":"start","picture":"<path>","view":"left","name":"part","points":[[x,y],...],"closed":true}',
    );
  switch (op) {
    case "crop": {
      const a = call.rect as number[];
      if (!Array.isArray(a) || a.length !== 4 || !a.every(Number.isFinite))
        throw new Fail(
          "rect must be [x,y,w,h] in picture pixels",
          '{"op":"crop","rect":[100,200,300,200],"zoom":4}',
        );
      const rect = clampRect(
        { x: a[0], y: a[1], w: a[2], h: a[3] },
        st.width,
        st.height,
      );
      const zoom = Math.max(
        1,
        Math.min(12, Number(call.zoom ?? autoZoom(rect))),
      );
      const out = outPath(stateFile, st, "crop");
      const d = await drawCrop(st.picture, rect, zoom, out);
      return {
        st,
        reply: {
          ok: true,
          picture: out,
          rect: [rect.x, rect.y, rect.w, rect.h],
          zoom,
          size_px: [d.width, d.height],
          next: 'Open it. Read rough points off the grid labels (picture pixels), then {"op":"start","name":"...","points":[[x,y],...],"closed":true} (closed:false for an open line).',
        },
      };
    }
    case "start": {
      const pts = call.points as unknown[];
      const closed = call.closed !== false;
      const ex = closed
        ? '"points":[[x,y],[x,y],[x,y],...],"closed":true'
        : '"points":[[x,y],[x,y],...],"closed":false';
      if (!Array.isArray(pts) || pts.length < (closed ? 3 : 2))
        throw new Fail(
          `${closed ? "a closed outline needs at least 3" : "an open line needs at least 2"} points`,
          `{"op":"start","name":"part",${ex}}`,
        );
      if (pts.length > 40)
        throw new Fail(
          `${pts.length} points; at most 40`,
          "give points only at corners and every 30 to 60 px along curves",
        );
      const points = pts.map((p, i) => asPt(p, `points[${i}]`));
      for (let i = 0; i < points.length; i++)
        for (const p of [points[i]])
          if (p[0] < 0 || p[1] < 0 || p[0] > st.width || p[1] > st.height)
            throw new Fail(
              `points[${i}] ${JSON.stringify(p)} is outside the picture (${st.width} x ${st.height} px)`,
              "read points off a crop's grid labels: they are picture pixels",
            );
      for (let i = 0; i + (closed ? 0 : 1) < points.length; i++) {
        const a = points[i];
        const b = points[(i + 1) % points.length];
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1)
          throw new Fail(
            `points ${i} and ${(i + 1) % points.length} are the same`,
            `remove one of them`,
          );
      }
      const name = String(call.name ?? `part${st.outlines.length + 1}`);
      const o: Outline = {
        name,
        closed,
        points,
        radius: Math.max(3, Math.min(20, Number(call.radius ?? 8))),
        choice: null,
        followed: null,
        segments: null,
        shape: null,
        shapeMode: "auto",
        madeBy: "agent",
        accepted: false,
      };
      st.outlines = st.outlines.filter((x) => x.accepted || x.name !== name);
      st.outlines.push(o);
      st.current = st.outlines.length - 1;
      return { st, reply: await showCandidates(stateFile, st, o) };
    }
    case "contours":
      return { st, reply: await showCandidates(stateFile, st, cur(st)) };
    case "choose": {
      const o = cur(st);
      const w = await work(st, o);
      if (!w.cs.length)
        throw new Fail(
          "no contour seen near the points",
          'move the points onto the edge, then {"op":"contours"}',
        );
      if (call.shape !== undefined) {
        const sh = String(call.shape);
        if (!["circle", "ellipse", "polygon", "lines", "auto"].includes(sh))
          throw new Fail(
            `shape "${sh}" is not known`,
            '{"op":"choose","shape":"circle"} (or ellipse, polygon with "sides", lines, auto)',
          );
        if (!o.closed && sh !== "lines" && sh !== "auto")
          throw new Fail(
            "shapes are for closed outlines",
            "start the part again with closed:true",
          );
        o.shapeMode = sh;
        if (sh === "polygon") {
          o.sides = Math.round(Number(call.sides ?? 6));
          if (!(o.sides >= 3 && o.sides <= 24))
            throw new Fail(
              "sides must be 3 to 24",
              '{"op":"choose","shape":"polygon","sides":8}',
            );
          o.corner =
            call.corner === undefined
              ? undefined
              : Math.max(0, Number(call.corner));
        }
      }
      if (call.contour === "nearest") {
        // per stretch, the contour nearest the rough points (for points put on the edge)
        o.choice = rechoose(w, { ...o, followed: null }, new Map());
        o.nearest = true;
      } else if (call.contour !== undefined) {
        o.nearest = false;
        const n = Number(call.contour);
        if (!(Number.isInteger(n) && n >= 1 && n <= w.cs.length))
          throw new Fail(
            `contour must be 1 to ${w.cs.length}`,
            `{"op":"choose","contour":${Math.min(2, w.cs.length)}}`,
          );
        if (call.from !== undefined || call.to !== undefined) {
          if (!o.choice) o.choice = w.R.sides.map(() => n);
          for (const s of stretchSides(o, Number(call.from), Number(call.to)))
            o.choice[s] = n;
        } else o.choice = w.R.sides.map(() => n);
      }
      if (!o.choice)
        throw new Fail(
          "no contour chosen yet",
          '{"op":"choose","contour":N} with N from the contours picture',
        );
      return {
        st,
        reply: await followAndFit(
          stateFile,
          st,
          o,
          w,
          call.zoom === undefined ? undefined : Number(call.zoom),
        ),
      };
    }
    case "move":
    case "add":
    case "remove": {
      const o = cur(st);
      const n = o.points.length;
      const touched = new Map<number, "start" | "end" | "line">();
      if (op === "move") {
        const i = Number(call.point);
        if (!(Number.isInteger(i) && i >= 0 && i < n))
          throw new Fail(
            `point must be 0 to ${n - 1}`,
            `{"op":"move","point":${Math.min(1, n - 1)},"to":[x,y]}`,
          );
        o.points[i] = asPt(call.to, "to");
        touched.set((i - 1 + n) % n, "end").set(i, "start");
      } else if (op === "add") {
        const i = Number(call.after);
        if (!(Number.isInteger(i) && i >= 0 && i < n))
          throw new Fail(
            `after must be 0 to ${n - 1}`,
            `{"op":"add","after":${Math.min(1, n - 1)},"at":[x,y]}`,
          );
        o.points.splice(i + 1, 0, asPt(call.at, "at"));
        o.choice?.splice(i + 1, 0, o.choice[i]);
        touched.set(i, "end").set(i + 1, "start");
      } else {
        const i = Number(call.point);
        if (!(Number.isInteger(i) && i >= 0 && i < n))
          throw new Fail(
            `point must be 0 to ${n - 1}`,
            `{"op":"remove","point":${Math.min(1, n - 1)}}`,
          );
        if (n <= (o.closed ? 3 : 2))
          throw new Fail(
            `only ${n} points left`,
            `{"op":"move","point":${i},"to":[x,y]} instead`,
          );
        o.points.splice(i, 1);
        o.choice?.splice(i, 1);
        touched.set((i - 1 + o.points.length) % o.points.length, "line");
      }
      if (!o.choice)
        return { st, reply: await showCandidates(stateFile, st, o) };
      const w = await work(st, o);
      if (!w.cs.length)
        throw new Fail(
          "no contour seen near the points now",
          "undo the change with another move, or move the point onto the edge",
        );
      for (const s of [...touched.keys()])
        if (!o.closed && s >= o.points.length - 1) touched.delete(s);
      o.choice = o.nearest
        ? rechoose(w, { ...o, followed: null }, new Map())
        : rechoose(w, o, touched);
      return { st, reply: await followAndFit(stateFile, st, o, w) };
    }
    case "show": {
      const o = cur(st);
      if (!o.segments || !o.followed)
        throw new Fail(
          "nothing fitted yet",
          '{"op":"choose","contour":N} first',
        );
      const rr = call.rect as number[] | undefined;
      const rect = rr
        ? clampRect(
            { x: rr[0], y: rr[1], w: rr[2], h: rr[3] },
            st.width,
            st.height,
          )
        : clampRect(
            boundsOf(o.followed.concat(o.points), 10),
            st.width,
            st.height,
          );
      const z = Math.max(1, Math.min(12, Number(call.zoom ?? 8)));
      const out = outPath(stateFile, st, `overlay-${o.name}-x${z}`);
      const d = await drawOverlay(
        st.picture,
        rect,
        z,
        o.points,
        o.segments,
        o.closed,
        out,
      );
      return {
        st,
        reply: {
          ok: true,
          picture: out,
          zoom: z,
          size_px: [d.width, d.height],
          next: 'Open it. {"op":"accept"} when the line sits on your edge everywhere.',
        },
      };
    }
    case "accept": {
      const o = cur(st);
      if (!o.segments || !o.followed)
        throw new Fail(
          "nothing fitted yet",
          '{"op":"choose","contour":N} first',
        );
      let d = loadDoc(st);
      const pic = refsOf(d).pictures.find((p) => p.name === st.pictureName);
      const mpp = pic?.scale?.metres_per_px;
      const sizePx =
        call.simplify !== undefined
          ? Number(call.simplify)
          : mpp
            ? Math.max(2, 0.001 / mpp)
            : 2;
      if (!(sizePx >= 0))
        throw new Fail(
          "simplify must be a size in px, 0 or more",
          '{"op":"accept","simplify":2}',
        );
      const simp = o.shape
        ? { segs: o.segments, removed: 0 }
        : simplifySegments(o.segments, o.closed, sizePx);
      const name = String(call.name ?? o.name);
      const r = addOutline(d, {
        name,
        picture: st.pictureName,
        closed: o.closed,
        made_by: o.madeBy,
        shape: o.shape?.shape,
        simplify_px: sizePx,
        segments: simp.segs,
      });
      d = r.result.doc;
      saveDoc(st, d);
      o.accepted = true;
      o.segments = simp.segs;
      const res = residuals(o.followed, simp.segs);
      const reply: Reply = {
        ok: true,
        accepted: name,
        view: st.view,
        segments: simp.segs.length,
        simplified: `${simp.removed} corners under ${r2(sizePx)} px removed`,
        followed_to_line_px: { median: r2(res.median), worst: r2(res.worst) },
        ledger: `${name}: ${d.ledger[st.view]?.find((e) => e.name === name)?.state}${r.outline.size_m ? `, ${r2(r.outline.size_m[0] * 1000)} x ${r2(r.outline.size_m[1] * 1000)} mm` : ", no scale yet"}`,
        document: st.doc,
        next: mpp
          ? 'Next part: {"op":"start","name":"...","points":[[x,y],...],"closed":true}.'
          : 'Next part: {"op":"start",...}. Sizes in metres need one known length: {"op":"scale","from":[x,y],"to":[x,y],"metres":0.1}.',
      };
      if (r.outline.loop)
        reply.loop = {
          segments: r.outline.loop.segments.length,
          start: r.outline.loop.start,
        };
      return { st, reply };
    }
    case "scale": {
      const from = asPt(call.from, "from");
      const to = asPt(call.to, "to");
      const metres = Number(call.metres);
      if (!(metres > 0))
        throw new Fail(
          "metres must be the known length in metres, over 0",
          '{"op":"scale","from":[x,y],"to":[x,y],"metres":0.25}',
        );
      let d = loadDoc(st);
      try {
        d = setScale(d, st.pictureName, from, to, metres).doc;
      } catch (e) {
        throw new Fail(
          (e as Error).message,
          '{"op":"scale","from":[x,y],"to":[x,y],"metres":0.25} with the ends of one known length',
        );
      }
      saveDoc(st, d);
      const mpp = metres / Math.hypot(to[0] - from[0], to[1] - from[1]);
      return {
        st,
        reply: {
          ok: true,
          picture_name: st.pictureName,
          mm_per_px: r2(mpp * 1000),
          outlines_sized: refsOf(d).outlines.filter(
            (o) => o.picture === st.pictureName,
          ).length,
          next: '{"op":"list"} shows sizes in mm; accepted outlines are simplified to 1 mm (at least 2 px) from now on.',
        },
      };
    }
    case "mask": {
      if (call.png) {
        const f = resolve(String(call.png));
        if (!existsSync(f))
          throw new Fail(
            `mask not found: ${f}`,
            '{"op":"mask","png":"<path to a PNG of the picture\'s size>"}',
          );
        st.mask = { png: f };
      } else if (call.polygon) {
        const poly = (call.polygon as unknown[]).map((p, i) =>
          asPt(p, `polygon[${i}]`),
        );
        st.mask = { polygon: poly };
      } else if (call.clear) st.mask = null;
      else
        throw new Fail(
          "give a mask",
          '{"op":"mask","png":"<path>"} or {"op":"mask","polygon":[[x,y],...]} or {"op":"mask","clear":true}',
        );
      try {
        maskOfState(st);
      } catch (e) {
        st.mask = null;
        throw new Fail(
          (e as Error).message,
          '{"op":"mask","png":"<path>"} with a PNG of the picture\'s size',
        );
      }
      const o = st.outlines[st.current];
      if (o && !o.accepted)
        return { st, reply: await showCandidates(stateFile, st, o) };
      return {
        st,
        reply: {
          ok: true,
          mask: st.mask ? "set" : "cleared",
          next: 'The mask border is offered as a contour ("from":"mask") on the next start.',
        },
      };
    }
    case "list": {
      const d = loadDoc(st);
      return {
        st,
        reply: { ok: true, references: listReferences(d), document: st.doc },
      };
    }
    default:
      throw new Fail(
        `unknown op "${op}"`,
        'one of start, choose, accept, move, add, remove, show, crop, open, scale, mask, list; {"op":"help"} lists them',
      );
  }
}

export async function run(
  stateFile: string,
  call: Record<string, unknown>,
): Promise<Reply> {
  const op = String(call.op ?? "help");
  if (op === "help") return { ok: true, help: HELP };
  const st0 = load(stateFile);
  try {
    const { st, reply } = await runOp(stateFile, op, call, st0);
    writeFileSync(stateFile, JSON.stringify(st));
    return reply;
  } catch (e) {
    if (e instanceof Fail) return { ok: false, error: e.message, next: e.next };
    const err = e as Error;
    return {
      ok: false,
      error: `${op} failed: ${err.message}`,
      next:
        op === "start" || op === "move" || op === "add"
          ? "check the points are on one edge, in order, at least 2 px apart; if they are, start again with fewer points (corners only)"
          : `repeat the call once; if it fails again, start the part again: {"op":"start",...}`,
    };
  }
}

/** Stored outlines of a document, as segments (for tests and the look service). */
export function outlinesOf(
  doc: AssetDoc,
): { name: string; segments: Segment[] }[] {
  return refsOf(doc).outlines.map((o) => ({
    name: o.name,
    segments: segsFromPx(o.segments_px),
  }));
}

export { COLOURS };

const isMain =
  !!process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const t0 = performance.now();
  const stateFile = process.argv[2];
  let raw = process.argv[3] ?? '{"op":"help"}';
  if (!stateFile || stateFile === "help" || stateFile === "--help") {
    console.log(HELP);
  } else {
    if (raw.startsWith("@")) raw = readFileSync(raw.slice(1), "utf8");
    let reply: Reply;
    try {
      reply = await run(
        resolve(stateFile),
        JSON.parse(raw) as Record<string, unknown>,
      );
    } catch (e) {
      reply = {
        ok: false,
        error: `the call is not JSON: ${(e as Error).message}`,
        next: `pass one JSON object, for example '{"op":"help"}'`,
      };
    }
    reply.ms = Math.round(performance.now() - t0);
    console.log(JSON.stringify(reply));
  }
}
