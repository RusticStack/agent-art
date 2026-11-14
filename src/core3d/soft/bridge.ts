// Kind `bridge`: a surface from one body into the next (a hull's flank into a wing into a pod). The
// bridge is a `from_views` body stationed along its span (plan and thickness as for `along: "x"`);
// its inner end section is laid ON the first body: the middle line follows a stated line of that
// body (a chine or crease: its height along the chord) and the end grows (or comes back out) onto
// the body's surface; the outer end the same on the second body. Each end blends over a stated
// length, so flank, bridge and pod are one surface with no step, no gap and no end buried inside.
// A blend length that would make the body not valid is reported with the longest valid length,
// and used when `clamp` is true.
// Axes: metres, Y up, the craft faces +Z, its left is +X.
import { KernelError } from "../kernel/exact/errors.ts";
import type { Vec3 } from "../kernel/mesh/types.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import type { References } from "../ref/refset.ts";
import { buildFromViews, type FromViewsSpec } from "./fromviews.ts";
import { rayCast } from "../kernel/mesh/query.ts";
import type { NamedLine, SoftBody } from "./types.ts";

export interface BridgeEnd {
  /** A line of that body (its name, e.g. "crease.chine_l" or "hull:chine.shoulder_l"): the end's middle follows its height. */
  line?: string;
  /** Blend length, metres (default a quarter of the span). */
  blend?: number;
  /** How far the end goes into the body past its surface, metres (default 0.02; a join needs overlap, not touch). */
  into?: number;
}

export interface BridgeSpec extends Omit<
  FromViewsSpec,
  "along" | "profile" | "plan"
> {
  /** The plan outline (top view: chord along z, span along x). */
  plan: FromViewsSpec["plan"];
  /** The span axis (default "x"). */
  along?: "x" | "y";
  from?: BridgeEnd;
  to?: BridgeEnd;
  /** true: a blend too short for the end's move is lengthened to the shortest that keeps the stations in order. */
  clamp?: boolean;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const smooth = (t: number) => t * t * (3 - 2 * t);

/** The named line of a body (exact name, or a name that ends with it). */
export function lineOf(body: SoftBody, name: string, op: string): NamedLine {
  const l =
    body.lines.find((x) => x.name === name) ??
    body.lines.find(
      (x) => x.name.endsWith(`:${name}`) || x.name.endsWith(name),
    );
  if (!l)
    throw new KernelError(
      "bridge.line",
      `no line "${name}" on that body`,
      op,
      `one of: ${body.lines
        .map((x) => x.name)
        .slice(0, 12)
        .join(", ")}`,
    );
  return l;
}

/** A line's height (axis 1) and its other coordinate (axis 0) at z, held at its ends outside its run. */
function lineAt(l: NamedLine, z: number): { x: number; y: number } {
  const P = l.points;
  let best: { x: number; y: number } | null = null;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1];
    const b = P[i];
    if ((a[2] - z) * (b[2] - z) <= 0 && a[2] !== b[2]) {
      const f = (z - a[2]) / (b[2] - a[2]);
      best = { x: a[0] + f * (b[0] - a[0]), y: a[1] + f * (b[1] - a[1]) };
      break;
    }
  }
  if (best) return best;
  const near = P.reduce((p, q) =>
    Math.abs(q[2] - z) < Math.abs(p[2] - z) ? q : p,
  );
  return { x: near[0], y: near[1] };
}

/** Build a bridge between two bodies (see the module comment). */
export function buildBridge(
  op: string,
  spec: BridgeSpec,
  from: SoftBody,
  to: SoftBody | null,
  opts: { refs: References },
): SoftBody {
  const along = spec.along ?? "x";
  // stations close enough for the blends (three in the shortest)
  const shortest = Math.min(
    spec.from?.blend ?? Infinity,
    spec.to?.blend ?? Infinity,
  );
  const base = buildFromViews(
    op,
    {
      ...spec,
      along,
      ...(Number.isFinite(shortest) && spec.spacing === undefined
        ? { spacing: shortest / 3 }
        : {}),
    } as FromViewsSpec,
    opts,
  ) as SoftBody & {
    span: { stations: { s: number; mid: number }[] };
  };
  const st = base.span.stations;
  const sAx = along === "x" ? 0 : 1;
  const hAx = along === "x" ? 1 : 0;
  // the end stations, exact (the info rounds them)
  let s0 = Infinity;
  let s1 = -Infinity;
  for (let i = sAx; i < base.mesh.positions.length; i += 3) {
    s0 = Math.min(s0, base.mesh.positions[i]);
    s1 = Math.max(s1, base.mesh.positions[i]);
  }
  const span = Math.abs(s1 - s0);
  // which end is inner: the one nearer the first body
  const centreOf = (b: SoftBody) => {
    const P = b.mesh.positions;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = sAx; i < P.length; i += 3) {
      lo = Math.min(lo, P[i]);
      hi = Math.max(hi, P[i]);
    }
    return (lo + hi) / 2;
  };
  const cf = centreOf(from);
  const innerAt0 = Math.abs(cf - s0) <= Math.abs(cf - s1);
  const ends = [
    {
      key: "from" as const,
      body: from,
      end: spec.from ?? {},
      s: innerAt0 ? s0 : s1,
      mid: innerAt0 ? st[0].mid : st[st.length - 1].mid,
    },
    ...(to
      ? [
          {
            key: "to" as const,
            body: to,
            end: spec.to ?? {},
            s: innerAt0 ? s1 : s0,
            mid: innerAt0 ? st[st.length - 1].mid : st[0].mid,
          },
        ]
      : []),
  ];
  const out: SoftBody = {
    ...base,
    mesh: { ...base.mesh, positions: Float64Array.from(base.mesh.positions) },
  };
  const words: string[] = [];
  let cur = out;
  for (const e of ends) {
    const L = e.end.blend ?? span / 4;
    if (!(L > 0))
      throw new KernelError(
        "bridge.blend",
        `the ${e.key} end's blend must be over 0 m`,
        op,
        `{ "${e.key}": { "blend": ${r3(span / 4)} } }`,
      );
    // the end's middle follows the line's height along the chord, blended over the blend length
    if (e.end.line) {
      const l = lineOf(e.body, e.end.line, op);
      const P = cur.mesh.positions;
      let most = 0;
      for (let i = 0; i < P.length; i += 3) {
        const d = Math.abs(P[i + sAx] - e.s);
        if (d >= L) continue;
        const w = 1 - smooth(d / L);
        const want = lineAt(l, P[i + 2]);
        const dy = (along === "x" ? want.y : want.x) - e.mid;
        P[i + hAx] += w * dy;
        most = Math.max(most, Math.abs(w * dy));
      }
      const ck = checkMesh(cur.mesh);
      words.push(
        `${e.key} end follows ${l.name} (middle moved at most ${r3(most)} m)${ck.ok ? "" : `; NOT valid after this step: ${ck.message}`}`,
      );
    }
    // the end onto the body's surface along the span: one move per chord position (the upper and
    // lower sides of a thin section move together, so they never cross), the largest that brings
    // every end vertex at that chord onto the surface (no gap), blended to nothing over L
    const other = e.key === "from" ? (innerAt0 ? s1 : s0) : innerAt0 ? s0 : s1;
    const sign = Math.sign(e.s - other) || 1;
    const P = cur.mesh.positions;
    const reach = span + 20;
    const endV: number[] = [];
    for (let i = 0; i < P.length; i += 3)
      if (Math.abs(P[i + sAx] - e.s) < 1e-6) endV.push(i);
    const moveOf = (i: number): number | null => {
      const p: Vec3 = [P[i], P[i + 1], P[i + 2]];
      const ahead = p.slice() as Vec3;
      ahead[sAx] += sign * reach;
      const hits = rayCast(e.body.mesh, p, ahead);
      if (hits.length % 2 === 0 && hits.length) return hits[0].distance;
      if (hits.length % 2 === 1) {
        // inside: back out onto the surface
        const back = p.slice() as Vec3;
        back[sAx] -= sign * reach;
        const b = rayCast(e.body.mesh, p, back);
        return b.length ? -b[0].distance : 0;
      }
      return null;
    };
    const byZ = new Map<number, number>();
    let missed = 0;
    for (const i of endV) {
      const t = moveOf(i);
      if (t === null) {
        missed++;
        continue;
      }
      const z = Math.round(P[i + 2] * 1e5) / 1e5;
      byZ.set(z, Math.max(byZ.get(z) ?? -Infinity, t));
    }
    // past the surface by the stated depth, so a join overlaps instead of touching
    const sink = e.end.into ?? 0.02;
    for (const [z, t] of byZ) byZ.set(z, t + sink);
    const zs = [...byZ.keys()].sort((a, b) => a - b);
    if (!zs.length)
      throw new KernelError(
        "bridge.miss",
        `the ${e.key} end does not meet the ${e.key === "from" ? "first" : "second"} body along ${along}`,
        op,
        "check that the plan's end lies against that body (or give the bodies in the order first, second)",
      );
    const moveAt = (z: number): number => {
      if (z <= zs[0]) return byZ.get(zs[0]) as number;
      if (z >= zs[zs.length - 1]) return byZ.get(zs[zs.length - 1]) as number;
      for (let k = 1; k < zs.length; k++)
        if (z <= zs[k]) {
          const f = (z - zs[k - 1]) / (zs[k] - zs[k - 1]);
          const a = byZ.get(zs[k - 1]) as number;
          const b = byZ.get(zs[k]) as number;
          return a + f * (b - a);
        }
      return 0;
    };
    // a move into the body extends the end only (over the gap to the next station, so the plan
    // stays as drawn: the stations move apart and never fold); a move back out of the body fades
    // over the blend, which must be at least 1.6 times that move (the blend's steepest slope is
    // 1.5): the shortest valid blend is stated, and used when clamp is true
    let gap = Infinity;
    for (let i = sAx; i < P.length; i += 3) {
      const d = Math.abs(P[i] - e.s);
      if (d > 1e-5) gap = Math.min(gap, d);
    }
    const Lin = Math.min(L, gap * 0.999);
    let deepest = 0;
    for (const z of zs) deepest = Math.max(deepest, byZ.get(z) as number);
    let need = 0;
    for (const z of zs) need = Math.max(need, -1.6 * (byZ.get(z) as number));
    let Lu = L;
    if (L < need) {
      const fit = Math.min(need, span * 0.95);
      if (spec.clamp) {
        Lu = fit;
        words.push(
          `the ${e.key} end's blend of ${r3(L)} m is shorter than backing ${r3(need / 1.6)} m out of the body allows (stations fold over each other below ${r3(need)} m); lengthened to ${r3(fit)} m`,
        );
      } else
        words.push(
          `warning: the ${e.key} end's blend of ${r3(L)} m is shorter than backing ${r3(need / 1.6)} m out of the body allows; the shortest that keeps the stations in order is ${r3(fit)} m (clamp: true uses it)`,
        );
    }
    let most = 0;
    let moved = 0;
    for (let i = 0; i < P.length; i += 3) {
      const d = Math.abs(P[i + sAx] - e.s);
      // into the body: the whole end by its largest move (one straight extension; different moves
      // along the chord warp the long side faces of a thin section into each other)
      const m0 = moveAt(P[i + 2]);
      const m = m0 >= 0 ? deepest : m0;
      const Lv = m >= 0 ? Lin : Lu;
      if (d >= Lv) continue;
      const t = m * (1 - smooth(d / Lv));
      P[i + sAx] += sign * t;
      most = Math.max(most, Math.abs(t));
      if (Math.abs(t) > 1e-6) moved++;
    }
    cur.mesh.check = checkMesh(cur.mesh);
    words.push(
      `${e.key} end onto ${e.body.mesh.regions[0]?.op ?? "the body"}'s surface (into it over ${r3(Lin)} m, out of it over ${r3(Lu)} m): ${moved} vertices moved, most ${r3(most)} m${missed ? `, ${missed} end vertices miss it (the end is wider than the body there)` : ""}`,
    );
  }
  delete cur.structure;
  delete cur.param;
  cur.report = [
    `bridge ${op}: ${cur.mesh.check?.ok ? "closed and valid" : `NOT valid: ${cur.mesh.check?.message ?? ""}`}; inner end on the first body${to ? ", outer end on the second" : ""}`,
    ...words,
    ...base.report,
  ];
  return cur;
}
