// Morphs on a frozen mesh: named sets of vertex offsets from the base.
//
// Frame. Each offset is stored in its vertex's own frame on the base it was made on: the vertex
// normal, a tangent toward its lowest-id neighbour, the third axis, all in units of the vertex's
// mean edge length. A later edit of the base (a sculpt, a proportion handle) therefore carries
// the morph along: where the base turns, the offset turns with it; where the base grows (a
// longer head), the offset grows with the local edge length. On an unchanged base a morph gives
// back exactly the offsets it was made with.
//
// Made by sculpting between { morph: "begin", name } and { morph: "end" } (the base is restored
// at "end"), from the difference of two frozen meshes with the same hash, or mirrored from a
// one-sided morph across X = 0 by the mirror pairs.
import type { Vec3 } from "../../kernel/mesh/types.ts";
import {
  fail,
  type FixedMesh,
  hasSide,
  m,
  type Morph,
  swapSide,
  vcount,
  vertexNeighbours,
  vertexNormals,
} from "./mesh.ts";
import { at3 } from "./mesh.ts";

export interface MorphStatement {
  morph: "begin" | "end" | "mirror" | "difference" | "remove" | "rename";
  /** begin, mirror (the new name; default the source with left and right swapped), difference, remove, rename. */
  name?: string;
  /** mirror: the one-sided morph to mirror. rename: the old name. */
  from?: string;
}

/** Per vertex frame (t, b, n) and scale on these positions. */
export function frames(
  f: FixedMesh,
  P: ArrayLike<number>,
  nb = vertexNeighbours(f),
): { F: Float64Array; S: Float64Array } {
  const V = vcount(f);
  const N = vertexNormals(P, f.triangles);
  const F = new Float64Array(V * 9);
  const S = new Float64Array(V);
  for (let v = 0; v < V; v++) {
    const n: Vec3 = [N[v * 3], N[v * 3 + 1], N[v * 3 + 2]];
    let t: Vec3 = [0, 0, 0];
    let sum = 0;
    for (const u of nb[v])
      sum += Math.hypot(
        P[u * 3] - P[v * 3],
        P[u * 3 + 1] - P[v * 3 + 1],
        P[u * 3 + 2] - P[v * 3 + 2],
      );
    S[v] = nb[v].length ? sum / nb[v].length : 1;
    for (const u of nb[v]) {
      const e: Vec3 = [
        P[u * 3] - P[v * 3],
        P[u * 3 + 1] - P[v * 3 + 1],
        P[u * 3 + 2] - P[v * 3 + 2],
      ];
      const d = e[0] * n[0] + e[1] * n[1] + e[2] * n[2];
      const p: Vec3 = [e[0] - n[0] * d, e[1] - n[1] * d, e[2] - n[2] * d];
      const l = Math.hypot(p[0], p[1], p[2]);
      if (l > 1e-9 * (S[v] || 1)) {
        t = [p[0] / l, p[1] / l, p[2] / l];
        break;
      }
    }
    if (!(t[0] || t[1] || t[2])) {
      // no usable edge: any direction across the normal
      const a: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const d = a[0] * n[0] + a[1] * n[1] + a[2] * n[2];
      const p: Vec3 = [a[0] - n[0] * d, a[1] - n[1] * d, a[2] - n[2] * d];
      const l = Math.hypot(p[0], p[1], p[2]) || 1;
      t = [p[0] / l, p[1] / l, p[2] / l];
    }
    const b: Vec3 = [
      n[1] * t[2] - n[2] * t[1],
      n[2] * t[0] - n[0] * t[2],
      n[0] * t[1] - n[1] * t[0],
    ];
    F.set([...t, ...b, ...n], v * 9);
  }
  return { F, S };
}

/** World offsets (per vertex id, 3 each) to a stored morph on the base `P`. */
export function encode(
  f: FixedMesh,
  name: string,
  W: Float64Array,
  P: ArrayLike<number> = f.positions,
): Morph {
  const { F, S } = frames(f, P);
  const ids: number[] = [];
  const off: number[] = [];
  let largest = 0;
  for (let v = 0; v < vcount(f); v++) {
    const d: Vec3 = [W[v * 3], W[v * 3 + 1], W[v * 3 + 2]];
    const l = Math.hypot(d[0], d[1], d[2]);
    if (!(l > 1e-7)) continue;
    largest = Math.max(largest, l);
    ids.push(v);
    for (let a = 0; a < 3; a++)
      off.push(
        (d[0] * F[v * 9 + a * 3] +
          d[1] * F[v * 9 + a * 3 + 1] +
          d[2] * F[v * 9 + a * 3 + 2]) /
          S[v],
      );
  }
  return {
    name,
    vertices: Uint32Array.from(ids),
    offsets: Float32Array.from(off),
    largest,
  };
}

/** A stored morph as world offsets (per vertex id) on the base `P` (default the current base). */
export function decode(
  f: FixedMesh,
  mo: Morph,
  P: ArrayLike<number> = f.positions,
  fr = frames(f, P),
): Float64Array {
  const { F, S } = fr;
  const W = new Float64Array(vcount(f) * 3);
  for (let i = 0; i < mo.vertices.length; i++) {
    const v = mo.vertices[i];
    for (let k = 0; k < 3; k++)
      W[v * 3 + k] =
        S[v] *
        (mo.offsets[i * 3] * F[v * 9 + k] +
          mo.offsets[i * 3 + 1] * F[v * 9 + 3 + k] +
          mo.offsets[i * 3 + 2] * F[v * 9 + 6 + k]);
  }
  return W;
}

export function findMorph(f: FixedMesh, name: string): Morph {
  const mo = f.morphs.find((x) => x.name === name);
  if (!mo)
    throw fail(
      "fixed.morph",
      `no morph ${name}`,
      "fixed",
      `morphs: ${f.morphs.map((x) => x.name).join(", ") || 'none; make one with { morph: "begin", name } ... { morph: "end" }'}`,
    );
  return mo;
}

/** Positions with morphs applied at these weights (0..1 each). The base is not changed. */
export function posed(
  f: FixedMesh,
  weights: { [name: string]: number } = {},
): Float64Array {
  const P = Float64Array.from(f.positions);
  const entries = Object.entries(weights).filter(([, w]) => w !== 0);
  if (!entries.length) return P;
  const fr = frames(f, f.positions);
  for (const [name, w] of entries) {
    if (!(w >= 0 && w <= 1))
      throw fail(
        "fixed.weight",
        `weight of ${name} is ${w}; weights run from 0 to 1`,
        "fixed",
        `pose: { ${name}: 0.5 }`,
      );
    const W = decode(f, findMorph(f, name), f.positions, fr);
    for (let i = 0; i < P.length; i++) P[i] += W[i] * w;
  }
  return P;
}

function setMorph(f: FixedMesh, mo: Morph) {
  const i = f.morphs.findIndex((x) => x.name === mo.name);
  if (i >= 0) f.morphs[i] = mo;
  else f.morphs.push(mo);
}

const ROLE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
function checkName(name: string | undefined, what: string): string {
  if (!name || !ROLE.test(name))
    throw fail(
      "fixed.morph",
      `${what} needs a name of letters, digits, _ . - (got ${JSON.stringify(name)})`,
      "fixed",
      `{ morph: "${what}", name: "jaw_open" }`,
    );
  return name;
}

/** The largest offset of a morph on the current base, and where. */
export function morphLargest(
  f: FixedMesh,
  mo: Morph,
): { largest: number; at: Vec3 } {
  const W = decode(f, mo);
  let largest = 0;
  let v0 = 0;
  for (let v = 0; v < vcount(f); v++) {
    const l = Math.hypot(W[v * 3], W[v * 3 + 1], W[v * 3 + 2]);
    if (l > largest) {
      largest = l;
      v0 = v;
    }
  }
  return {
    largest,
    at: [f.positions[v0 * 3], f.positions[v0 * 3 + 1], f.positions[v0 * 3 + 2]],
  };
}

/** One morph statement on `f` (in place). `other` is the second frozen mesh for "difference". */
export function morphFixed(
  f: FixedMesh,
  s: MorphStatement,
  other?: FixedMesh,
): string[] {
  if (s.morph === "begin") {
    const name = checkName(s.name, "begin");
    if (f.recording)
      throw fail(
        "fixed.morph",
        `morph ${f.recording.name} is still being made`,
        "fixed",
        '{ morph: "end" } first',
      );
    f.recording = { name, base: Float64Array.from(f.positions) };
    return [
      `morph ${name}: begun; the sculpt and handle statements until { morph: "end" } make it (the base is restored at the end).`,
    ];
  }
  if (s.morph === "end") {
    const rec = f.recording;
    if (!rec)
      throw fail(
        "fixed.morph",
        "no morph is being made",
        "fixed",
        '{ morph: "begin", name: "jaw_open" } first',
      );
    const W = new Float64Array(f.positions.length);
    for (let i = 0; i < W.length; i++) W[i] = f.positions[i] - rec.base[i];
    f.positions = rec.base;
    delete f.recording;
    const mo = encode(f, rec.name, W);
    setMorph(f, mo);
    return [
      `morph ${rec.name}: ${mo.vertices.length} vertices, largest ${m(mo.largest)}; base restored.`,
    ];
  }
  if (s.morph === "difference") {
    const name = checkName(s.name, "difference");
    if (!other)
      throw fail(
        "fixed.morph",
        "difference needs a second frozen mesh as input 2",
        "fixed",
        'inputs: ["base", "other_shape"], statements: [{ morph: "difference", name: "heavy" }]',
      );
    if (other.hash !== f.hash)
      throw fail(
        "fixed.morph",
        `the second mesh has connectivity ${other.hash}, this one ${f.hash}: a morph needs the same vertices and faces`,
        "fixed",
        "freeze both from the same body, or shape the second from a copy of this one",
      );
    const W = new Float64Array(f.positions.length);
    for (let i = 0; i < W.length; i++)
      W[i] = other.positions[i] - f.positions[i];
    const mo = encode(f, name, W);
    setMorph(f, mo);
    return [
      `morph ${name} from the difference: ${mo.vertices.length} vertices, largest ${m(mo.largest)}.`,
    ];
  }
  if (s.morph === "mirror") {
    const src = findMorph(f, checkName(s.from, "mirror"));
    const name =
      s.name ??
      (hasSide(src.name) ? swapSide(src.name) : `${src.name}_mirrored`);
    checkName(name, "mirror");
    const W = decode(f, src);
    const M = new Float64Array(W.length);
    let lost = 0;
    for (const v of src.vertices) {
      const u = f.mirror[v];
      if (u < 0) {
        lost++;
        continue;
      }
      M[u * 3] = -W[v * 3];
      M[u * 3 + 1] = W[v * 3 + 1];
      M[u * 3 + 2] = W[v * 3 + 2];
    }
    const mo = encode(f, name, M);
    setMorph(f, mo);
    return [
      `morph ${name}: mirror of ${src.name}, ${mo.vertices.length} vertices, largest ${m(mo.largest)}${lost ? `; ${lost} vertices without a mirror partner left out` : ""}.`,
    ];
  }
  if (s.morph === "remove") {
    const mo = findMorph(f, checkName(s.name, "remove"));
    f.morphs = f.morphs.filter((x) => x !== mo);
    return [`morph ${mo.name}: removed.`];
  }
  if (s.morph === "rename") {
    const mo = findMorph(f, checkName(s.from, "rename"));
    mo.name = checkName(s.name, "rename");
    return [`morph ${s.from}: renamed ${mo.name}.`];
  }
  throw fail(
    "fixed.morph",
    `no morph statement "${String(s.morph)}"`,
    "fixed",
    "morph: begin | end | mirror | difference | remove | rename",
  );
}

/** The reply line listing morphs with their largest offset on the current base. */
export function morphsLine(f: FixedMesh): string {
  if (!f.morphs.length) return "morphs: none.";
  return `morphs: ${f.morphs
    .map((mo) => {
      const l = morphLargest(f, mo);
      return `${mo.name} (${mo.vertices.length} vertices, largest ${m(l.largest)} at ${at3(l.at)})`;
    })
    .join("; ")}.`;
}

/** Every morph as world offsets on the current base (3 per vertex id, metres): what the export writes as morph targets. */
export function morphTargets(
  f: FixedMesh,
): { name: string; offsets: Float64Array }[] {
  const fr = frames(f, f.positions);
  return f.morphs.map((mo) => ({
    name: mo.name,
    offsets: decode(f, mo, f.positions, fr),
  }));
}
