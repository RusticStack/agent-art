// A plate with an edge per side: `edge: [{ side, taper | chamfer | square }]`. Sides are numbered
// from 1 in the order the outline was stated (side 1 runs from corner 1 to corner 2) and named
// where the tool can tell: `root` nearest the centre plane and `tip` farthest (a plate standing on
// the centre plane: lowest and highest), then `leading` the side facing most to the front (+Z)
// and `trailing` most to the back, each only when it faces that way by more than 60 degrees off
// the span. Sides not listed stay square.
//
// Each side is a flat edge face in its own vertical plane; a tapered or chamfered side also has a
// bevel face on top and bottom running from the top face's border (the face is inset by the
// side's own amount) down to the side's rim. Where two sides meet with different rims, a small
// flat corner face closes between their bevels; a square side next to a bevelled one has its
// corner cut by that bevel, as a box with one chamfered edge. Closed and valid by construction.
//
// Regions `<op>:top`, `<op>:bottom`, `<op>:edge.<side>`, `<op>:bevel.top.<side>`,
// `<op>:bevel.bottom.<side>` (side: its name, else `side<n>`). Every face border is a hard edge.
import { afterOp } from "../kernel/mesh/solid.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { earClip } from "./cap.ts";
import {
  add,
  at3,
  cross,
  dot,
  len,
  metres,
  mul,
  norm,
  signedVolume,
  sub,
} from "./geom.ts";
import type { V2 } from "./geom.ts";
import {
  fail,
  plateFrame,
  selfCrossing,
  thicknessRule,
  type PlateSideEdge,
  type PlateSpec,
} from "./plate.ts";
import type { NamedLine, SoftBody } from "./types.ts";

type SideRule = { d: number; rim: (h: number) => number; words: string };

/** Names of the ring's sides (index by ring side), and the words for how they were found. */
function nameSides(
  ring: V2[],
  W: (q: V2, i: number) => Vec3,
  N: Vec3,
  e1: Vec3,
  e2: Vec3,
): { names: (string | null)[]; how: string } {
  const n = ring.length;
  const mids = ring.map((_, i) => {
    const a = W(ring[i], i);
    const b = W(ring[(i + 1) % n], (i + 1) % n);
    return mul(add(a, b), 0.5);
  });
  const outs = ring.map((q, i) => {
    const r = ring[(i + 1) % n];
    const ex = r[0] - q[0];
    const ey = r[1] - q[1];
    const l = Math.hypot(ex, ey) || 1;
    return norm(add(mul(e1, ey / l), mul(e2, -ex / l)));
  });
  const names: (string | null)[] = ring.map(() => null);
  const x: Vec3 = [1, 0, 0];
  const onCentre = len(sub(x, mul(N, dot(x, N)))) <= 0.3;
  const span = onCentre
    ? mids.map((m) => m[1])
    : mids.map((m) => Math.abs(m[0]));
  let lo = 0;
  let hi = 0;
  span.forEach((s, i) => {
    if (s < span[lo]) lo = i;
    if (s > span[hi]) hi = i;
  });
  if (lo !== hi) {
    names[lo] = "root";
    names[hi] = "tip";
  }
  const fz = outs.map((o) => o[2]);
  let lead = -1;
  let trail = -1;
  fz.forEach((z, i) => {
    if (names[i]) return;
    if (z > 0.5 && (lead < 0 || z > fz[lead])) lead = i;
    if (z < -0.5 && (trail < 0 || z < fz[trail])) trail = i;
  });
  if (lead >= 0) names[lead] = "leading";
  if (trail >= 0) names[trail] = "trailing";
  return {
    names,
    how: onCentre
      ? "root lowest, tip highest (the plate stands on the centre plane); leading faces most to +Z, trailing to -Z"
      : "root nearest the centre plane, tip farthest; leading faces most to +Z, trailing to -Z",
  };
}

/** Triangles of a convex polygon (2D) without zero-area ones: a fan from a corner that allows it. */
function fanConvex(p: V2[]): [number, number, number][] {
  const n = p.length;
  const area = (a: V2, b: V2, c: V2) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  let scale = 0;
  for (const a of p)
    for (const b of p)
      scale = Math.max(scale, Math.hypot(a[0] - b[0], a[1] - b[1]));
  const tiny = 1e-9 * scale * scale;
  for (let s = 0; s < n; s++) {
    const t: [number, number, number][] = [];
    let ok = true;
    for (let k = 1; k + 1 < n; k++) {
      const a = s;
      const b = (s + k) % n;
      const c = (s + k + 1) % n;
      if (Math.abs(area(p[a], p[b], p[c])) <= tiny) {
        ok = false;
        break;
      }
      t.push([a, b, c]);
    }
    if (ok) return t;
  }
  return earClip(p);
}

/** Winds every triangle like its neighbours across shared edges (from the first triangle). */
function orient(tris: number[]): void {
  const nT = tris.length / 3;
  const byEdge = new Map<string, number[]>();
  for (let t = 0; t < nT; t++)
    for (let e = 0; e < 3; e++) {
      const a = tris[t * 3 + e];
      const b = tris[t * 3 + ((e + 1) % 3)];
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      (byEdge.get(k) ?? byEdge.set(k, []).get(k)!).push(t);
    }
  const done = new Uint8Array(nT);
  for (let s = 0; s < nT; s++) {
    if (done[s]) continue;
    done[s] = 1;
    const stack = [s];
    while (stack.length) {
      const t = stack.pop() as number;
      for (let e = 0; e < 3; e++) {
        const a = tris[t * 3 + e];
        const b = tris[t * 3 + ((e + 1) % 3)];
        for (const u of byEdge.get(a < b ? `${a},${b}` : `${b},${a}`) ?? []) {
          if (u === t || done[u]) continue;
          // u must use the edge as b -> a
          let same = false;
          for (let f = 0; f < 3; f++)
            if (tris[u * 3 + f] === a && tris[u * 3 + ((f + 1) % 3)] === b)
              same = true;
          if (same)
            [tris[u * 3 + 1], tris[u * 3 + 2]] = [
              tris[u * 3 + 2],
              tris[u * 3 + 1],
            ];
          done[u] = 1;
          stack.push(u);
        }
      }
    }
  }
}

/** A plate whose sides each have their own edge (see the file head). */
export function buildPlateSides(op: string, p: PlateSpec): SoftBody {
  const list = p.edge as PlateSideEdge[];
  const f = plateFrame(op, p);
  const { plane, N, e1, e2, height, src, n, mids } = f;
  const ring = f.ring;
  const th = thicknessRule(p.thickness, mids, N, op);
  const h = ring.map((_, i) => th.at(i));
  const shift = p.face === "top" ? -1 : p.face === "bottom" ? 1 : 0;
  // which stated side each ring side is: ring side i runs from ring corner i to i+1
  const reversed = f.reversed;
  const stated = ring.map((_, i) =>
    reversed ? src[(i + 1) % n] + 1 : src[i] + 1,
  );
  const W0 = (q: V2, i: number): Vec3 =>
    add(
      plane.centre,
      add(add(mul(e1, q[0]), mul(e2, q[1])), mul(N, height[i])),
    );
  const named = nameSides(ring, W0, N, e1, e2);
  const label = (i: number) => named.names[i] ?? `side${stated[i]}`;
  // the rule per ring side
  const rules: SideRule[] = ring.map(() => ({
    d: 0,
    rim: (hh: number) => hh / 2,
    words: "square",
  }));
  const used = new Set<number>();
  for (const e of list) {
    const i =
      typeof e.side === "number"
        ? stated.indexOf(e.side)
        : named.names.indexOf(e.side);
    if (i < 0)
      throw fail(
        `no side ${typeof e.side === "number" ? e.side : `"${e.side}"`} on this plate`,
        op,
        `side: one of ${ring.map((_, k) => `${stated[k]}${named.names[k] ? ` (${named.names[k]})` : ""}`).join(", ")}`,
      );
    if (used.has(i))
      throw fail(
        `side ${label(i)} is given twice`,
        op,
        "give each side once in the edge list",
      );
    used.add(i);
    if ("taper" in e && e.taper > 0) {
      const et = e.thickness;
      rules[i] = {
        d: e.taper,
        rim: (hh) => Math.min(hh, et ?? 0.2 * hh) / 2,
        words: `taper ${metres(e.taper)}`,
      };
    } else if ("chamfer" in e && e.chamfer > 0) {
      const c = e.chamfer;
      rules[i] = {
        d: c,
        rim: (hh) => Math.max(hh / 2 - c, 0.05 * hh),
        words: `chamfer ${metres(c)}`,
      };
    } else if (!("square" in e))
      throw fail(
        `side ${label(i)}: give taper, chamfer or square`,
        op,
        `{ side: ${JSON.stringify(e.side)}, taper: 0.2 }`,
      );
  }
  // inner corners: where the inset lines of the two sides meet
  const inset = (scale: number): V2[] =>
    ring.map((q, c) => {
      const a = (c - 1 + n) % n;
      const P0 = ring[a];
      const P1 = q;
      const P2 = ring[(c + 1) % n];
      const dirA: V2 = [P1[0] - P0[0], P1[1] - P0[1]];
      const dirB: V2 = [P2[0] - P1[0], P2[1] - P1[1]];
      const la = Math.hypot(dirA[0], dirA[1]) || 1;
      const lb = Math.hypot(dirB[0], dirB[1]) || 1;
      const nA: V2 = [-dirA[1] / la, dirA[0] / la];
      const nB: V2 = [-dirB[1] / lb, dirB[0] / lb];
      const dA = rules[a].d * scale;
      const dB = rules[c].d * scale;
      const pA: V2 = [P1[0] + nA[0] * dA, P1[1] + nA[1] * dA];
      const pB: V2 = [P1[0] + nB[0] * dB, P1[1] + nB[1] * dB];
      const den = dirA[0] * dirB[1] - dirA[1] * dirB[0];
      if (Math.abs(den) < 1e-12 * la * lb)
        return [P1[0] + nB[0] * dB, P1[1] + nB[1] * dB] as V2;
      const t = ((pB[0] - pA[0]) * dirB[1] - (pB[1] - pA[1]) * dirB[0]) / den;
      return [pA[0] + dirA[0] * t, pA[1] + dirA[1] * t] as V2;
    });
  let scale = 1;
  let inner = inset(1);
  const okRing = (r: V2[]) => {
    let a2 = 0;
    for (let i = 0; i < n; i++) {
      const a = r[i];
      const b = r[(i + 1) % n];
      a2 += a[0] * b[1] - b[0] * a[1];
    }
    return a2 > 0 && !selfCrossing(r);
  };
  for (let tries = 0; tries < 8 && !okRing(inner); tries++) {
    scale /= 2;
    inner = inset(scale);
  }
  if (!okRing(inner))
    throw fail(
      "the insets fold the faces at a narrow corner",
      op,
      "give smaller taper or chamfer amounts",
    );
  const D = rules.map((r) => r.d * scale);
  // vertices
  const pos: number[] = [];
  const V = (q: V2, i: number, off: number): number => {
    const w = add(W0(q, i), mul(N, off + (shift * h[i]) / 2));
    pos.push(w[0], w[1], w[2]);
    return pos.length / 3 - 1;
  };
  const ic: V2 = [
    inner.reduce((s, q) => s + q[0], 0) / n,
    inner.reduce((s, q) => s + q[1], 0) / n,
  ];
  const R = Math.max(
    ...inner.map((q) => Math.hypot(q[0] - ic[0], q[1] - ic[1])),
  );
  const dome = Math.min(1e-4, 0.01 * th.least);
  const domeAt = (i: number) =>
    dome *
    (1 - (Math.hypot(inner[i][0] - ic[0], inner[i][1] - ic[1]) / R) ** 2);
  const TI = ring.map((_, c) => V(inner[c], c, h[c] / 2 + domeAt(c)));
  const BI = ring.map((_, c) => V(inner[c], c, -h[c] / 2 - domeAt(c)));
  const rimAt = (s: number, c: number) =>
    D[s] > 0 ? rules[s].rim(h[c]) : h[c] / 2;
  // the column of rim points at each outline corner: height -> vertex
  const col = ring.map((q, c) => {
    const a = (c - 1 + n) % n;
    const m = new Map<number, number>();
    const hs: number[] = [];
    if (D[a] > 0) hs.push(rimAt(a, c));
    if (D[c] > 0) hs.push(rimAt(c, c));
    if (!hs.length) {
      m.set(h[c] / 2, TI[c]);
      m.set(-h[c] / 2, BI[c]);
      return m;
    }
    for (const x of hs) {
      const k = [...m.keys()].find((y) => Math.abs(y - x) < 1e-9);
      if (k !== undefined) continue;
      m.set(x, V(q, c, x));
      m.set(-x, V(q, c, -x));
    }
    return m;
  });
  const colAt = (c: number, x: number): number => {
    for (const [k, v] of col[c]) if (Math.abs(k - x) < 1e-9) return v;
    throw new Error(`plate-edges: no rim point at ${x} on corner ${c}`);
  };
  const P = (v: number): Vec3 => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  const tris: number[] = [];
  const reg: string[] = [];
  const hard: number[] = [];
  const face = (
    vs: number[],
    r: string,
    out: Vec3,
    tri: [number, number, number][],
  ) => {
    for (const [a, b, c] of tri) {
      let [x, y, z] = [vs[a], vs[b], vs[c]];
      const nn = cross(sub(P(y), P(x)), sub(P(z), P(x)));
      if (dot(nn, out) < 0) [y, z] = [z, y];
      tris.push(x, y, z);
      reg.push(r);
    }
  };
  const border = (vs: number[]) => {
    for (let i = 0; i < vs.length; i++)
      hard.push(vs[i], vs[(i + 1) % vs.length]);
  };
  // top and bottom faces
  const capTri = earClip(inner);
  face(TI, `${op}:top`, N, capTri);
  face(BI, `${op}:bottom`, mul(N, -1), capTri);
  border(TI);
  border(BI);
  const outOf = (j: number): Vec3 => {
    const q = ring[j];
    const r = ring[(j + 1) % n];
    const ex = r[0] - q[0];
    const ey = r[1] - q[1];
    const l = Math.hypot(ex, ey) || 1;
    return norm(add(mul(e1, ey / l), mul(e2, -ex / l)));
  };
  for (let j = 0; j < n; j++) {
    const k = (j + 1) % n;
    const out = outOf(j);
    const lb = label(j);
    // bevels
    if (D[j] > 0) {
      const top = [TI[j], TI[k], colAt(k, rimAt(j, k)), colAt(j, rimAt(j, j))];
      face(top, `${op}:bevel.top.${lb}`, add(out, N), [
        [0, 1, 2],
        [0, 2, 3],
      ]);
      border(top);
      const bot = [
        BI[j],
        BI[k],
        colAt(k, -rimAt(j, k)),
        colAt(j, -rimAt(j, j)),
      ];
      face(bot, `${op}:bevel.bottom.${lb}`, sub(out, N), [
        [0, 1, 2],
        [0, 2, 3],
      ]);
      border(bot);
    }
    // the edge face in the side's plane: corner j's column down, corner k's column up
    const ext = (c: number) =>
      D[j] > 0 ? rimAt(j, c) : Math.max(...col[c].keys());
    const down = (c: number) =>
      [...col[c].entries()]
        .filter(([x]) => Math.abs(x) <= ext(c) + 1e-12)
        .sort((a, b) => b[0] - a[0])
        .map(([, v]) => v);
    const poly: number[] = [];
    if (D[j] === 0) poly.push(TI[j]);
    poly.push(...down(j));
    if (D[j] === 0) poly.push(BI[j], BI[k]);
    poly.push(...down(k).reverse());
    if (D[j] === 0) poly.push(TI[k]);
    const vs = poly.filter((v, i) => v !== poly[(i + 1) % poly.length]);
    const q2: V2[] = vs.map((v) => {
      const d = sub(P(v), P(vs[0]));
      const along = norm(sub(W0(ring[k], k), W0(ring[j], j)));
      return [dot(d, along), dot(d, N)] as V2;
    });
    face(vs, `${op}:edge.${lb}`, out, fanConvex(q2));
    border(vs);
  }
  // corner faces between two bevels with different rims
  for (let c = 0; c < n; c++) {
    const a = (c - 1 + n) % n;
    if (!(D[a] > 0 && D[c] > 0)) continue;
    const ra = rimAt(a, c);
    const rc = rimAt(c, c);
    if (Math.abs(ra - rc) < 1e-9) continue;
    const out = norm(add(outOf(a), outOf(c)));
    const lb = label(rc < ra ? c : a);
    const t = [TI[c], colAt(c, ra), colAt(c, rc)];
    face(t, `${op}:bevel.top.${lb}`, add(out, N), [[0, 1, 2]]);
    border(t);
    const b = [BI[c], colAt(c, -ra), colAt(c, -rc)];
    face(b, `${op}:bevel.bottom.${lb}`, sub(out, N), [[0, 1, 2]]);
    border(b);
  }
  orient(tris);
  if (signedVolume(pos, tris) < 0)
    for (let t = 0; t < tris.length; t += 3)
      [tris[t + 1], tris[t + 2]] = [tris[t + 2], tris[t + 1]];
  const names = [...new Set(reg)];
  const idx = new Map(names.map((nm, i) => [nm, i]));
  const mesh: RegionMesh = {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from(tris),
    region: Uint32Array.from(reg.map((r) => idx.get(r) as number)),
    regions: names.map((name) => ({ name, op })),
    hardEdges: Uint32Array.from(
      hard.flatMap((v, i) =>
        i % 2 ? [] : [Math.min(v, hard[i + 1]), Math.max(v, hard[i + 1])],
      ),
    ),
  };
  afterOp(mesh);
  if (!mesh.check?.ok) {
    const flt = mesh.check?.faults[0];
    throw fail(
      `the plate is not a valid closed solid: ${mesh.check?.message}`,
      flt ? `${op}, region ${flt.region} at ${at3(flt.at)}` : op,
      "give smaller taper or chamfer amounts, or a thicker plate",
    );
  }
  const loop = (r: number[]) => [...r, r[0]].map(P);
  const lines: NamedLine[] = [
    { name: `${op}:chine.top`, kind: "chine", points: loop(TI) },
    { name: `${op}:chine.bottom`, kind: "chine", points: loop(BI) },
  ];
  const vol = signedVolume(mesh.positions, mesh.triangles);
  return {
    mesh,
    lines,
    landmarks: [],
    report: [
      `plate ${op}: closed and valid, ${n} corners${f.dropped ? ` (${f.dropped} on a straight run dropped)` : ""}, ${th.words}, an edge per side${scale < 1 ? ` (insets cut to ${Math.round(scale * 100)} %: larger ones fold the faces at narrow corners)` : ""}, volume ${+vol.toFixed(4)} m3, ${mesh.triangles.length / 3} triangles.`,
      `sides: ${ring.map((_, i) => `${stated[i]}${named.names[i] ? ` ${named.names[i]}` : ""} ${rules[i].words}`).join("; ")} (${named.how}).`,
      `fitted plane: normal (${N.map((v) => v.toFixed(3)).join(", ")}), residual rms ${metres(plane.rms)}.`,
      `regions: ${names.map((nm) => nm.slice(op.length + 1)).join(", ")}.`,
    ],
    structure: { kind: "plate", op, spec: p },
  };
}
