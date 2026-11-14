// Ribs that wrap: the ribs preset with `wrap` runs each rib across its face and on round the
// body onto stated neighbour faces (`wrap: ["side_left", "side_right"]`) or all round
// (`wrap: true`). Each rib is a band swept round the body's section at its station: the
// section of the body's display mesh by the plane square to `along` at that station, the part
// of it that lies on the stated faces, offset out by `height` (raised, joined) or in by
// `depth` (cut), `width` thick along `along`. `fade` ramps the height or depth from nothing at
// the band's ends over that many metres. Every face kind works (planes, rounds, a swelled
// side): the band follows the section, not a fitted surface.
//   pattern { preset: "ribs", on, wrap, count | pitch, width?, height? | depth?, along?, fade?, margin? }
// Names: <id>.<k>:top (the outer face of rib k, the floor of a cut one), <id>.<k>:base (its foot
// in the body), <id>.<k>:wall.0 / wall.1 (its two sides along `along`), <id>.<k>:end (the
// ends of an open band).

import type { Cad, Vec3 } from "../backends/cad.ts";
import { KernelError, fmt } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import type { LoopSpec, V2 } from "../kernel/exact/section.ts";
import { DIRECTION_WORDS } from "../place/frame.ts";
import {
  add,
  cross,
  dot,
  fmtM,
  partMesh,
  scale,
  sub,
  unit,
} from "../place/index.ts";
import { FeatureError } from "./features.ts";
import { FOOT, renameOp } from "./patterns-wrap.ts";
import { checking } from "./check-mode.ts";

export interface WrapRibSpec {
  on?: string;
  face?: string;
  wrap: true | string[];
  count?: number;
  pitch?: number;
  width?: number;
  height?: number;
  depth?: number;
  /** Direction word the ribs repeat along (default: the face's longer extent). */
  along?: string;
  /** Metres over which the height or depth ramps up from the band's ends (default 0). */
  fade?: number;
  /** Metres kept free at both ends of the row of ribs (default half the pitch). */
  margin?: number;
}

export interface WrapRibResult {
  text: string;
  ribs: number;
  pitch: number;
  /** Ribs left out (the section met no stated face there), with why. */
  dropped: string[];
}

const base = (n: string) => n.replace(/#\d+$/, "");

function bad(cause: string, where: string, retry: string): never {
  throw new FeatureError("query.name", cause, where, retry);
}

/** A segment of the section with the face it lies on and that face's outward normal. */
interface Seg {
  a: Vec3;
  b: Vec3;
  n: Vec3;
  face: string;
}

/** The section of a triangle mesh by a plane (point o, unit normal d), segments with face names. */
function sectionSegs(
  m: ReturnType<typeof partMesh>,
  o: Vec3,
  d: Vec3,
  keep: (face: string) => boolean,
): Seg[] {
  const P = m.positions;
  const out: Seg[] = [];
  const pt = (i: number): Vec3 => [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!];
  for (let t = 0; t < m.triangles.length / 3; t++) {
    const face = m.regions[m.region[t]!]!.name;
    if (!keep(face)) continue;
    const v = [0, 1, 2].map((k) => pt(m.triangles[t * 3 + k]!));
    const s = v.map((p) => dot(sub(p, o), d));
    if (s.every((x) => x > 0) || s.every((x) => x < 0)) continue;
    const hits: Vec3[] = [];
    for (let k = 0; k < 3; k++) {
      // each edge is cut from its lower point (by coordinates), so the two triangles (and two
      // faces) sharing it get the very same point and the chains join
      let i = k;
      let j = (k + 1) % 3;
      const vi = v[i]!;
      const vj = v[j]!;
      if (
        vi[0] > vj[0] ||
        (vi[0] === vj[0] &&
          (vi[1] > vj[1] || (vi[1] === vj[1] && vi[2] > vj[2])))
      )
        [i, j] = [j, i];
      if (s[i]! > 0 === s[j]! > 0 && s[i] !== 0 && s[j] !== 0) continue;
      if (s[i] === s[j]) continue;
      const f = s[i]! / (s[i]! - s[j]!);
      if (f < 0 || f > 1) continue;
      hits.push(add(v[i]!, scale(sub(v[j]!, v[i]!), f)));
    }
    if (hits.length < 2) continue;
    const [a, b] = [hits[0]!, hits[hits.length - 1]!];
    if (Math.hypot(...sub(b, a)) < 1e-9) continue;
    const n = unit(cross(sub(v[1]!, v[0]!), sub(v[2]!, v[0]!)));
    out.push({ a, b, n, face });
  }
  return out;
}

/** Segments chained into polylines (open or closed); `ns[k]` is the normal of pts[k]..pts[k+1]. */
function chains(segs: Seg[]): { pts: Vec3[]; ns: Vec3[]; closed: boolean }[] {
  const key = (p: Vec3) => p.map((x) => Math.round(x * 2e6)).join(",");
  const at = new Map<string, number[]>();
  segs.forEach((s, i) => {
    for (const p of [s.a, s.b]) at.set(key(p), [...(at.get(key(p)) ?? []), i]);
  });
  const used = new Set<number>();
  const other = (s: Seg, p: Vec3) => (key(s.a) === key(p) ? s.b : s.a);
  const out: { pts: Vec3[]; ns: Vec3[]; closed: boolean }[] = [];
  for (let i = 0; i < segs.length; i++) {
    if (used.has(i)) continue;
    // walk back from segment i through its start to an open end (or once round a loop)
    let cur = i;
    let p = segs[i]!.a;
    const seen = new Set([i]);
    for (;;) {
      const j = (at.get(key(p)) ?? []).find(
        (x) => x !== cur && !used.has(x) && !seen.has(x),
      );
      if (j === undefined) break;
      seen.add(j);
      p = other(segs[j]!, p);
      cur = j;
    }
    // then forward from that end, collecting
    const pts: Vec3[] = [p];
    const ns: Vec3[] = [];
    let c: number | undefined = cur;
    let q = p;
    while (c !== undefined) {
      used.add(c);
      const s = segs[c]!;
      q = other(s, q);
      pts.push(q);
      ns.push(s.n);
      const from: number = c;
      c = (at.get(key(q)) ?? []).find((x) => x !== from && !used.has(x));
    }
    const closed = pts.length > 3 && key(pts[0]!) === key(pts[pts.length - 1]!);
    if (closed) pts.pop();
    out.push({ pts, ns, closed });
  }
  return out;
}

/** Drops chain points within `tol` of the line through their neighbours where the face does not turn. */
function simplify(pts: Vec3[], ns: Vec3[], closed: boolean, tol: number) {
  const n = pts.length;
  const keep = [0];
  const cos5 = Math.cos((5 * Math.PI) / 180);
  for (let i = 1; i < (closed ? n : n - 1); i++) {
    const a = pts[keep[keep.length - 1]!]!;
    const b = pts[i]!;
    const c = pts[(i + 1) % n]!;
    const ac = sub(c, a);
    const off = Math.hypot(...cross(sub(b, a), ac)) / (Math.hypot(...ac) || 1);
    const turn = dot(ns[i - 1]!, ns[i % ns.length]!) < cos5;
    if (off >= tol || turn) keep.push(i);
  }
  if (!closed) keep.push(n - 1);
  return {
    pts: keep.map((i) => pts[i]!),
    ns: (closed ? keep : keep.slice(0, -1)).map((i) => ns[i]!),
  };
}

/**
 * A band's two curves in the station frame: the chain moved out along its normals by
 * `outF(t)` and in by `inF(t)` (t the arc length from the band's start). A corner where the
 * normal turns over 30 degrees keeps a point for each side, so the band goes round it.
 */
function bandLoops(
  pts: V2[],
  ns: V2[],
  closed: boolean,
  outF: (t: number) => number,
  inF: (t: number) => number,
): { outer: V2[]; inner: V2[] } {
  const n = pts.length;
  const len: number[] = [0];
  for (let i = 1; i < n; i++)
    len.push(
      len[i - 1]! +
        Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]),
    );
  const norm = (v: V2): V2 => {
    const l = Math.hypot(v[0], v[1]) || 1;
    return [v[0] / l, v[1] / l];
  };
  const outer: V2[] = [];
  const inner: V2[] = [];
  const cos30 = Math.cos((30 * Math.PI) / 180);
  for (let i = 0; i < n; i++) {
    const before =
      closed || i > 0 ? ns[(i - 1 + ns.length) % ns.length]! : null;
    const after = closed || i < n - 1 ? ns[i % ns.length]! : null;
    const list: V2[] = [];
    if (before && after) {
      const c = before[0] * after[0] + before[1] * after[1];
      if (c < cos30) list.push(before, after);
      else list.push(norm([before[0] + after[0], before[1] + after[1]]));
    } else list.push((before ?? after)!);
    const ho = outF(len[i]!);
    const hi = inF(len[i]!);
    for (const v of list)
      outer.push([pts[i]![0] + v[0] * ho, pts[i]![1] + v[1] * ho]);
    const m = norm(
      list.reduce((s, v) => [s[0] + v[0], s[1] + v[1]] as V2, [0, 0] as V2),
    );
    inner.push([pts[i]![0] - m[0] * hi, pts[i]![1] - m[1] * hi]);
  }
  const thin = (l: V2[]) =>
    l.filter(
      (p, i) =>
        i === 0 || Math.hypot(p[0] - l[i - 1]![0], p[1] - l[i - 1]![1]) > 2e-5,
    );
  return {
    outer: untangle(thin(outer), closed),
    inner: untangle(thin(inner), closed),
  };
}

/**
 * Cuts the small loops an offset curve makes where it turns tighter than its offset (a corner
 * round, a seam of the mesh): where two segments cross, the points between them go and the
 * crossing point takes their place. The shorter way round is the one cut on a closed curve.
 */
function untangle(l: V2[], closed: boolean): V2[] {
  const hit = (a: V2, b: V2, c: V2, d: V2): V2 | null => {
    const r: V2 = [b[0] - a[0], b[1] - a[1]];
    const s: V2 = [d[0] - c[0], d[1] - c[1]];
    const den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-18) return null;
    const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
    const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
    if (t <= 1e-9 || t >= 1 - 1e-9 || u <= 1e-9 || u >= 1 - 1e-9) return null;
    return [a[0] + r[0] * t, a[1] + r[1] * t];
  };
  let pts = [...l];
  for (let pass = 0; pass < 200; pass++) {
    const n = pts.length;
    const segs = closed ? n : n - 1;
    let found: { i: number; j: number; x: V2 } | null = null;
    for (let i = 0; i < segs && !found; i++)
      for (let j = i + 2; j < segs && !found; j++) {
        if (closed && i === 0 && j === n - 1) continue;
        const x = hit(pts[i]!, pts[(i + 1) % n]!, pts[j]!, pts[(j + 1) % n]!);
        if (x) found = { i, j, x };
      }
    if (!found) break;
    const { i, j, x } = found;
    const inside = j - i; // points i+1..j
    if (closed && inside > n - inside) {
      // the loop is the other way round: keep i+1..j, drop the rest
      pts = [x, ...pts.slice(i + 1, j + 1)];
    } else pts = [...pts.slice(0, i + 1), x, ...pts.slice(j + 1)];
  }
  return pts;
}

/**
 * Wrapped ribs on `p` (changed in place). Returns the reply text and counts. Refused when no
 * station meets the stated faces, when a stated face is not on the part, or for a size of 0.
 */
export function applyWrappedRibs(
  cad: Cad,
  p: Part,
  id: string,
  s: WrapRibSpec,
): WrapRibResult {
  const on = s.on ?? s.face;
  if (!on)
    bad(
      `ribs "${id}" with wrap needs on: the face the ribs start on.`,
      "",
      'give on: "<part>:<face>", wrap: ["<face>", ...] or wrap: true',
    );
  const op = on.includes(":") ? on.slice(0, on.indexOf(":")) : "";
  const full = (n: string) => (n.includes(":") || !op ? n : `${op}:${n}`);
  const names = new Set(p.names().map(base));
  const host = base(full(on));
  if (!names.has(host))
    bad(
      `ribs "${id}": no face "${host}" on the part.`,
      `faces: ${[...names].slice(0, 8).join(", ")}${names.size > 8 ? " ..." : ""}`,
      "give on: one of the part's face names",
    );
  const wrapAll = s.wrap === true;
  const wrapList = Array.isArray(s.wrap)
    ? s.wrap.map((n) => base(full(n)))
    : [];
  if (!wrapAll && !Array.isArray(s.wrap))
    bad(
      `ribs "${id}": wrap must be true or a list of faces.`,
      "",
      'give wrap: ["side_left", "side_right"] or wrap: true',
    );
  for (const w of wrapList)
    if (!names.has(w))
      bad(
        `ribs "${id}": wrap face "${w}" is not on the part.`,
        `faces: ${[...names].slice(0, 8).join(", ")}${names.size > 8 ? " ..." : ""}`,
        "name the neighbour faces as the part names them",
      );
  const allowed = new Set([host, ...wrapList]);
  // a round or chamfer between two stated faces carries the band across: it is taken too
  const touches = new Map<string, Set<string>>();
  for (const e of p.edges({}).items) {
    const [a, b] = e.faces.map(base);
    if (!a || !b || a === b) continue;
    if (allowed.has(b)) touches.set(a, (touches.get(a) ?? new Set()).add(b));
    if (allowed.has(a)) touches.set(b, (touches.get(b) ?? new Set()).add(a));
  }
  const bridges = [...touches]
    .filter(([f, s]) => !allowed.has(f) && s.size >= 2)
    .map(([f]) => f);
  for (const f of bridges) allowed.add(f);
  const keep = (f: string) => wrapAll || allowed.has(base(f));
  const width = s.width ?? 0.002;
  const cut = s.depth !== undefined;
  const size = cut ? s.depth! : (s.height ?? 0.0015);
  if (!(width > 0) || !(size > 0))
    bad(
      `ribs "${id}": width and ${cut ? "depth" : "height"} must be above 0.`,
      "",
      "give width: 0.002 and height: 0.0015 (raised) or depth: 0.0008 (cut)",
    );
  const fade = Math.max(0, s.fade ?? 0);

  const mesh = partMesh(cad, p, 0.0001);
  // the host face: its points, centre and normal (area weighted)
  const P = mesh.positions;
  const hostPts: Vec3[] = [];
  let nSum: Vec3 = [0, 0, 0];
  for (let t = 0; t < mesh.triangles.length / 3; t++) {
    if (base(mesh.regions[mesh.region[t]!]!.name) !== host) continue;
    const v = [0, 1, 2].map((k) => {
      const i = mesh.triangles[t * 3 + k]!;
      return [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!] as Vec3;
    });
    hostPts.push(...v);
    nSum = add(nSum, cross(sub(v[1]!, v[0]!), sub(v[2]!, v[0]!)));
  }
  if (!hostPts.length)
    bad(
      `ribs "${id}": face "${host}" has no area.`,
      "",
      "give on: a face with area",
    );
  const hn = unit(nSum);
  const centre = scale(
    hostPts.reduce((a, b) => add(a, b), [0, 0, 0] as Vec3),
    1 / hostPts.length,
  );
  // the direction the ribs repeat along: in the face's plane at its centre
  const inFace = (v: Vec3): Vec3 => unit(sub(v, scale(hn, dot(v, hn))));
  let d: Vec3;
  if (s.along) {
    const w = DIRECTION_WORDS[s.along as keyof typeof DIRECTION_WORDS] as
      Vec3 | undefined;
    if (!w)
      bad(
        `ribs "${id}": along "${s.along}" is not a direction word.`,
        "",
        "use up, down, left, right, front or back",
      );
    d = inFace(w);
    if (!(Math.hypot(...d) > 0.5))
      bad(
        `ribs "${id}": along "${s.along}" is square to the face.`,
        `face ${host}`,
        "give a direction that runs in the face",
      );
  } else {
    // the longer of the face's two extents
    const tries: Vec3[] = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ]
      .map((v) => inFace(v as Vec3))
      .filter((v) => Math.hypot(...v) > 0.5);
    const span = (v: Vec3) => {
      const ds = hostPts.map((q) => dot(q, v));
      return Math.max(...ds) - Math.min(...ds);
    };
    d = tries.sort((a, b) => span(b) - span(a))[0]!;
  }
  const ds = hostPts.map((q) => dot(sub(q, centre), d));
  const lo = Math.min(...ds);
  const hi = Math.max(...ds);
  const L = hi - lo;
  // stations: count or pitch, centred, with a margin (default half the pitch)
  let count = s.count;
  let pitch = s.pitch;
  const margin0 = s.margin;
  if (count === undefined && pitch === undefined) pitch = 4 * width;
  if (count !== undefined && !(count >= 1))
    bad(`ribs "${id}": count ${count} is not 1 or more.`, "", "give count: 5");
  if (pitch === undefined) {
    const m = margin0 ?? width;
    pitch = count! > 1 ? (L - 2 * m - width) / (count! - 1) : 0;
  } else if (count === undefined) {
    const m = margin0 ?? pitch / 2;
    count = Math.max(1, Math.floor((L - 2 * m - width) / pitch) + 1);
  }
  if (count! > 1 && !(pitch! > width))
    bad(
      `ribs "${id}": ${count} ribs ${fmtM(width)} wide do not fit along ${fmtM(L)}.`,
      `face ${host}`,
      `give at most count: ${Math.max(1, Math.floor(L / (2 * width)))}, or a smaller width`,
    );
  const first = -((count! - 1) * pitch!) / 2;
  const e1 = unit(
    Math.abs(dot(hn, d)) < 0.9 ? cross(d, hn) : cross(d, [1, 0, 0]),
  );
  const e2 = cross(d, e1);
  const tools: Part[] = [];
  const dropped: string[] = [];
  for (let k = 0; k < count!; k++) {
    const sk = first + k * pitch!;
    let o = add(centre, scale(d, sk));
    // a plane through mesh points breaks the chains there: moved off them by a fraction of a micron
    for (let tries = 0; tries < 5; tries++) {
      let on = false;
      for (let i = 0; i < P.length && !on; i += 3)
        on = Math.abs(dot(sub([P[i]!, P[i + 1]!, P[i + 2]!], o), d)) < 1e-8;
      if (!on) break;
      o = add(o, scale(d, 3.7e-7));
    }
    const segs = sectionSegs(mesh, o, d, keep);
    const ch = chains(segs)
      // the band that crosses the host face; with wrap: true the whole ring
      .filter((c) => wrapAll || c.pts.length > 1)
      .sort((a, b) => b.pts.length - a.pts.length);
    const hostChain = ch.find((c) =>
      segs.some(
        (sg) =>
          base(sg.face) === host &&
          c.pts.some((q) => Math.hypot(...sub(q, sg.a)) < 1e-6),
      ),
    );
    if (!hostChain) {
      dropped.push(
        `rib ${k} at ${fmtM(sk)} along: the section meets no stated face there`,
      );
      continue;
    }
    const sim = simplify(hostChain.pts, hostChain.ns, hostChain.closed, 2e-5);
    const to2 = (q: Vec3): V2 => [dot(sub(q, o), e1), dot(sub(q, o), e2)];
    const n2 = (v: Vec3): V2 => {
      const a: V2 = [dot(v, e1), dot(v, e2)];
      const l = Math.hypot(a[0], a[1]) || 1;
      return [a[0] / l, a[1] / l];
    };
    const pts2 = sim.pts.map(to2);
    const ns2 = sim.ns.map(n2);
    let total = 0;
    for (let i = 1; i < pts2.length; i++)
      total += Math.hypot(
        pts2[i]![0] - pts2[i - 1]![0],
        pts2[i]![1] - pts2[i - 1]![1],
      );
    const ramp = (t: number) =>
      hostChain.closed || fade <= 0
        ? 1
        : Math.max(0.02, Math.min(1, t / fade, (total - t) / fade));
    // raised: out by the height over a foot in the body; cut: just outside down to the depth in
    const loops = cut
      ? bandLoops(
          pts2,
          ns2,
          hostChain.closed,
          () => FOOT,
          (t) => size * ramp(t),
        )
      : bandLoops(
          pts2,
          ns2,
          hostChain.closed,
          (t) => size * ramp(t),
          () => FOOT,
        );
    // the face that stays: the outer one of a raised rib, the floor of a cut one
    const [outName, inName] = cut ? ["base", "top"] : ["top", "base"];
    const segsOf = (l: V2[], name: string) => l.map((q) => ({ to: q, name }));
    let section: LoopSpec & { holes?: LoopSpec[] };
    if (hostChain.closed) {
      const o0 = loops.outer;
      const i0 = loops.inner;
      section = {
        start: o0[0]!,
        segments: [
          ...segsOf(o0.slice(1), outName),
          { to: o0[0]!, name: outName },
        ],
        holes: [
          {
            start: i0[0]!,
            segments: [
              ...segsOf(i0.slice(1), inName),
              { to: i0[0]!, name: inName },
            ],
          } as LoopSpec,
        ],
      } as LoopSpec & { holes?: LoopSpec[] };
    } else {
      const o0 = loops.outer;
      const back = [...loops.inner].reverse();
      section = {
        start: back[back.length - 1]!,
        segments: [
          { to: o0[0]!, name: "end" },
          ...segsOf(o0.slice(1), outName),
          { to: back[0]!, name: "end" },
          ...segsOf(back.slice(1), inName),
        ],
      } as LoopSpec;
    }
    const tid = `${id}.${k}`;
    let t: Part;
    try {
      t = Part.extrude(cad, {
        id: tid,
        section: {
          ...section,
          frame: { origin: o, xDir: e1, normal: d },
        } as never,
        distance: [width / 2, width / 2],
      });
    } catch (e) {
      dropped.push(
        `rib ${k} at ${fmtM(sk)} along: ${(e as Error).message.split(" Where:")[0]}`,
      );
      continue;
    }
    renameOp(t, tid, (role) => {
      const r = role.replace(/#\d+$/, "");
      if (r === "cap.start") return { op: tid, role: "wall.0" };
      if (r === "cap.end") return { op: tid, role: "wall.1" };
      const m = /^side\.(top|base|end)/.exec(r);
      return { op: tid, role: m ? m[1]! : r };
    });
    tools.push(t);
  }
  if (!tools.length)
    throw new KernelError(
      "query.empty",
      `ribs "${id}": no rib meets the stated faces.`,
      `face ${host}, ${count} station(s) along ${fmtM(L)}; ${dropped[0] ?? ""}`,
      "check on and wrap name the faces the ribs cross, or use wrap: true",
    );
  const tool = Part.compound(tools);
  try {
    // check mode: placed and checked, not cut
    if (checking()) tool.dispose();
    else if (cut) p.cut(tool);
    else p.join(tool);
  } catch (e) {
    tool.dispose();
    throw e;
  }
  const text = `ribs "${id}": ${tools.length} ${cut ? "cut" : "raised"} rib(s) ${fmt(width)} m wide, ${fmt(size)} m ${cut ? "deep" : "high"}, ${fmt(pitch!)} m apart along ${s.along ?? "the face's length"}, wrapped onto ${wrapAll ? "every face round the section" : wrapList.join(", ") || "no other face"}${fade > 0 ? `, fading over ${fmt(fade)} m at the band ends` : ""}${dropped.length ? `; ${dropped.length} left out: ${dropped.slice(0, 2).join("; ")}` : ""}`;
  return { text, ribs: tools.length, pitch: pitch!, dropped };
}
