// The trace CLI's `perspective` op: the camera of the open perspective picture from what it
// gives (perspective.ts), kept on the reference set's picture, and the plane each outline lies
// on. Every accepted outline of the picture is then carried onto its plane wherever `{ ref }`
// is used. The reply states the camera, its residual per kind, the field of view and whether
// the picture fixes it, and each outline's size where it was carried.
import { renderCrop } from "../backends/picture.ts";
import { setSection, type AssetDoc, type JsonObject } from "../doc/index.ts";
import { refsOf } from "./refset.ts";
import { placedPerspective } from "./perspective-place.ts";
import {
  PerspRefusal,
  SIDE_FRAME,
  checkPlane,
  planeToPicture,
  project,
  solvePerspective,
  type PerspRecord,
  type PlaneSpec,
  type Side,
  type Statements,
  type V2,
} from "./perspective.ts";

export type PerspCtx = {
  picture: string;
  pictureName: string;
  view: string;
  width: number;
  height: number;
  loadDoc: () => AssetDoc;
  saveDoc: (d: AssetDoc) => void;
  out: (kind: string) => string;
};

const KEYS = [
  "stands_for",
  "origin",
  "origin_on",
  "length",
  "along",
  "twins",
  "fov",
] as const;

export const PERSPECTIVE_HELP = ` {"op":"perspective","stands_for":"left","origin":[x,y],"length":{"from":[x,y],"to":[x,y],"metres":0.45},
  "along":[{"axis":"z","lines":[[[x,y],[x,y]],...]},{"axis":"y","lines":[...]}],"twins":[{"near":[x,y],"far":[x,y]}]}
      the camera of a perspective picture (opened with "view":"perspective") that stands for a plain view.
      origin: the picture pixel of the world origin ("origin_on":{"offset":m}: of its place on a side plane,
      a visible corner). length: two points on the centre plane ("on":{"offset":m} for a side plane) and the
      metres between them. along: edges that run along a model axis, 2 or more per axis, two axes at least.
      twins: one corner seen on the near and the far side. "pairs":[{"name","model":[x,y,z],"picture":[x,y]}]
      refine it from built bodies (added to the earlier statements; every statement is kept). "fov": degrees,
      or [lo,hi]. Reply: camera, rms per kind, fov and whether the picture fixes it (else what changes with it),
      and the statements in force: this call's and those kept from earlier calls. "clear":["fov","twins"]
      drops kept statements. A call with no statements sketches the kept camera.
 {"op":"perspective","plane":"centre","on":{"housing":{"offset":0.042},"rail":{"offset":"solve","twins":[...]}}}
      the plane each outline lies on: "centre" or a side plane at "offset" metres towards the viewer
      (a body's near side: its half width). Every accepted outline of the picture is then carried through
      the camera onto its plane, in metres in the plane of the view it stands for: { ref } works as on a flat view.`;

function num2(v: unknown, what: string): V2 {
  if (
    !Array.isArray(v) ||
    v.length !== 2 ||
    !v.every((x) => typeof x === "number" && Number.isFinite(x))
  )
    throw new PerspRefusal(`${what}: give [x, y] in picture px.`);
  return [v[0], v[1]];
}

const CLEARABLE = [
  ...KEYS.filter((k) => k !== "stands_for" && k !== "origin"),
  "pairs",
];

/** `clear`: statement names dropped from the kept ones before this call's are merged. */
function clearList(call: Record<string, unknown>): string[] {
  const c = call.clear;
  if (c === undefined) return [];
  const list = Array.isArray(c) ? c.map(String) : [String(c)];
  const bad = list.filter((k) => !CLEARABLE.includes(k));
  if (bad.length)
    throw new PerspRefusal(
      `clear ${JSON.stringify(bad)}: give one or more of ${CLEARABLE.join(", ")} (origin and stands_for are restated, not cleared).`,
    );
  return list;
}

/** One line on the statements in force: what this call stated, what was kept from earlier calls. */
export function statementsLine(
  st: Statements,
  call: Record<string, unknown>,
  cleared: string[],
): { line: string; kept: Record<string, string> } {
  const s = st as unknown as Record<string, unknown>;
  const show = (k: string): string => {
    const v = s[k];
    if (k === "fov")
      return Array.isArray(v)
        ? `fov ${v[0]} to ${v[1]} deg`
        : `fov ${String(v)} deg`;
    if (k === "along")
      return `along ${(v as Statements["along"] & object).map((g) => `${g.axis} ${g.lines.length}`).join(", ")}`;
    if (k === "twins" || k === "pairs")
      return `${k} ${(v as unknown[]).length}`;
    if (k === "length") return `length ${(v as { metres: number }).metres} m`;
    return k === "stands_for" ? `stands_for ${String(v)}` : k;
  };
  const now: string[] = [];
  const kept: Record<string, string> = {};
  for (const k of [...KEYS, "pairs"]) {
    if (s[k] === undefined) continue;
    if (call[k] !== undefined) now.push(show(k));
    else kept[k] = show(k);
  }
  const keptTxt = Object.values(kept);
  return {
    line: `statements in force: ${now.length ? `${now.join("; ")} (this call)` : "none restated"}${keptTxt.length ? `; ${keptTxt.join("; ")} (kept from earlier calls; drop one with "clear":["${Object.keys(kept).find((k) => CLEARABLE.includes(k)) ?? "fov"}"])` : ""}${cleared.length ? `; cleared: ${cleared.join(", ")}` : ""}`,
    kept,
  };
}

/** Statements from a call merged over the kept ones (pairs added by name). */
function merged(
  old: Statements | null,
  call: Record<string, unknown>,
): Statements {
  const st = { ...(old ?? {}) } as Record<string, unknown>;
  for (const k of clearList(call)) delete st[k];
  for (const k of KEYS) if (call[k] !== undefined) st[k] = call[k];
  if (Array.isArray(call.pairs)) {
    const keep = ((old?.pairs ?? []) as Statements["pairs"] & object).filter(
      (p) => !(call.pairs as { name: string }[]).some((q) => q.name === p.name),
    );
    st.pairs = [...keep, ...(call.pairs as Statements["pairs"] & object)];
  }
  st.stands_for ??= "left";
  if (!((st.stands_for as string) in SIDE_FRAME))
    throw new PerspRefusal(
      `stands_for "${String(st.stands_for)}": give left, right, front, back, top or bottom.`,
    );
  st.origin = num2(st.origin, "origin");
  if (st.length) {
    const L = st.length as Record<string, unknown>;
    num2(L.from, "length.from");
    num2(L.to, "length.to");
    if (!(Number(L.metres) > 0))
      throw new PerspRefusal('length: give "metres" over 0.');
    if (L.on !== undefined) L.on = checkPlane(L.on, "length.on");
  }
  if (st.origin_on !== undefined)
    st.origin_on = checkPlane(st.origin_on, "origin_on");
  return st as unknown as Statements;
}

const mm = (v: number) => Math.round(v * 10000) / 10;

/** A picture of the statements: centre-plane grid, stated lines, origin and length. */
function sketch(rec: PerspRecord, W: number, H: number, zoom: number): string {
  const B = rec.basis;
  const side = rec.stands_for;
  const st = rec.statements;
  const parts: string[] = [];
  const line = (a: V2 | null, b: V2 | null, col: string, w = 1) => {
    if (a && b)
      parts.push(
        `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${col}" stroke-width="${w}" opacity="0.8"/>`,
      );
  };
  // grid on the centre plane every 50 mm round the stated points
  const pts: V2[] = [st.origin];
  if (st.length) pts.push(st.length.from, st.length.to);
  for (const g of st.along ?? []) for (const l of g.lines) pts.push(...l);
  const uv = pts
    .map((p) => {
      const fr = SIDE_FRAME[side];
      const d = [p[0] - B.cx, -(p[1] - B.cy)];
      const ray = [0, 1, 2].map(
        (k) => B.f[k]! + (B.r[k]! * d[0]!) / B.F + (B.u[k]! * d[1]!) / B.F,
      );
      const nd = ray[0]! * fr.n[0] + ray[1]! * fr.n[1] + ray[2]! * fr.n[2];
      const t = -(B.P[0] * fr.n[0] + B.P[1] * fr.n[1] + B.P[2] * fr.n[2]) / nd;
      if (!(t > 0)) return null;
      const X = [0, 1, 2].map((k) => B.P[k]! + ray[k]! * t);
      return [
        X[0]! * fr.u[0] + X[1]! * fr.u[1] + X[2]! * fr.u[2],
        X[0]! * fr.v[0] + X[1]! * fr.v[1] + X[2]! * fr.v[2],
      ] as V2;
    })
    .filter((p): p is V2 => !!p);
  if (uv.length) {
    const s = 0.05;
    const u0 = Math.floor(Math.min(...uv.map((p) => p[0])) / s - 1) * s;
    const u1 = Math.ceil(Math.max(...uv.map((p) => p[0])) / s + 1) * s;
    const v0 = Math.floor(Math.min(...uv.map((p) => p[1])) / s - 1) * s;
    const v1 = Math.ceil(Math.max(...uv.map((p) => p[1])) / s + 1) * s;
    for (let u = u0; u <= u1 + 1e-9 && (u1 - u0) / s < 80; u += s)
      line(
        planeToPicture(B, side, 0, [u, v0]),
        planeToPicture(B, side, 0, [u, v1]),
        "#3fa7ff",
      );
    for (let v = v0; v <= v1 + 1e-9 && (v1 - v0) / s < 80; v += s)
      line(
        planeToPicture(B, side, 0, [u0, v]),
        planeToPicture(B, side, 0, [u1, v]),
        "#3fa7ff",
      );
  }
  const AXC: Record<string, string> = {
    x: "#ff4d4d",
    y: "#44dd44",
    z: "#ffd23f",
  };
  for (const g of st.along ?? [])
    for (const l of g.lines) line(l[0], l[1], AXC[g.axis]!, 2);
  for (const t of st.twins ?? []) line(t.near, t.far, AXC.x!, 2);
  if (st.length) line(st.length.from, st.length.to, "#ff00ff", 3);
  const o = st.origin;
  parts.push(
    `<circle cx="${o[0]}" cy="${o[1]}" r="6" fill="none" stroke="#ff00ff" stroke-width="2"/>`,
  );
  for (const p of st.pairs ?? []) {
    const q = project(B, p.model);
    parts.push(
      `<circle cx="${p.picture[0]}" cy="${p.picture[1]}" r="4" fill="none" stroke="cyan" stroke-width="1.5"/>`,
    );
    if (q) line(p.picture, q, "orange", 1.5);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W * zoom)}" height="${Math.round(H * zoom)}"><g transform="scale(${zoom})">${parts.join("")}</g></svg>`;
}

export async function perspectiveOp(
  call: Record<string, unknown>,
  ctx: PerspCtx,
): Promise<Record<string, unknown>> {
  if (ctx.view !== "perspective")
    throw new PerspRefusal(
      `the open picture is stated as a "${ctx.view}" view; open it as {"op":"open","picture":"<path>","view":"perspective"} first (outlines traced on it stay).`,
    );
  let doc = ctx.loadDoc();
  const refs = refsOf(doc);
  const pic = refs.pictures.find((p) => p.name === ctx.pictureName);
  if (!pic)
    throw new PerspRefusal(
      `picture "${ctx.pictureName}" is not in the reference set; open it again.`,
    );
  const old = (pic.perspective ?? null) as unknown as PerspRecord | null;
  const cleared = clearList(call);
  const restate =
    KEYS.some((k) => call[k] !== undefined) ||
    Array.isArray(call.pairs) ||
    cleared.length > 0;
  let rec: PerspRecord;
  let lines: string[] = [];
  let kept: Record<string, string> = {};
  if (restate || !old) {
    const st = merged(old?.statements ?? null, call);
    const c = solvePerspective(st, ctx.width, ctx.height);
    const sl = statementsLine(st, old ? call : { ...st }, cleared);
    kept = sl.kept;
    lines = [...c.lines, sl.line];
    rec = {
      stands_for: st.stands_for as Side,
      statements: st,
      basis: c.basis,
      fov: c.fov,
      rms_px: c.rmsPx,
      fov_fixed: c.fovFixed,
      fov_fits: c.fovFits,
      on: old?.on ?? { default: "centre", outlines: {} },
    };
  } else {
    rec = old;
    const sl = statementsLine(rec.statements, {}, []);
    kept = sl.kept;
    lines = [
      `camera kept: rms ${rec.rms_px.toFixed(1)} px, fov ${rec.fov.toFixed(1)} deg${rec.fov_fixed ? "" : " (not fixed by the picture)"}`,
      sl.line,
    ];
  }
  if (call.plane !== undefined)
    rec.on.default = checkPlane(call.plane, "plane");
  if (call.on && typeof call.on === "object")
    for (const [k, v] of Object.entries(call.on as Record<string, unknown>)) {
      if (v === null) delete rec.on.outlines[k];
      else rec.on.outlines[k] = checkPlane(v, `on.${k}`) as PlaneSpec;
    }
  pic.perspective = rec as unknown as JsonObject;
  doc = setSection(doc, "references", refs as unknown as JsonObject).doc;
  ctx.saveDoc(doc);
  // each outline of the picture where it lands
  const outlines: Record<string, string> = {};
  for (const o of refs.outlines.filter((x) => x.picture === pic.name)) {
    try {
      const po = placedPerspective(o, pic);
      outlines[o.name] =
        `${mm(po.size[0])} x ${mm(po.size[1])} mm, centre (${mm(po.centre[0])}, ${mm(po.centre[1])}) mm in the ${po.plane} plane, on ${po.offset ? `the side plane ${mm(po.offset)} mm out` : "the centre plane"}`;
    } catch (e) {
      outlines[o.name] = `not carried: ${(e as Error).message}`;
    }
  }
  const reply: Record<string, unknown> = {
    ok: true,
    lines,
    rms_px: Number(rec.rms_px.toFixed(2)),
    fov_deg: Number(rec.fov.toFixed(1)),
    fov_fixed: rec.fov_fixed,
    fov_fits_deg: rec.fov_fits.map((v) => Math.round(v)),
    planes: { default: rec.on.default, ...rec.on.outlines },
    ...(Object.keys(kept).length ? { kept } : {}),
    ...(Object.keys(outlines).length ? { outlines } : {}),
  };
  if (call.show !== false) {
    const out = ctx.out("perspective");
    const zoom = Math.min(1, 1600 / ctx.width);
    await renderCrop(
      ctx.picture,
      { x: 0, y: 0, w: ctx.width, h: ctx.height },
      zoom,
      { left: 0, top: 0 },
      sketch(rec, ctx.width, ctx.height, zoom),
      out,
      true,
    );
    reply.picture = out;
  }
  reply.next =
    'Open the picture: the blue grid is the centre plane every 50 mm; it must run along the model\'s lengthwise and upright edges. Then state each outline\'s plane: {"op":"perspective","on":{"<outline>":{"offset":<half width m>}}}; use outlines by { ref } as on a flat view.';
  return reply;
}
