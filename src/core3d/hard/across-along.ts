// An across shape that changes along a profile body's length: rows that follow the outline's
// local top (and bottom), or keyed stations along the body each with its own rows, stepped or
// blended. One body, one tool: the length is cut into pieces where the outline's top or bottom
// bends or steps and where a station starts; each piece is a ruled loft between its two end
// sections, and the pieces are joined into one tool the body is intersected with.
//
//   across: { shape: rows, follow: "top" | "both" }
//   across: { stations: [{ at, shape: rows }, ...], blend?: "step" | "linear", follow? }
//
// `at` of a station: metres along the outline's u (the plane's horizontal), or a picture point.
// Rows as in `shape`; with `follow`, negative heights count from the local top under them
// ("both": positive heights from the local bottom too). A row deeper than the body is there
// is held at the bottom.

import type { Cad, Vec3 } from "../backends/cad.ts";
import { KernelError, fmt } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import type { LoopSpec, V2 } from "../kernel/exact/section.ts";
import { shapeLoop } from "./profile.ts";
import type { ShapeRow } from "./profile.ts";

export interface AcrossStation {
  at: number;
  shape: ShapeRow[];
}

export interface AcrossAlong {
  shape?: ShapeRow[];
  follow?: "top" | "both";
  stations?: AcrossStation[];
  blend?: "step" | "linear";
}

export const isAcrossAlong = (a: unknown): a is AcrossAlong =>
  !!a &&
  typeof a === "object" &&
  ("stations" in (a as object) ||
    ("shape" in (a as object) && "follow" in (a as object)));

function bad(id: string, cause: string, retry: string): never {
  throw new KernelError("profile.spec", `profile "${id}": ${cause}`, "", retry);
}

/** The outline as a closed polyline (arcs through a point sampled). */
function polyline(loop: LoopSpec): V2[] {
  const out: V2[] = [loop.start];
  let a = loop.start;
  for (const s of loop.segments) {
    if ("through" in s) {
      const [ax, ay] = a;
      const [bx, by] = s.through;
      const [cx, cy] = s.to;
      const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
      if (Math.abs(d) > 1e-15) {
        const ux =
          ((ax * ax + ay * ay) * (by - cy) +
            (bx * bx + by * by) * (cy - ay) +
            (cx * cx + cy * cy) * (ay - by)) /
          d;
        const uy =
          ((ax * ax + ay * ay) * (cx - bx) +
            (bx * bx + by * by) * (ax - cx) +
            (cx * cx + cy * cy) * (bx - ax)) /
          d;
        const r = Math.hypot(ax - ux, ay - uy);
        const t0 = Math.atan2(ay - uy, ax - ux);
        const tm = Math.atan2(by - uy, bx - ux);
        const t1 = Math.atan2(cy - uy, cx - ux);
        const norm = (t: number) =>
          ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        let sweep = norm(t1 - t0);
        if (norm(tm - t0) > sweep) sweep -= 2 * Math.PI;
        for (let i = 1; i < 12; i++) {
          const t = t0 + (sweep * i) / 12;
          out.push([ux + r * Math.cos(t), uy + r * Math.sin(t)]);
        }
      }
    }
    out.push(s.to);
    a = s.to;
  }
  return out;
}

/** Highest and lowest v of the outline at u, approached from the left (side -1) or right (+1). */
function envelope(poly: V2[], u: number): { top: number; bot: number } {
  let top = -Infinity;
  let bot = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const lo = Math.min(p[0], q[0]);
    const hi = Math.max(p[0], q[0]);
    if (u < lo || u > hi || hi - lo < 1e-12) continue;
    const v = p[1] + ((q[1] - p[1]) * (u - p[0])) / (q[0] - p[0]);
    top = Math.max(top, v);
    bot = Math.min(bot, v);
  }
  return { top, bot };
}

/** The rows in force at u: the station before it (step) or blended between two (linear). */
function rowsAt(
  id: string,
  a: AcrossAlong,
  u: number,
  after: boolean,
): ShapeRow[] {
  if (!a.stations) return a.shape!;
  const st = a.stations;
  // the station in force: the last whose at is before u (at u itself: the one starting there
  // when approached from after it)
  let k = -1;
  for (let i = 0; i < st.length; i++)
    if (st[i]!.at < u - 1e-9 || (after && Math.abs(st[i]!.at - u) <= 1e-9))
      k = i;
  if (k < 0) return st[0]!.shape;
  if ((a.blend ?? "step") === "step" || k === st.length - 1)
    return st[k]!.shape;
  const A = st[k]!;
  const B = st[k + 1]!;
  if (A.shape.length !== B.shape.length)
    bad(
      id,
      `across stations at ${fmt(A.at)} and ${fmt(B.at)} m blend linearly but have ${A.shape.length} and ${B.shape.length} rows.`,
      'give both stations the same number of rows, or blend: "step"',
    );
  const t = Math.min(1, Math.max(0, (u - A.at) / (B.at - A.at)));
  return A.shape.map((r, i) => {
    const s = B.shape[i]!;
    const w = r[0] + (s[0] - r[0]) * t;
    if (typeof r[1] === "number" && typeof s[1] === "number")
      return [w, r[1] + (s[1] - r[1]) * t] as ShapeRow;
    if (r[1] !== s[1])
      bad(
        id,
        `across stations at ${fmt(A.at)} and ${fmt(B.at)} m: row ${i} is at ${JSON.stringify(r[1])} in one and ${JSON.stringify(s[1])} in the other.`,
        "blend rows of the same kind (both metres, or both top / bottom)",
      );
    return [w, r[1]] as ShapeRow;
  });
}

/** Rows held inside [bot, top]: a row deeper than the body is there sits at its bottom. */
function heldRows(
  rows: ShapeRow[],
  bot: number,
  top: number,
  bottomRef: number,
): ShapeRow[] {
  return rows.map(([w, at]) => {
    if (at === "top" || at === "bottom") return [w, at];
    const y = at >= 0 ? bottomRef + at : top + at;
    const yc = Math.min(top, Math.max(bot, y));
    return [w, yc - bot] as ShapeRow;
  });
}

export interface AlongTool {
  tool: Part;
  words: string[];
  pieces: number;
  wmax: number;
}

/**
 * The tool for an across shape that changes along u. `ax` the plane's axes (u along the body,
 * v up, n across), `c0` the centre across, `caps` the names of the flat sides (+n, -n).
 */
export function alongTool(
  cad: Cad,
  id: string,
  a: AcrossAlong,
  outline: LoopSpec,
  ax: { u: Vec3; v: Vec3; n: Vec3 },
  c0: number,
  caps: { plus: string; minus: string },
): AlongTool {
  if (a.stations !== undefined) {
    if (!Array.isArray(a.stations) || a.stations.length < 1)
      bad(
        id,
        "across stations must be a list of { at, shape }.",
        'give across: { stations: [{ at: 0, shape: [[0.08, "bottom"], [0.06, "top"]] }, { at: 0.2, shape: [...] }] }',
      );
    a.stations.forEach((s, i) => {
      if (!(typeof s?.at === "number") || !Array.isArray(s.shape))
        bad(
          id,
          `across station ${i} is ${JSON.stringify(s)}.`,
          "give { at: <metres along the body>, shape: [[width, at], ...] }",
        );
      if (i && !(s.at > a.stations![i - 1]!.at))
        bad(
          id,
          `across station ${i} at ${fmt(s.at)} m does not come after station ${i - 1}.`,
          "list stations in increasing at",
        );
    });
  } else if (!Array.isArray(a.shape))
    bad(
      id,
      "across follow needs shape rows.",
      'give across: { shape: [[0.08, "bottom"], [0.06, "top"]], follow: "top" }',
    );
  const follow = a.follow;
  if (follow !== undefined && follow !== "top" && follow !== "both")
    bad(
      id,
      `across follow "${follow}" is not "top" or "both".`,
      'give follow: "top" (rows under the top follow the local top) or "both"',
    );
  const poly = polyline(outline);
  const us = poly.map((p) => p[0]);
  const uMin = Math.min(...us);
  const uMax = Math.max(...us);
  const vMin = Math.min(...poly.map((p) => p[1]));
  const vMax = Math.max(...poly.map((p) => p[1]));
  // candidate breaks: every outline point's u and every station
  const cand = [
    ...new Set(
      [...us, ...(a.stations ?? []).map((s) => s.at)]
        .filter((u) => u > uMin + 1e-6 && u < uMax - 1e-6)
        .map((u) => Math.round(u * 1e7) / 1e7),
    ),
  ].sort((p, q) => p - q);
  const env = (u: number, side: number) => {
    if (!follow) return { top: vMax, bot: vMin };
    const e = envelope(poly, u + side * 1e-6);
    return {
      top: Number.isFinite(e.top) ? e.top : vMax,
      bot: follow === "both" && Number.isFinite(e.bot) ? e.bot : vMin,
    };
  };
  const stationAt = new Set(
    (a.stations ?? []).map((s) => Math.round(s.at * 1e7) / 1e7),
  );
  // keep a break where top or bottom steps or bends, or a station starts
  const TOL = 2e-4;
  const keep: number[] = [uMin];
  for (let i = 0; i < cand.length; i++) {
    const u = cand[i]!;
    const l = env(u, -1);
    const r = env(u, 1);
    const jump = Math.abs(l.top - r.top) > TOL || Math.abs(l.bot - r.bot) > TOL;
    if (jump || stationAt.has(u)) {
      keep.push(u);
      continue;
    }
    // a bend: the line from the last kept break to the next candidate misses this point
    const k0 = keep[keep.length - 1]!;
    const nx = cand[i + 1] ?? uMax;
    const e0 = env(k0, 1);
    const e1 = env(nx, -1);
    const t = (u - k0) / (nx - k0);
    if (
      Math.abs(e0.top + (e1.top - e0.top) * t - l.top) > TOL ||
      Math.abs(e0.bot + (e1.bot - e0.bot) * t - l.bot) > TOL
    )
      keep.push(u);
  }
  keep.push(uMax);
  const frameAt = (u: number) => {
    // section x across (+n), y up (+v): the normal is n x v, and the loop is mirrored when
    // the plane's axes turn the other way
    return {
      origin: [ax.u[0] * u, ax.u[1] * u, ax.u[2] * u] as Vec3,
      normal: ax.u,
      xDir: ax.n,
    };
  };
  const yOf = (n: Vec3, x: Vec3): Vec3 => [
    n[1] * x[2] - n[2] * x[1],
    n[2] * x[0] - n[0] * x[2],
    n[0] * x[1] - n[1] * x[0],
  ];
  const yd = yOf(ax.u, ax.n);
  const flip = yd[0] * ax.v[0] + yd[1] * ax.v[1] + yd[2] * ax.v[2] < 0;
  const loopAt = (u: number, after: boolean) => {
    const e = env(u, after ? 1 : -1);
    const rows = heldRows(rowsAt(id, a, u, after), e.bot, e.top, vMin);
    const sh = shapeLoop(id, rows, c0, e.bot, e.top);
    // flipped frame: the section's y runs down, so mirror y about 0
    const loop: LoopSpec = flip
      ? {
          ...sh.loop,
          start: [sh.loop.start[0], -sh.loop.start[1]],
          segments: sh.loop.segments.map((s) => ({
            ...s,
            to: [s.to[0], -s.to[1]] as V2,
          })),
        }
      : sh.loop;
    return { loop, sh };
  };
  const tools: Part[] = [];
  const words = new Set<string>();
  // a shaped face's name means one face along the whole body: the same kind on the same side
  // (and the same count from the bottom) keeps one name in every piece; a number that means
  // another face in a later piece (its rows differ) gets a name of its own
  const nameOf = new Map<string, string>();
  const usedNames = new Set<string>();
  const pieceNames = (w: string[]): Map<string, string> => {
    const out = new Map<string, string>();
    const seen = new Map<string, number>();
    for (const line of w) {
      const m = /^shape\.(\S+) (.*)$/.exec(line);
      if (!m) continue;
      const k = m[1]!;
      const n = (seen.get(m[2]!) ?? 0) + 1;
      seen.set(m[2]!, n);
      const meaning = `${m[2]} #${n}`;
      let name = nameOf.get(meaning);
      if (!name) {
        name = `shape.${k}`;
        for (let j = 2; usedNames.has(name); j++) name = `shape.${k}_${j}`;
        nameOf.set(meaning, name);
        usedNames.add(name);
        words.add(`${name} ${m[2]}`);
      }
      out.set(k, name);
    }
    return out;
  };
  let wmax = 0;
  const piece = (
    u0: number,
    u1: number,
    A: ReturnType<typeof loopAt>,
    B: ReturnType<typeof loopAt>,
  ) => {
    const t = Part.loft(cad, {
      id,
      sections: [
        { ...A.loop, frame: frameAt(u0) },
        { ...B.loop, frame: frameAt(u1) },
      ] as never,
      ruled: true,
    });
    const outer = A.sh.outer;
    const shaped = pieceNames(A.sh.words);
    t.rename(
      (f) => {
        if (f.op !== id) return null;
        const k = f.role.replace(/^side\./, "").replace(/^cap\./, "cap_");
        if (outer.has(k)) {
          const s = outer.get(k)! > 0 ? caps.plus : caps.minus;
          return `${id}:${s}`;
        }
        return `${id}:${shaped.get(k) ?? `shape.${k}`}`;
      },
      { merge: true },
    );
    wmax = Math.max(wmax, A.sh.wmax, B.sh.wmax);
    tools.push(t);
  };
  try {
    for (let i = 0; i + 1 < keep.length; i++) {
      const u0 = keep[i]!;
      const u1 = keep[i + 1]!;
      const A = loopAt(u0, true);
      const B = loopAt(u1, false);
      // the ends reach a little past the body, as prisms of the end sections
      if (i === 0) piece(uMin - 0.002, u0, A, A);
      if (A.loop.segments.length === B.loop.segments.length)
        piece(u0, u1, A, B);
      else {
        // the rows meet or part between the ends: a step at the middle
        const m = (u0 + u1) / 2;
        piece(u0, m, A, A);
        piece(m, u1, B, B);
      }
      if (i + 2 === keep.length) piece(u1, uMax + 0.002, B, B);
    }
    const tool = tools[0]!;
    for (let i = 1; i < tools.length; i++) tool.join(tools[i]!);
    return { tool, words: [...words], pieces: tools.length, wmax };
  } catch (e) {
    for (const t of tools)
      try {
        t.dispose();
      } catch {
        /* absorbed */
      }
    throw e;
  }
}
