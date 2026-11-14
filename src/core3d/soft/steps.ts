// Stepped bodies: at a stated station along z the section changes at once to another section, so
// the body has a wall there facing along the axis, with a sharp crease all round. The body is
// built as pieces between the steps (each a skin through lines, or a prism of stated corners) whose
// flat ends meet at the step; the two flat ends are taken out and the wall is the part of either
// end the other does not cover (where only the piece before has material the wall faces +z,
// where only the piece after has it, -z). Where the two outlines share an edge, the sides run on
// with no wall. Edges of the sides that the other outline crosses are split there, so the result
// is one closed mesh. Faceting facets each piece and stitches again.
import { checkMesh, weldMap } from "../kernel/mesh/validity.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import { metres } from "./geom.ts";
import type { V2 } from "./geom.ts";
import { triangulatePolygon, type P2 } from "./cdt.ts";
import { remeshFlats } from "./flat-remesh.ts";
import type { NamedLine, SoftBody } from "./types.ts";
import { autoStations, type UnderSpec } from "./through.ts";
import type { SkinSpec } from "./skin.ts";

/** One step of a body through lines: from `at` on, the section follows other lines or corners. */
export interface StepSpec {
  /** Station along z where the section changes, metres. */
  at: number;
  /** Lines the section follows from here (default the body's own `through`). */
  through?: string[];
  /** Or the section from here as stated corners [x, y], metres (x >= 0 when the body is mirrored). */
  corners?: V2[];
  /** With `corners`: the corners at the next step or the end (default the same corners). */
  to?: V2[];
  /** What lies below the lines from here (default the body's). */
  under?: UnderSpec;
  /** Name of the step (default step1, step2, ...): the wall is `<op>:<name>.wall`. */
  name?: string;
}

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("skin.steps" as never, cause, place, retry);

type Welded = {
  P: Vec3[];
  T: number[];
  R: number[];
  regions: RegionMesh["regions"];
  hard: [number, number][];
};

function welded(m: RegionMesh): Welded {
  const w = weldMap(m);
  const P: Vec3[] = [];
  for (let v = 0; v < m.positions.length / 3; v++)
    P.push([
      m.positions[v * 3],
      m.positions[v * 3 + 1],
      m.positions[v * 3 + 2],
    ]);
  const hard: [number, number][] = [];
  for (let i = 0; i < m.hardEdges.length; i += 2)
    hard.push([w[m.hardEdges[i]], w[m.hardEdges[i + 1]]]);
  return {
    P,
    T: Array.from(m.triangles, (v) => w[v]),
    R: Array.from(m.region),
    regions: m.regions,
    hard,
  };
}

function inside(q: P2, segs: [P2, P2][]): boolean {
  let c = false;
  for (const [A, B] of segs)
    if (A[1] > q[1] !== B[1] > q[1]) {
      const x = A[0] + ((q[1] - A[1]) * (B[0] - A[0])) / (B[1] - A[1]);
      if (x > q[0]) c = !c;
    }
  return c;
}

/**
 * Stitches body `b` (its flat start end lies in the plane z) onto body `a` (its flat end lies in
 * that plane): both ends go, the wall between the two outlines is made, region `wall`. Returns
 * the mesh, the wall's border lines and the wall's area.
 */
export function stitchAt(
  a: RegionMesh,
  b: RegionMesh,
  z: number,
  wall: string,
  op: string,
): { mesh: RegionMesh; rims: Vec3[][]; area: number } {
  const A = welded(a);
  const B = welded(b);
  const eps = 1e-6;
  // the end triangles: all corners in the plane, facing +z (a) or -z (b)
  const capOf = (W: Welded, sign: number) => {
    const cap = new Set<number>();
    for (let t = 0; t < W.T.length / 3; t++) {
      const [p, q, r] = [W.T[t * 3], W.T[t * 3 + 1], W.T[t * 3 + 2]];
      if (![p, q, r].every((v) => Math.abs(W.P[v][2] - z) < eps)) continue;
      const nz =
        (W.P[q][0] - W.P[p][0]) * (W.P[r][1] - W.P[p][1]) -
        (W.P[q][1] - W.P[p][1]) * (W.P[r][0] - W.P[p][0]);
      if (nz * sign > 0) cap.add(t);
    }
    if (!cap.size)
      throw fail(
        `no flat end at z ${metres(z)}`,
        `${op} step at z ${metres(z)}`,
        "a step lies between the body's ends, at a station of its own",
      );
    // rim: directed edges of the end with no end triangle across
    const de = new Set<string>();
    for (const t of cap)
      for (let k = 0; k < 3; k++)
        de.add(`${W.T[t * 3 + k]},${W.T[t * 3 + ((k + 1) % 3)]}`);
    const rim: [number, number][] = [];
    for (const t of cap)
      for (let k = 0; k < 3; k++) {
        const x = W.T[t * 3 + k];
        const y = W.T[t * 3 + ((k + 1) % 3)];
        if (!de.has(`${y},${x}`)) rim.push([x, y]);
      }
    return { cap, rim };
  };
  const ca = capOf(A, 1);
  const cb = capOf(B, -1);
  // points of both rims, merged where they coincide
  const pts: P2[] = [];
  const key = (p: Vec3) =>
    `${Math.round(p[0] / eps)},${Math.round(p[1] / eps)}`;
  const at = new Map<string, number>();
  const pointOf = (p: Vec3): number => {
    const k = key(p);
    let i = at.get(k);
    if (i === undefined) {
      for (const [kk, ii] of at) {
        const q = pts[ii];
        if (Math.hypot(q[0] - p[0], q[1] - p[1]) < eps) {
          i = ii;
          void kk;
          break;
        }
      }
    }
    if (i === undefined) {
      i = pts.push([p[0], p[1]]) - 1;
      at.set(k, i);
    }
    return i;
  };
  const aPt = new Map<number, number>();
  const bPt = new Map<number, number>();
  for (const [x, y] of ca.rim) {
    aPt.set(x, pointOf(A.P[x]));
    aPt.set(y, pointOf(A.P[y]));
  }
  for (const [x, y] of cb.rim) {
    bPt.set(x, pointOf(B.P[x]));
    bPt.set(y, pointOf(B.P[y]));
  }
  const segA: [number, number][] = ca.rim.map(([x, y]) => [
    aPt.get(x)!,
    aPt.get(y)!,
  ]);
  const segB: [number, number][] = cb.rim.map(([x, y]) => [
    bPt.get(x)!,
    bPt.get(y)!,
  ]);
  // where the outlines cross or touch: points on both
  const on: Map<string, number[]> = new Map();
  const addOn = (s: [number, number], p: number) => {
    const k = `${s[0]},${s[1]}`;
    const l = on.get(k) ?? [];
    if (!l.includes(p) && p !== s[0] && p !== s[1]) l.push(p);
    on.set(k, l);
  };
  const orient = (p: P2, q: P2, r: P2) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const onSeg = (p: P2, s: [P2, P2]) => {
    const [u, w] = s;
    const l = Math.hypot(w[0] - u[0], w[1] - u[1]);
    if (Math.abs(orient(u, w, p)) / (l || 1) > eps) return false;
    const d = (p[0] - u[0]) * (w[0] - u[0]) + (p[1] - u[1]) * (w[1] - u[1]);
    return d > eps * l && d < l * l - eps * l;
  };
  for (const sa of segA)
    for (const sb of segB) {
      const [a0, a1] = [pts[sa[0]], pts[sa[1]]];
      const [b0, b1] = [pts[sb[0]], pts[sb[1]]];
      for (const p of sb) if (onSeg(pts[p], [a0, a1])) addOn(sa, p);
      for (const p of sa) if (onSeg(pts[p], [b0, b1])) addOn(sb, p);
      const o1 = orient(a0, a1, b0);
      const o2 = orient(a0, a1, b1);
      const o3 = orient(b0, b1, a0);
      const o4 = orient(b0, b1, a1);
      const la = Math.hypot(a1[0] - a0[0], a1[1] - a0[1]);
      const lb = Math.hypot(b1[0] - b0[0], b1[1] - b0[1]);
      if (
        o1 * o2 < 0 &&
        o3 * o4 < 0 &&
        Math.abs(o1) / la > eps &&
        Math.abs(o2) / la > eps &&
        Math.abs(o3) / lb > eps &&
        Math.abs(o4) / lb > eps
      ) {
        const r = o3 / (o3 - o4);
        const p = pointOf([
          a0[0] + r * (a1[0] - a0[0]),
          a0[1] + r * (a1[1] - a0[1]),
          z,
        ]);
        addOn(sa, p);
        addOn(sb, p);
      }
    }
  const pieces = (s: [number, number]) => {
    const l = (on.get(`${s[0]},${s[1]}`) ?? []).slice();
    const p0 = pts[s[0]];
    l.sort(
      (x, y) =>
        Math.hypot(pts[x][0] - p0[0], pts[x][1] - p0[1]) -
        Math.hypot(pts[y][0] - p0[0], pts[y][1] - p0[1]),
    );
    return [s[0], ...l, s[1]];
  };
  const segs = new Map<string, [number, number]>();
  for (const s of [...segA, ...segB]) {
    const c = pieces(s);
    for (let i = 0; i + 1 < c.length; i++) {
      const u = Math.min(c[i], c[i + 1]);
      const w = Math.max(c[i], c[i + 1]);
      segs.set(`${u},${w}`, [c[i], c[i + 1]]);
    }
  }
  const polyA: [P2, P2][] = segA.map(([x, y]) => [pts[x], pts[y]]);
  const polyB: [P2, P2][] = segB.map(([x, y]) => [pts[x], pts[y]]);
  const res = triangulatePolygon(
    pts,
    pts.map(([x, y]) => [x, y, z] as Vec3),
    [],
    { segments: [...segs.values()], goal: 0 },
  );
  if (!res)
    throw fail(
      `the two sections at z ${metres(z)} could not be joined by a wall (an outline touches itself)`,
      `${op} step at z ${metres(z)}`,
      "state sections whose outlines are simple polygons",
    );
  // the wall: what one outline covers and the other does not
  const wallTris: [number, number, number][] = [];
  let area = 0;
  for (const [x, y, w] of res.tris) {
    const c: P2 = [
      (res.pts[x][0] + res.pts[y][0] + res.pts[w][0]) / 3,
      (res.pts[x][1] + res.pts[y][1] + res.pts[w][1]) / 3,
    ];
    const ia = inside(c, polyA);
    const ib = inside(c, polyB);
    if (ia === ib) continue;
    const ar =
      ((res.pts[y][0] - res.pts[x][0]) * (res.pts[w][1] - res.pts[x][1]) -
        (res.pts[y][1] - res.pts[x][1]) * (res.pts[w][0] - res.pts[x][0])) /
      2;
    area += Math.abs(ar);
    wallTris.push(ia ? [x, y, w] : [x, w, y]);
  }
  // one vertex list: a's corners, b's corners, new points; rim points shared
  const P: Vec3[] = [];
  const T: number[] = [];
  const R: number[] = [];
  const names: string[] = [];
  const regionIndex = new Map<string, number>();
  const regions: RegionMesh["regions"] = [];
  const reg = (r: { name: string; op: string }) => {
    let i = regionIndex.get(r.name);
    if (i === undefined) {
      i = regions.push(r) - 1;
      regionIndex.set(r.name, i);
      names.push(r.name);
    }
    return i;
  };
  const ptVert = new Map<number, number>();
  const aMap = A.P.map((p, v) => {
    const pi = aPt.get(v);
    const g = P.push(p) - 1;
    if (pi !== undefined) ptVert.set(pi, g);
    return g;
  });
  const bMap = B.P.map((p, v) => {
    const pi = bPt.get(v);
    if (pi !== undefined && ptVert.has(pi)) return ptVert.get(pi)!;
    const g = P.push(p) - 1;
    if (pi !== undefined) ptVert.set(pi, g);
    return g;
  });
  const vOf = (pi: number) => {
    let g = ptVert.get(pi);
    if (g === undefined) {
      g = P.push([res.pts[pi][0], res.pts[pi][1], z]) - 1;
      ptVert.set(pi, g);
    }
    return g;
  };
  const hard = new Set<string>();
  const hk = (u: number, w: number) => (u < w ? `${u},${w}` : `${w},${u}`);
  // the sides of each piece, rim edges split where the other outline meets them
  const addSides = (
    W: Welded,
    cap: Set<number>,
    map: number[],
    rimPts: Map<number, number>,
    rimSegs: [number, number][],
    rimEdges: [number, number][],
  ) => {
    const split = new Map<string, number[]>();
    rimEdges.forEach(([x, y], i) => {
      const c = pieces(rimSegs[i]);
      split.set(`${x},${y}`, c.map(vOf));
    });
    for (let t = 0; t < W.T.length / 3; t++) {
      if (cap.has(t)) continue;
      const v = [W.T[t * 3], W.T[t * 3 + 1], W.T[t * 3 + 2]];
      const r = reg(W.regions[W.R[t]]);
      // a side triangle on a rim edge holds it reversed (y -> x)
      let done = false;
      for (let k = 0; k < 3 && !done; k++) {
        const p = v[k];
        const q = v[(k + 1) % 3];
        const o = v[(k + 2) % 3];
        const c = split.get(`${q},${p}`);
        if (!c || c.length <= 2) continue;
        const chain = c.slice().reverse();
        for (let j = 0; j + 1 < chain.length; j++)
          (T.push(chain[j], chain[j + 1], map[o]), R.push(r));
        done = true;
      }
      if (!done) {
        T.push(map[v[0]], map[v[1]], map[v[2]]);
        R.push(r);
      }
    }
    void rimPts;
    for (const [u, w] of W.hard) hard.add(hk(map[u], map[w]));
  };
  addSides(A, ca.cap, aMap, aPt, segA, ca.rim);
  addSides(B, cb.cap, bMap, bPt, segB, cb.rim);
  const wr = reg({ name: `${op}:${wall}.wall`, op });
  const wallSet = new Set<string>();
  for (const [x, y, w] of wallTris) {
    T.push(vOf(x), vOf(y), vOf(w));
    R.push(wr);
    for (const [u, q] of [
      [x, y],
      [y, w],
      [w, x],
    ])
      wallSet.add(`${u},${q}`);
  }
  // the wall's border: creases all round
  const rimEdges: [number, number][] = [];
  for (const [x, y, w] of wallTris)
    for (const [u, q] of [
      [x, y],
      [y, w],
      [w, x],
    ])
      if (!wallSet.has(`${q},${u}`)) {
        rimEdges.push([vOf(u), vOf(q)]);
        hard.add(hk(vOf(u), vOf(q)));
      }
  // border loops as lines
  const nextOf = new Map<number, number>();
  for (const [u, q] of rimEdges) nextOf.set(u, q);
  const rims: Vec3[][] = [];
  const seen = new Set<number>();
  for (const s of nextOf.keys()) {
    if (seen.has(s)) continue;
    const line: Vec3[] = [];
    let v: number | undefined = s;
    while (v !== undefined && !seen.has(v)) {
      seen.add(v);
      line.push(P[v]);
      v = nextOf.get(v);
    }
    line.push(line[0]);
    rims.push(line);
  }
  const he: number[] = [];
  for (const k of hard) {
    const [u, w] = k.split(",").map(Number);
    he.push(u, w);
  }
  // compact (b's merged rim corners leave unused slots)
  const used = new Map<number, number>();
  const pos: number[] = [];
  const tris: number[] = [];
  for (const v of T) {
    let n = used.get(v);
    if (n === undefined) {
      n = pos.length / 3;
      used.set(v, n);
      pos.push(...P[v]);
    }
    tris.push(n);
  }
  // hard edges that are still edges (a split rim edge is no longer one)
  const edges = new Set<string>();
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) edges.add(hk(T[t + k], T[t + ((k + 1) % 3)]));
  const hardOut: number[] = [];
  for (let i = 0; i < he.length; i += 2) {
    const u = used.get(he[i]);
    const w = used.get(he[i + 1]);
    if (u !== undefined && w !== undefined && edges.has(hk(he[i], he[i + 1])))
      hardOut.push(u, w);
  }
  const mesh: RegionMesh = {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from(tris),
    region: Uint32Array.from(R),
    regions,
    hardEdges: Uint32Array.from(hardOut),
  };
  // the wall meshed again as a whole (mirror exact when the body is)
  const f = remeshFlats(mesh, { force: [wr] });
  const out = f.mesh;
  out.check = checkMesh(out);
  if (!out.check.ok) {
    mesh.check = checkMesh(mesh);
    return { mesh, rims, area };
  }
  return { mesh: out, rims, area };
}

/** Lines of a piece, with roles renamed for a piece after a step. */
export function prefixLines(
  lines: NamedLine[],
  op: string,
  pre: string,
): NamedLine[] {
  if (!pre) return lines;
  return lines.map((l) => ({
    ...l,
    name: l.name.startsWith(`${op}:`)
      ? `${op}:${pre}.${l.name.slice(op.length + 1)}`
      : l.name,
  }));
}

/** Region names of a piece after a step get the step's name in front of their role. */
export function prefixRegions(
  body: SoftBody,
  op: string,
  pre: string,
): SoftBody {
  if (!pre) return body;
  return {
    ...body,
    mesh: {
      ...body.mesh,
      regions: body.mesh.regions.map((r) =>
        r.name.startsWith(`${op}:`)
          ? { ...r, name: `${op}:${pre}.${r.name.slice(op.length + 1)}` }
          : r,
      ),
    },
    lines: prefixLines(body.lines, op, pre),
  };
}

/**
 * A body through lines with steps (SkinSpec.steps): pieces between the steps, each its own skin,
 * stitched at the steps. `build` is buildSkin (passed in, skin.ts imports this file).
 */
export function buildStepped(
  op: string,
  spec: SkinSpec,
  build: (op: string, spec: SkinSpec) => SoftBody,
): SoftBody {
  const steps = (spec.steps ?? []).slice().sort((x, y) => x.at - y.at);
  const lines = spec.lines ?? {};
  const used = new Set<string>([
    ...(spec.through ?? []),
    ...steps.flatMap((s) => s.through ?? []),
  ]);
  let lo = Infinity;
  let hi = -Infinity;
  for (const n of used) {
    const l = lines[n];
    if (!l)
      throw fail(
        `no lifted line "${n}"`,
        `${op} steps`,
        `lines: { "${n}": [[x,y,z], ...] }; known: ${Object.keys(lines).slice(0, 20).join(", ")}`,
      );
    for (const p of l) {
      lo = Math.min(lo, p[2]);
      hi = Math.max(hi, p[2]);
    }
  }
  if (!Number.isFinite(lo))
    throw fail(
      "a stepped body needs lines through its first piece",
      `${op} steps`,
      'through: ["spine", "chine"], lines: {...}, steps: [{ at: z, corners: [[x, y], ...] }]',
    );
  const names = steps.map((s, i) => s.name ?? `step${i + 1}`);
  steps.forEach((s, i) => {
    if (!(s.at > lo + 1e-6 && s.at < hi - 1e-6))
      throw fail(
        `${names[i]} at z ${metres(s.at)} lies outside the body (z ${metres(lo)} to ${metres(hi)})`,
        `${op} ${names[i]}`,
        `a step between the ends, at: ${((lo + hi) / 2).toFixed(2)}`,
      );
    if (i && s.at - steps[i - 1].at < 1e-3)
      throw fail(
        `${names[i]} lies on ${names[i - 1]} (z ${metres(s.at)})`,
        `${op} ${names[i]}`,
        "give each step its own station",
      );
  });
  const zs = [lo, ...steps.map((s) => s.at), hi];
  const mirror = spec.mirror !== false;
  const pieces: SoftBody[] = [];
  const report: string[] = [];
  for (let i = 0; i + 1 < zs.length; i++) {
    const z0 = zs[i];
    const z1 = zs[i + 1];
    const st = i ? steps[i - 1] : null;
    const ends = {
      start: i === 0 ? spec.ends?.start : ("flat" as const),
      end: i === zs.length - 2 ? spec.ends?.end : ("flat" as const),
    };
    let piece: SoftBody;
    if (st?.corners) {
      const full = (cs: V2[]): V2[] => {
        if (!mirror) return cs;
        const back = cs
          .slice()
          .reverse()
          .filter((c) => Math.abs(c[0]) > 1e-9)
          .map((c) => [-c[0], c[1]] as V2);
        return [...cs, ...back];
      };
      piece = build(op, {
        spine: { start: [0, 0, z0], dir: [0, 0, 1], length: z1 - z0 },
        sections: [
          { at: 0, shape: "polygon", points: full(st.corners) },
          { at: z1 - z0, shape: "polygon", points: full(st.to ?? st.corners) },
        ],
        ends,
        detail: spec.detail,
      });
    } else {
      const through = st?.through ?? spec.through ?? [];
      const own = through.map((n) => lines[n]);
      const inner = (spec.stations ?? autoStations(own)).filter(
        (z) => z > z0 + 1e-3 && z < z1 - 1e-3,
      );
      piece = build(op, {
        sections: [],
        through,
        lines,
        stations: [z0, ...inner, z1],
        under: st?.under ?? spec.under,
        mirror: spec.mirror,
        between: spec.between,
        crown: spec.crown,
        flank: spec.flank,
        ends,
        detail: spec.detail,
      });
    }
    pieces.push(prefixRegions(piece, op, i ? names[i - 1] : ""));
    report.push(...piece.report.slice(1));
  }
  const s = stitchPieces(
    op,
    pieces,
    steps.map((st, i) => ({ at: st.at, name: names[i] })),
  );
  const ok = s.mesh.check?.ok ?? checkMesh(s.mesh).ok;
  return {
    mesh: s.mesh,
    lines: s.lines,
    landmarks: [],
    report: [
      `skin ${op}: ${ok ? "closed and valid" : `NOT valid (${s.mesh.check?.message})`}, ${s.mesh.triangles.length / 3} triangles, ${pieces.length} pieces between ${steps.length} steps (z ${zs.map((z) => z.toFixed(2)).join(", ")} m).`,
      ...s.report,
      ...report,
    ],
    structure: {
      kind: "stepped",
      op,
      parts: pieces,
      steps: steps.map((st, i) => ({ at: st.at, name: names[i] })),
    },
  };
}

/** The pieces stitched at their steps: one body. */
export function stitchPieces(
  op: string,
  pieces: SoftBody[],
  steps: { at: number; name: string }[],
): { mesh: RegionMesh; lines: NamedLine[]; report: string[] } {
  let mesh = pieces[0].mesh;
  const lines: NamedLine[] = [...pieces[0].lines];
  const report: string[] = [];
  for (let i = 0; i < steps.length; i++) {
    const s = stitchAt(
      mesh,
      pieces[i + 1].mesh,
      steps[i].at,
      steps[i].name,
      op,
    );
    mesh = s.mesh;
    lines.push(...pieces[i + 1].lines);
    s.rims.forEach((r, j) =>
      lines.push({
        name: `${op}:rim.${steps[i].name}${j ? `.${j + 1}` : ""}`,
        kind: "rim",
        points: r,
      }),
    );
    report.push(
      `${steps[i].name} at z ${metres(steps[i].at)}: wall ${s.area.toFixed(3)} m2 facing along the axis, crease all round (region ${op}:${steps[i].name}.wall).`,
    );
  }
  return { mesh, lines, report };
}
