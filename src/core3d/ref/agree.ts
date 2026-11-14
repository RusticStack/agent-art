// Views that agree. Op `view`: the facts of a picture's view that its name cannot carry (world
// origin pixel, elevation of a side view seen from a little above, camera distance), and a
// suggested elevation from features marked in this view and in trusted views. Op `station`: a
// feature marked in one view draws its line in every other view at the same coordinate, all
// pictures on one sheet, and where the same feature is marked in two views the reply gives their
// disagreement in metres per view pair.
import { encodePng, decode, renderCrop } from "../backends/picture.ts";
import type { AssetDoc } from "../doc/index.ts";
import { refsOf, setViewFacts } from "./refset.ts";
import type { References } from "./refset.ts";
import { viewFrame, type ViewFrame } from "./views.ts";

type Pt = [number, number];
type V3 = [number, number, number];
/** Feature name -> picture name -> picture pixel. */
export type Marks = Record<string, Record<string, Pt>>;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const AX = ["x", "y", "z"];

/** Axes a frame shows (index 0..2) with their world direction: the right and up axes' main parts. */
function shown(f: ViewFrame): number[] {
  const out: number[] = [];
  for (const d of [f.right, f.up]) {
    let best = 0;
    for (let a = 1; a < 3; a++)
      if (Math.abs(d[a]) > Math.abs(d[best])) best = a;
    if (Math.abs(d[best]) > 0.7) out.push(best);
  }
  return out;
}

function checkMarks(m: unknown): Marks {
  if (!m || typeof m !== "object")
    throw new Error(
      'marks: { "<feature>": { "<picture>": [x, y], ... }, ... } in picture pixels',
    );
  const out: Marks = {};
  for (const [f, per] of Object.entries(m as Record<string, unknown>)) {
    if (!per || typeof per !== "object")
      throw new Error(`marks.${f}: { "<picture>": [x, y] }`);
    out[f] = {};
    for (const [p, xy] of Object.entries(per as Record<string, unknown>)) {
      if (
        !Array.isArray(xy) ||
        xy.length !== 2 ||
        !xy.every((v) => Number.isFinite(Number(v)))
      )
        throw new Error(`marks.${f}.${p}: [x, y] in picture pixels`);
      out[f][p] = [Number(xy[0]), Number(xy[1])];
    }
  }
  return out;
}

export type StationRow = {
  feature: string;
  /** World coordinate per axis as each view reads it. */
  reads: {
    picture: string;
    view: string;
    at: Partial<Record<string, number>>;
  }[];
  /** Disagreement in metres per view pair on their shared axis. */
  pairs: { a: string; b: string; axis: string; metres: number }[];
};

/** The table of the station op (numbers only; the sheet is drawn by `stationSheet`). */
export function stationTable(
  refs: References,
  marks: Marks,
): {
  rows: StationRow[];
  frames: Map<string, ViewFrame>;
} {
  const frames = new Map<string, ViewFrame>();
  const frame = (p: string) => {
    let f = frames.get(p);
    if (!f) {
      f = viewFrame(refs, p);
      frames.set(p, f);
    }
    return f;
  };
  for (const p of refs.pictures)
    if (p.scale && /^(front|back|left|right|top|bottom)$/.test(p.view))
      frame(p.name);
  const rows: StationRow[] = [];
  for (const [feature, per] of Object.entries(marks)) {
    const reads = Object.entries(per).map(([pic, px]) => {
      const f = frame(pic);
      const w = f.toWorld(px);
      const at: Partial<Record<string, number>> = {};
      for (const a of shown(f)) at[AX[a]] = r3(w[a]);
      return { picture: pic, view: f.view, at };
    });
    const pairs: StationRow["pairs"] = [];
    for (let i = 0; i < reads.length; i++)
      for (let j = i + 1; j < reads.length; j++)
        for (const ax of AX) {
          const a = reads[i].at[ax];
          const b = reads[j].at[ax];
          if (a === undefined || b === undefined) continue;
          pairs.push({
            a: reads[i].picture,
            b: reads[j].picture,
            axis: ax,
            metres: r3(Math.abs(a - b)),
          });
        }
    rows.push({ feature, reads, pairs });
  }
  return { rows, frames };
}

/** One sheet: every picture scaled down, each feature's marks as dots and its lines in the other views. */
export async function stationSheet(
  refs: References,
  marks: Marks,
  frames: Map<string, ViewFrame>,
  out: string,
  tile = 520,
): Promise<string> {
  const pics = [...frames.keys()];
  const tiles = await Promise.all(
    pics.map(async (name) => {
      const p = refs.pictures.find((x) => x.name === name)!;
      let r: {
        width: number;
        height: number;
        channels: number;
        data: Uint8Array;
      };
      try {
        r = await decode(p.file);
      } catch {
        r = {
          width: p.size_px[0],
          height: p.size_px[1],
          channels: 3,
          data: new Uint8Array(p.size_px[0] * p.size_px[1] * 3).fill(60),
        };
      }
      const k = tile / Math.max(r.width, r.height);
      return {
        name,
        r,
        k,
        w: Math.round(r.width * k),
        h: Math.round(r.height * k),
      };
    }),
  );
  const top = 24;
  const W = tiles.reduce((a, t) => a + t.w + 8, 0);
  const H = Math.max(...tiles.map((t) => t.h)) + top;
  const rgb = new Uint8Array(W * (H - top) * 3).fill(24);
  let x0 = 0;
  const offs = new Map<string, number>();
  for (const t of tiles) {
    offs.set(t.name, x0);
    for (let y = 0; y < t.h; y++)
      for (let x = 0; x < t.w; x++) {
        const sx = Math.min(t.r.width - 1, Math.floor((x + 0.5) / t.k));
        const sy = Math.min(t.r.height - 1, Math.floor((y + 0.5) / t.k));
        const s = (sy * t.r.width + sx) * t.r.channels;
        const d = (y * W + x0 + x) * 3;
        rgb[d] = t.r.data[s];
        rgb[d + 1] = t.r.data[s + (t.r.channels > 1 ? 1 : 0)];
        rgb[d + 2] = t.r.data[s + (t.r.channels > 2 ? 2 : 0)];
      }
    x0 += t.w + 8;
  }
  const base = await encodePng({
    width: W,
    height: H - top,
    channels: 3,
    data: rgb,
  });
  const COLS = [
    "#ffd84a",
    "#36e0ff",
    "#ff6bd6",
    "#7dff6b",
    "#ff8c1a",
    "#b48cff",
  ];
  const parts: string[] = [];
  const esc = (s: string) => s.replace(/[<>&"]/g, "");
  for (const t of tiles)
    parts.push(
      `<text x="${offs.get(t.name)! + 4}" y="17" font-family="sans-serif" font-size="13" fill="#eee">${esc(`${t.name} (${frames.get(t.name)!.view})`)}</text>`,
    );
  Object.entries(marks).forEach(([feature, per], fi) => {
    const col = COLS[fi % COLS.length];
    for (const [pic, px] of Object.entries(per)) {
      const src = frames.get(pic);
      if (!src) continue;
      const w = src.toWorld(px);
      const axes = shown(src);
      for (const t of tiles) {
        const f = frames.get(t.name)!;
        const ox = offs.get(t.name)!;
        if (t.name === pic) {
          parts.push(
            `<circle cx="${(ox + px[0] * t.k).toFixed(1)}" cy="${(top + px[1] * t.k).toFixed(1)}" r="4" fill="${col}" stroke="#000"/>`,
            `<text x="${(ox + px[0] * t.k + 6).toFixed(1)}" y="${(top + px[1] * t.k - 6).toFixed(1)}" font-family="sans-serif" font-size="11" fill="${col}" stroke="#000" stroke-width="2.5" paint-order="stroke">${esc(feature)}</text>`,
          );
          continue;
        }
        // the line of the shared axes in this view: points where those axes take the marked value
        for (const a of shown(f).filter((x) => axes.includes(x))) {
          const other = shown(f).find((x) => x !== a);
          if (other === undefined) continue;
          const ends = [-1000, 1000].map((v) => {
            const p: V3 = [0, 0, 0];
            p[a] = w[a];
            p[other] = v;
            return f.projector.px(p);
          });
          parts.push(
            `<line x1="${(ox + ends[0][0] * t.k).toFixed(1)}" y1="${(top + ends[0][1] * t.k).toFixed(1)}" x2="${(ox + ends[1][0] * t.k).toFixed(1)}" y2="${(top + ends[1][1] * t.k).toFixed(1)}" stroke="${col}" stroke-width="1.4" stroke-dasharray="6 4" clip-path="url(#c${t.name.replace(/\W/g, "")})"/>`,
          );
        }
      }
    }
  });
  const clips = tiles
    .map(
      (t) =>
        `<clipPath id="c${t.name.replace(/\W/g, "")}"><rect x="${offs.get(t.name)}" y="${top}" width="${t.w}" height="${t.h}"/></clipPath>`,
    )
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs>${clips}</defs>${parts.join("")}</svg>`;
  await renderCrop(
    base,
    { x: 0, y: 0, w: W, h: H - top },
    1,
    { left: 0, top },
    svg,
    out,
  );
  return out;
}

/** Op station: the table and the sheet. */
export async function stationOp(
  doc: AssetDoc,
  call: Record<string, unknown>,
  out: string,
): Promise<Record<string, unknown>> {
  const refs = refsOf(doc);
  const marks = checkMarks(call.marks);
  const { rows, frames } = stationTable(refs, marks);
  const picture = await stationSheet(refs, marks, frames, out);
  const worst = rows
    .flatMap((r) => r.pairs.map((p) => ({ ...p, feature: r.feature })))
    .sort((a, b) => b.metres - a.metres);
  return {
    ok: true,
    stations: rows.map(
      (r) =>
        `${r.feature}: ${r.reads
          .map(
            (q) =>
              `${q.picture} ${Object.entries(q.at)
                .map(([k, v]) => `${k} ${v}`)
                .join(" ")}`,
          )
          .join(
            "; ",
          )}${r.pairs.length ? ` | apart ${r.pairs.map((p) => `${p.a}/${p.b} ${p.axis} ${p.metres} m`).join(", ")}` : ""}`,
    ),
    ...(worst.length
      ? {
          largest: `${worst[0].feature}: ${worst[0].a} and ${worst[0].b} disagree by ${worst[0].metres} m along ${worst[0].axis}`,
        }
      : {}),
    picture,
    next: worst.length
      ? 'Open the sheet: a dashed line that misses the same feature in another view is the disagreement. Over 1 % of the length: check that view\'s scale, origin ({"op":"view","origin":[x,y]}) or elevation.'
      : "Mark the same feature in a second view to get the disagreement in metres.",
  };
}

/**
 * Suggested elevation of a side view from features marked in it and in trusted views (their y
 * and z, or x and y for a left or right view): the picture height of a point seen from `e` degrees
 * above is y cos e - d sin e (d the depth towards the camera), fitted with an offset.
 */
export function suggestElevation(
  refs: References,
  picture: string,
  marks: Marks,
): { elevation: number; residual: number; used: number } {
  const target = viewFrame(refs, picture);
  if (
    Math.abs(target.el - target.elevation) > 1e-9 ||
    !/^(front|back|left|right)$/.test(target.view)
  )
    throw new Error(
      `picture "${picture}" is a ${target.view} view; elevation is for front, back, left or right`,
    );
  const az = (target.az * Math.PI) / 180;
  const depthDir: V3 = [Math.sin(az), 0, Math.cos(az)];
  const obs: { v: number; y: number; d: number }[] = [];
  for (const per of Object.values(marks)) {
    const px = per[picture];
    if (!px) continue;
    const world: Partial<Record<number, number>> = {};
    for (const [pic, q] of Object.entries(per)) {
      if (pic === picture) continue;
      const f = viewFrame(refs, pic);
      if (f.elevation) continue;
      const w = f.toWorld(q);
      for (const a of shown(f)) world[a] ??= w[a];
    }
    const need = [1, depthDir[0] ? 0 : 2];
    if (need.some((a) => world[a] === undefined)) continue;
    const p: V3 = [world[0] ?? 0, world[1] ?? 0, world[2] ?? 0];
    obs.push({
      v: -(px[1] - target.origin[1]) * target.mpp,
      y: p[1],
      d: p[0] * depthDir[0] + p[2] * depthDir[2],
    });
  }
  if (obs.length < 2)
    throw new Error(
      `elevation needs at least 2 features marked in "${picture}" and seen in trusted views (height and depth); got ${obs.length}`,
    );
  let best = { e: 0, res: Infinity };
  for (let e10 = -450; e10 <= 450; e10++) {
    const e = (e10 / 10) * (Math.PI / 180);
    const pred = obs.map((o) => o.y * Math.cos(e) - o.d * Math.sin(e));
    const c = obs.reduce((s, o, i) => s + o.v - pred[i], 0) / obs.length;
    const res = Math.sqrt(
      obs.reduce((s, o, i) => s + (o.v - pred[i] - c) ** 2, 0) / obs.length,
    );
    if (res < best.res) best = { e: e10 / 10, res };
  }
  return { elevation: best.e, residual: r3(best.res), used: obs.length };
}

/** Op view: set facts of the open picture, or suggest its elevation. */
export function viewOp(
  doc: AssetDoc,
  picture: string,
  call: Record<string, unknown>,
): { doc: AssetDoc; reply: Record<string, unknown> } {
  const facts: Parameters<typeof setViewFacts>[2] = {};
  if (call.origin !== undefined)
    facts.origin_px = call.origin === null ? null : (call.origin as Pt);
  if (call.elevation !== undefined)
    facts.elevation = call.elevation === null ? null : Number(call.elevation);
  if (call.distance !== undefined)
    facts.distance = call.distance === null ? null : Number(call.distance);
  let d = doc;
  const reply: Record<string, unknown> = { ok: true, picture_name: picture };
  if (call.suggest) {
    const s = suggestElevation(refsOf(d), picture, checkMarks(call.marks));
    reply.suggested_elevation = s.elevation;
    reply.residual_m = s.residual;
    reply.features_used = s.used;
    reply.next = `{"op":"view","elevation":${s.elevation}} states it; compare and the bodies then project this view from ${s.elevation} degrees above.`;
    return { doc: d, reply };
  }
  if (!Object.keys(facts).length)
    throw new Error(
      "give origin [x, y], elevation (degrees), distance (metres), or suggest: true with marks",
    );
  d = setViewFacts(d, picture, facts).doc;
  const pic = refsOf(d).pictures.find((p) => p.name === picture)!;
  reply.view = pic.view;
  if (pic.origin_px) reply.origin_px = pic.origin_px;
  if (pic.elevation !== undefined) reply.elevation = pic.elevation;
  if (pic.distance !== undefined) reply.distance = pic.distance;
  reply.next =
    'Compare and from_views now use these facts. {"op":"station","marks":{...}} checks the views agree.';
  return { doc: d, reply };
}
