// Tracing command: build an outline on a reference picture over several calls.
//   node src/core3d/ref/trace.ts <state.json> '<json>'      (or @call.json for the JSON)
// JSON in, one line of JSON out, pictures written next to the state file.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { basename, dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decode, size, type Raster, type Rect } from "../backends/picture.ts";
import { gradient, type Gradient } from "./edges.ts";
import {
  buildRibbon,
  candidates,
  follow,
  nearestCandidate,
  type Pt,
  type Ribbon,
  type Candidate,
} from "./contour.ts";
import { fitPath, residuals, type Segment } from "./fit.ts";
import {
  drawCrop,
  drawCandidates,
  drawOverlay,
  clampRect,
  boundsOf,
  COLOURS,
} from "./draw.ts";

export const HELP = `trace: outline a part of a reference picture to within a pixel or two.
You give rough points and pick which edge you mean; the tool follows that edge, fits lines and arcs, and draws the result.
All coordinates are the picture's own pixels (x right, y down), whatever the crop or zoom.

Call: node trace.ts <state.json> '<json>'   (or @file.json). One JSON line comes back. Open every picture it names.

Ops, in the usual order:
 {"op":"open","picture":"<path>"}                     start a session on one picture
 {"op":"crop","rect":[x,y,w,h],"zoom":4}              gridded crop; read rough points off its labels
 {"op":"start","name":"grip","points":[[x,y],...],"closed":true,"radius":8}
      rough points in order along ONE edge (3 to 20 points, at corners and along curves, within about radius px of the edge).
      closed:false for an open line (a cable edge, a silhouette stretch). Returns numbered coloured contours found near your points.
 {"op":"choose","contour":2}                          follow contour 2 along the whole outline; fit; draw the overlay
 {"op":"move","point":3,"to":[x,y]}                   move rough point P3 (numbers are on the pictures); keeps the same contour
 {"op":"add","after":3,"at":[x,y]} / {"op":"remove","point":3}
 {"op":"show","zoom":8}                               overlay again at a zoom
 {"op":"accept"}                                      store the outline; then "start" the next one
 {"op":"list"}                                        stored outlines

Rules: the picture decides, not the numbers. Accept only when the line in the overlay sits on the edge you meant
along its whole length. Where it leaves the edge: add or move a rough point there, or choose another contour.
If no contour is found: move points closer to the edge, or raise radius (max 20).`;

type Outline = {
  name: string;
  closed: boolean;
  points: Pt[];
  radius: number;
  contour: number | null;
  followed: Pt[] | null;
  segments: Segment[] | null;
  accepted: boolean;
};
type State = {
  picture: string;
  width: number;
  height: number;
  outlines: Outline[];
  current: number;
  seq: number;
};

type Reply = Record<string, unknown>;

function r2(v: number): number {
  return Math.round(v * 100) / 100;
}
function r1(v: number): number {
  return Math.round(v * 10) / 10;
}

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

/** Ribbon for an outline, computed on a local window of the picture; results in picture pixels. */
/** Ribbons work in a local window; this maps their points back to picture pixels. */
const origin = new WeakMap<Ribbon, Pt>();
const toPic = (R: Ribbon, pts: Pt[]): Pt[] => {
  const [ox, oy] = origin.get(R) ?? [0, 0];
  return pts.map((p) => [p[0] + ox, p[1] + oy]);
};
const toLocal = (R: Ribbon, pts: Pt[]): Pt[] => {
  const [ox, oy] = origin.get(R) ?? [0, 0];
  return pts.map((p) => [p[0] - ox, p[1] - oy]);
};

async function ribbonFor(st: State, o: Outline): Promise<Ribbon> {
  const full = await picture(st);
  const win = clampRect(
    boundsOf(o.points, o.radius + 8),
    full.width,
    full.height,
  );
  const G: Gradient = gradient(subRaster(full, win));
  const local: Pt[] = o.points.map((p) => [p[0] - win.x, p[1] - win.y]);
  const R = buildRibbon(G, local, o.closed, o.radius);
  for (const S of R.sides)
    S.pts = S.pts.map((p) => [p[0] + win.x, p[1] + win.y]);
  R.rough = o.points;
  return R;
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

function segSummary(segs: Segment[]): unknown[] {
  return segs.map((s, k) =>
    s.kind === "line"
      ? {
          s: k + 1,
          line: [
            [r1(s.from[0]), r1(s.from[1])],
            [r1(s.to[0]), r1(s.to[1])],
          ],
          worst: r2(s.worst),
        }
      : {
          s: k + 1,
          arc: [
            [r1(s.from[0]), r1(s.from[1])],
            [r1(s.to[0]), r1(s.to[1])],
          ],
          r: r1(s.radius),
          worst: r2(s.worst),
        },
  );
}

async function followAndFit(
  stateFile: string,
  st: State,
  o: Outline,
  R: Ribbon,
  c: Candidate,
  zoom?: number,
): Promise<Reply> {
  const f = follow(R, c);
  const segs = fitPath(f.pts, o.closed);
  o.followed = f.pts.map((p) => [r2(p[0]), r2(p[1])]);
  o.segments = segs;
  const res = residuals(f.pts, segs);
  const rect = clampRect(
    boundsOf(f.pts.concat(o.points), 10),
    st.width,
    st.height,
  );
  const z = zoom ?? autoZoom(rect);
  const out = outPath(stateFile, st, `overlay-${o.name}-x${z}`);
  await drawOverlay(st.picture, rect, z, o.points, segs, o.closed, out);
  const lines = segs.filter((s) => s.kind === "line").length;
  return {
    ok: true,
    outline: o.name,
    contour: o.contour,
    segments: `${segs.length} (${lines} lines, ${segs.length - lines} arcs)`,
    fit_px: {
      median: r2(res.median),
      worst: r2(res.worst),
      within_2px: `${Math.round(res.within2 * 100)}%`,
    },
    picture: out,
    list: segSummary(segs),
    next: 'Open the picture. Line on your edge everywhere? {"op":"accept"}. If not: {"op":"move","point":N,"to":[x,y]} or {"op":"add",...} where it leaves the edge, or {"op":"choose","contour":M}.',
  };
}

async function showCandidates(
  stateFile: string,
  st: State,
  o: Outline,
): Promise<Reply> {
  const R = await ribbonFor(st, o);
  const cs = candidates(R);
  if (!cs.length)
    return {
      ok: false,
      error: `no contour found within ${o.radius} px of the points`,
      next: 'Move points closer to the edge (see a crop) or start again with a larger "radius" (max 20).',
    };
  const lines = cs.map((c) => toPic(R, c.pts));
  const rect = clampRect(
    boundsOf(lines.flat().concat(o.points), 10),
    st.width,
    st.height,
  );
  const z = autoZoom(rect);
  const out = outPath(stateFile, st, `contours-${o.name}`);
  await drawCandidates(st.picture, rect, z, o.points, lines, o.closed, out);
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
    contours: cs.map((c, k) => ({
      n: k + 1,
      colour: names[k % names.length],
      offset_px: r1(c.median),
      seen: `${Math.round(c.coverage * 100)}%`,
      strength: Math.round(c.strength),
    })),
    note: o.closed
      ? "Numbered from inside to outside."
      : "Numbered from the left of your direction of travel to the right.",
    picture: out,
    zoom: z,
    next: 'Open the picture, find the contour that is the edge you mean, then {"op":"choose","contour":N}.',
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
    throw new Error('no outline in progress: call {"op":"start",...} first');
  return o;
}

function asPt(v: unknown, what: string): Pt {
  if (
    !Array.isArray(v) ||
    v.length !== 2 ||
    !v.every((x) => typeof x === "number" && Number.isFinite(x))
  )
    throw new Error(`${what} must be [x,y] in picture pixels`);
  return [v[0], v[1]];
}

export async function run(
  stateFile: string,
  call: Record<string, unknown>,
): Promise<Reply> {
  const op = String(call.op ?? "help");
  if (op === "help") return { ok: true, help: HELP };
  let st = load(stateFile);
  if (op === "open") {
    const pic = resolve(String(call.picture ?? ""));
    if (!existsSync(pic))
      return {
        ok: false,
        error: `picture not found: ${pic}`,
        next: '{"op":"open","picture":"<path to the picture>"}',
      };
    const { width, height } = await size(pic);
    st = {
      picture: pic,
      width,
      height,
      outlines: st?.picture === pic ? st.outlines : [],
      current: -1,
      seq: st?.seq ?? 0,
    };
    writeFileSync(stateFile, JSON.stringify(st));
    return {
      ok: true,
      size_px: [width, height],
      next: `{"op":"crop","rect":[x,y,w,h],"zoom":4} around the part you want to trace (w and h up to about ${Math.min(width, 350)} px).`,
    };
  }
  if (!st)
    return {
      ok: false,
      error: "no session",
      next: '{"op":"open","picture":"<path>"}',
    };
  let reply: Reply;
  switch (op) {
    case "crop": {
      const a = call.rect as number[];
      if (!Array.isArray(a) || a.length !== 4)
        throw new Error("rect must be [x,y,w,h] in picture pixels");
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
      reply = {
        ok: true,
        picture: out,
        rect: [rect.x, rect.y, rect.w, rect.h],
        zoom,
        size_px: [d.width, d.height],
        next: 'Open it. Read rough points off the grid labels (picture pixels), then {"op":"start","name":"...","points":[[x,y],...],"closed":true}.',
      };
      break;
    }
    case "start": {
      const pts = (call.points as unknown[]) ?? [];
      if (!Array.isArray(pts) || pts.length < 2)
        throw new Error("points must be a list of at least 2 [x,y]");
      const closed = call.closed !== false;
      if (closed && pts.length < 3)
        throw new Error("a closed outline needs at least 3 points");
      const o: Outline = {
        name: String(call.name ?? `outline${st.outlines.length + 1}`),
        closed,
        points: pts.map((p, i) => asPt(p, `points[${i}]`)),
        radius: Math.max(3, Math.min(20, Number(call.radius ?? 8))),
        contour: null,
        followed: null,
        segments: null,
        accepted: false,
      };
      st.outlines.push(o);
      st.current = st.outlines.length - 1;
      reply = await showCandidates(stateFile, st, o);
      break;
    }
    case "contours":
      reply = await showCandidates(stateFile, st, cur(st));
      break;
    case "choose": {
      const o = cur(st);
      const R = await ribbonFor(st, o);
      const cs = candidates(R);
      const n = Number(call.contour);
      if (!(n >= 1 && n <= cs.length))
        throw new Error(`contour must be 1 to ${cs.length}`);
      o.contour = n;
      reply = await followAndFit(stateFile, st, o, R, cs[n - 1]);
      break;
    }
    case "move":
    case "add":
    case "remove": {
      const o = cur(st);
      if (op === "move") {
        const i = Number(call.point);
        if (!(i >= 0 && i < o.points.length))
          throw new Error(`point must be 0 to ${o.points.length - 1}`);
        o.points[i] = asPt(call.to, "to");
      } else if (op === "add") {
        const i = Number(call.after);
        if (!(i >= 0 && i < o.points.length))
          throw new Error(`after must be 0 to ${o.points.length - 1}`);
        o.points.splice(i + 1, 0, asPt(call.at, "at"));
      } else {
        const i = Number(call.point);
        if (
          !(i >= 0 && i < o.points.length) ||
          o.points.length <= (o.closed ? 3 : 2)
        )
          throw new Error("cannot remove that point");
        o.points.splice(i, 1);
      }
      if (!o.followed) {
        reply = await showCandidates(stateFile, st, o);
        break;
      }
      const R = await ribbonFor(st, o);
      const cs = candidates(R);
      if (!cs.length) {
        reply = {
          ok: false,
          error: "no contour found near the points now",
          next: "Undo the change with another move.",
        };
        break;
      }
      const m = nearestCandidate(R, cs, toLocal(R, o.followed));
      const before = o.contour;
      o.contour = m.index + 1;
      reply = await followAndFit(stateFile, st, o, R, cs[m.index]);
      if (m.distance > 1.5)
        reply.warning = `the old contour was not found again (nearest ${r1(m.distance)} px away). Check the picture, or {"op":"contours"} to choose.`;
      if (before !== o.contour)
        reply.renumbered = `contour ${before} is now number ${o.contour}`;
      break;
    }
    case "show": {
      const o = cur(st);
      if (!o.segments || !o.followed)
        throw new Error(
          'nothing fitted yet: {"op":"choose","contour":N} first',
        );
      const rect = call.rect
        ? clampRect(
            {
              x: (call.rect as number[])[0],
              y: (call.rect as number[])[1],
              w: (call.rect as number[])[2],
              h: (call.rect as number[])[3],
            },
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
      reply = {
        ok: true,
        picture: out,
        zoom: z,
        size_px: [d.width, d.height],
        next: 'Open it. {"op":"accept"} when the line sits on your edge everywhere.',
      };
      break;
    }
    case "accept": {
      const o = cur(st);
      if (!o.segments || !o.followed)
        throw new Error(
          'nothing fitted yet: {"op":"choose","contour":N} first',
        );
      o.accepted = true;
      const res = residuals(o.followed, o.segments);
      reply = {
        ok: true,
        accepted: o.name,
        segments: o.segments.length,
        fit_px: {
          median: r2(res.median),
          worst: r2(res.worst),
          within_2px: `${Math.round(res.within2 * 100)}%`,
        },
        next: 'Next part: {"op":"crop",...} then {"op":"start",...}.',
      };
      break;
    }
    case "list":
      reply = {
        ok: true,
        outlines: st.outlines.map((o) => ({
          name: o.name,
          accepted: o.accepted,
          contour: o.contour,
          segments: o.segments?.length ?? 0,
          points: o.points.length,
        })),
      };
      break;
    default:
      return { ok: false, error: `unknown op "${op}"`, next: '{"op":"help"}' };
  }
  writeFileSync(stateFile, JSON.stringify(st));
  return reply;
}

/** Colour list exported for tests and pictures. */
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
      reply = { ok: false, error: (e as Error).message, next: '{"op":"help"}' };
    }
    reply.ms = Math.round(performance.now() - t0);
    console.log(JSON.stringify(reply));
  }
}
