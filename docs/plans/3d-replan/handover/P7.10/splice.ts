// P7.10 splice (development time): the stated head template put on the two base bodies. The old
// head and neck (leaf regions of the group "head" and the leaf "neck") come out; the template (its
// per-sex corner offsets read by templateHead) and two eyeballs go in; the template's neck ring is
// stitched to the body's ring by one strip (the body's ring corners do not move). Carried: source
// bone weights (the head from the nearest old corner, each eyeball on its eye bone), leaf and group
// regions, landmarks (cast again), the morphs (the body's own offsets kept; the head's carried by
// head-carry; the lids and the gaze as morphs: the eye rig), and the vertex maps from the old hashes.
// Usage: node splice.ts <folder with the old base-female.json and base-male.json> <out folder>
// P7.10b option (off by default, not applied to the published bases): P710_FIRST=<folder with the
// 45862f2685f45beb bases> puts the body corners, source weights, body morph offsets and body
// landmarks back as on that base; P710_NECKJOINT=1 also places neck_front and crown so the
// skeleton's neck joint is that base's. See handover/P7.10.md, "Base check (P7.10b)".
import fs from "node:fs";
import path from "node:path";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
import {
  applyFixed,
  freezeIntoDoc,
  toRegionMesh,
} from "../../../../../src/core3d/soft/fixed/index.ts";
import type { FixedMesh } from "../../../../../src/core3d/soft/fixed/index.ts";
import {
  connectivityHash,
  mirrorPairs,
} from "../../../../../src/core3d/soft/fixed/mesh.ts";
import { posed } from "../../../../../src/core3d/soft/fixed/morphs.ts";
import { createDoc } from "../../../../../src/core3d/doc/edit.ts";
import { SurfaceGrid } from "../../../../../src/core3d/soft/remesh/closest.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { groupRegions } from "../../../../../src/core3d/human/regions.ts";
import { withHumanMorphs } from "../../../../../src/core3d/human/morphs.ts";
import {
  templateHead,
  TEMPLATE_FRAME,
} from "../../../../../src/core3d/human/head-build.ts";
import {
  carryMorphs,
  LID_MORPHS,
} from "../../../../../src/core3d/human/head-carry.ts";
import {
  eyeball,
  poseLids,
  turnBall,
  type EyePose,
} from "../../../../../src/core3d/human/head-eye.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/types.ts";

type V3 = [number, number, number];
/** The socket cap round each ball (mm from its centre; the ball's corners are at EYE.radius, 12). */
const EYE_CAP = 16.5;
/** The body's ring corners further out than this (mm) are on the shoulders, not the neck. */
const NECK_HALF = 55;
/** The cap's first ring, straight out from the lid's rim corners (mm from the centre). */
const EYE_RIM = [15, 13.3, 13.3, 15, 15, 15];
const [src, out] = process.argv.slice(2);
if (!src || !out) throw new Error("usage: node splice.ts <old bases> <out>");
fs.mkdirSync(out, { recursive: true });
const bones: string[] = JSON.parse(
  fs.readFileSync(path.join(src, "bones.json"), "utf8"),
);

/** Template zone to leaf region (sign of x: left is +x). */
function leafOfZone(z: string, x: number): string {
  const s = x >= 0 ? "left" : "right";
  if (/^(lip_u|lip_l|lip_skin|mouth|corner)$/.test(z)) return "lips";
  if (/^(nose|nostril)$/.test(z)) return "nose";
  if (/^(socket|lid|lid_u|lid_l|caruncle)$/.test(z)) return `${s}_eye`;
  if (/^(ear|ear_back|ear_root|qe|qm)/.test(z)) return `${s}_ear`;
  if (z === "brow") return `${s}_brow`;
  if (z === "cheek") return `${s}_cheek`;
  if (z === "side") return "scalp";
  return z; // scalp, forehead, chin, jaw, neck
}

/** Morphs the gaze and lid rig adds (pose, which eye). */
const RIG: [string, EyePose][] = [
  ["blink_left", { blink: 1, only: "L" }],
  ["blink_right", { blink: 1, only: "R" }],
  ["squint_left", { blink: 0.35, only: "L" }],
  ["squint_right", { blink: 0.35, only: "R" }],
  ["look_left", { yaw: 0.4 }],
  ["look_right", { yaw: -0.4 }],
  ["look_up", { pitch: 0.3 }],
  ["look_down", { pitch: -0.3 }],
];

const maps: Record<string, Record<string, { face: string; bary: string }>> = {};
const newHash: Record<string, string> = {};
// the strip is zipped on the first base and kept for the second (one topology)
let stitchOnce: number[] | undefined;
for (const sex of ["female", "male"] as const) {
  const doc = JSON.parse(
    fs.readFileSync(path.join(src, `base-${sex}.json`), "utf8"),
  );
  const f0 = fixedFromJSON(doc.frozen as JsonObject);
  const fm = withHumanMorphs(f0).fixed;
  const fr = TEMPLATE_FRAME[sex];
  const k = fr.scale / 1000;
  const m = templateHead(sex);
  const c = carryMorphs(m, fm as never, fr);
  const P0 = f0.positions,
    T0 = f0.triangles;
  const V0 = P0.length / 3,
    F0 = T0.length / 3;
  const reg = (n: string) => f0.regions.find((r) => r.name === n)!;
  const gone = new Set([...reg("head").vertices, ...reg("neck").vertices]);
  // the body: every triangle with a corner off the head
  const keptT: number[] = [];
  for (let t = 0; t < F0; t++)
    if (![0, 1, 2].every((q) => gone.has(T0[t * 3 + q]))) keptT.push(t);
  const newOf = new Int32Array(V0).fill(-1);
  const order: number[] = [];
  for (let v = 0; v < V0; v++)
    if (keptT.length && !gone.has(v)) newOf[v] = order.push(v) - 1;
  for (const t of keptT)
    for (let q = 0; q < 3; q++) {
      const v = T0[t * 3 + q];
      if (newOf[v] < 0) newOf[v] = order.push(v) - 1;
    }
  const nb = order.length;
  const P: number[] = [];
  for (const v of order) P.push(P0[v * 3], P0[v * 3 + 1], P0[v * 3 + 2]);
  // P7.10b: the body below the head as on the first base (45862f2685f45beb, folder P710_FIRST):
  // the dense remesh had moved its top corners (neck ring, upper chest) by 0.5 to 5.4 mm
  const first = process.env.P710_FIRST
    ? fixedFromJSON(
        JSON.parse(
          fs.readFileSync(
            path.join(process.env.P710_FIRST, `base-${sex}.json`),
            "utf8",
          ),
        ).frozen as JsonObject,
      )
    : null;
  // body corner to its first-base corner (-1: none)
  const firstOf = new Int32Array(nb).fill(-1);
  if (first) {
    const fg = groupRegions();
    const headLeaf =
      /^(scalp|forehead|nose|lips|chin|jaw|(left|right)_(eye|brow|ear|cheek))$/;
    const fHead = new Set<number>();
    for (const r of first.regions)
      if (!fg[r.name] && headLeaf.test(r.name))
        for (const v of r.vertices) fHead.add(v);
    const FP = first.positions;
    const back: string[] = [];
    for (let i = 0; i < FP.length / 3; i++) {
      if (fHead.has(i)) continue;
      let bd = 0.006,
        bj = -1;
      for (let j = 0; j < nb; j++) {
        const d = Math.hypot(
          P[j * 3] - FP[i * 3],
          P[j * 3 + 1] - FP[i * 3 + 1],
          P[j * 3 + 2] - FP[i * 3 + 2],
        );
        if (d < bd) ((bd = d), (bj = j));
      }
      if (bj < 0) continue;
      firstOf[bj] = i;
      if (bd < 1e-7) continue;
      for (let q = 0; q < 3; q++) P[bj * 3 + q] = FP[i * 3 + q];
      back.push(`${bj} ${(bd * 1000).toFixed(2)} mm`);
    }
    console.log(
      `${sex}: ${back.length} body corners back on the first base: ${back.join(", ")}`,
    );
  }
  const T: number[] = [];
  const triOld = new Int32Array(F0).fill(-1);
  for (const t of keptT) {
    triOld[t] = T.length / 3;
    T.push(newOf[T0[t * 3]], newOf[T0[t * 3 + 1]], newOf[T0[t * 3 + 2]]);
  }
  const nbT = T.length / 3;
  // the template: outward like the body (the nose tip's faces point forward)
  const to = nb;
  for (let i = 0; i < m.P.length; i++) P.push(m.P[i]);
  const nt = m.names.indexOf("nt");
  let flip = false;
  for (let t = 0; t < m.T.length / 3; t++) {
    if (![0, 1, 2].some((q) => m.T[t * 3 + q] === nt)) continue;
    flip = normal(m.P, m.T[t * 3], m.T[t * 3 + 1], m.T[t * 3 + 2])[2] < 0;
    break;
  }
  for (let t = 0; t < m.T.length / 3; t++) {
    const [a, b, d] = [m.T[t * 3], m.T[t * 3 + 1], m.T[t * 3 + 2]];
    T.push(to + a, to + (flip ? d : b), to + (flip ? b : d));
  }
  // the socket's back: each lid opening closed behind its ball by a cap round the ball (rings at
  // 75 and 125 degrees and a pole, all EYE_CAP mm from the centre, so the ball turns inside it)
  const capOf: number[] = [];
  for (const s of ["L", "R"] as const) {
    const ce = m.eyes[s];
    const ids = ["i_in", "i_u1", "i_u2", "i_out", "i_l2", "i_l1"].map(
      (n) => to + m.names.indexOf((s === "R" ? "R." : "") + n),
    );
    const r = (EYE_CAP / 1000) * fr.scale;
    const azOf = (v: number) =>
      Math.atan2(P[v * 3 + 1] - ce[1], P[v * 3] - ce[0]);
    const az0 = azOf(ids[0]);
    const turn = Math.sin(azOf(ids[1]) - az0) > 0 ? 1 : -1;
    const ring = (polar: number, rq: number | number[]) =>
      ids.map((v, q) => {
        const rr = typeof rq === "number" ? rq : rq[q];
        const d = [
          P[v * 3] - ce[0],
          P[v * 3 + 1] - ce[1],
          P[v * 3 + 2] - ce[2],
        ];
        const o = P.length / 3;
        capOf.push(s === "L" ? 0 : 1);
        // polar < 0: straight out from the rim corner (the cap leaves the rim square to the ball)
        if (polar < 0) {
          const l = Math.hypot(d[0], d[1], d[2]);
          P.push(
            ce[0] + (d[0] / l) * rr,
            ce[1] + (d[1] / l) * rr,
            ce[2] + (d[2] / l) * rr,
          );
          return o;
        }
        // the back rings evenly round the eye's axis, starting at the inner corner, turning the rim's way
        const az = az0 + turn * ((q * Math.PI) / 3);
        const t = (polar * Math.PI) / 180;
        P.push(
          ce[0] + rr * Math.sin(t) * Math.cos(az),
          ce[1] + rr * Math.sin(t) * Math.sin(az),
          ce[2] + rr * Math.cos(t),
        );
        return o;
      });
    // the upper lid lies close over the ball: the cap's first ring stays nearer there
    const A0 = ring(
        -1,
        EYE_RIM.map((x) => (x / 1000) * fr.scale),
      ),
      A1 = ring(75, r),
      A = ring(110, r * 1.15),
      B = ring(145, r * 1.15);
    const pole = P.length / 3;
    P.push(ce[0], ce[1], ce[2] - r * 1.15);
    capOf.push(s === "L" ? 0 : 1);
    const tris: number[] = [];
    for (let q = 0; q < 6; q++) {
      const q1 = (q + 1) % 6;
      tris.push(
        ids[q],
        ids[q1],
        A0[q1],
        ids[q],
        A0[q1],
        A0[q],
        A0[q],
        A0[q1],
        A1[q1],
        A0[q],
        A1[q1],
        A1[q],
        A1[q],
        A1[q1],
        A[q1],
        A1[q],
        A[q1],
        A[q],
        A[q],
        A[q1],
        B[q1],
        A[q],
        B[q1],
        B[q],
        B[q],
        B[q1],
        pole,
      );
    }
    // the cap runs its rim edges against the lid faces that have them
    const dir = new Set<string>();
    for (let t = nbT; t < T.length / 3; t++)
      for (let e = 0; e < 3; e++)
        dir.add(T[t * 3 + e] + ">" + T[t * 3 + ((e + 1) % 3)]);
    const rev = dir.has(ids[0] + ">" + ids[1]);
    for (let t = 0; t < tris.length; t += 3)
      T.push(
        tris[t],
        rev ? tris[t + 2] : tris[t + 1],
        rev ? tris[t + 1] : tris[t + 2],
      );
  }
  const ncap = capOf.length;
  const nh = m.P.length / 3;
  const ntT = m.T.length / 3;
  const ncT = T.length / 3 - nbT - ntT;
  // the stitch: the body's open ring to the template's neck ring, zipped by angle round the neck
  const ring = openRing(T.slice(0, nbT * 3));
  const tring = ["m_nf", "n1", "n2", "n3", "m_nb", "R.n3", "R.n2", "R.n1"].map(
    (n) => to + m.names.indexOf(n),
  );
  const zc = ring.reduce((s, v) => s + P[v * 3 + 2], 0) / ring.length;
  const ang = (v: number) => Math.atan2(P[v * 3], P[v * 3 + 2] - zc);
  // zipped on the left half, front to back by angle, and mirrored (one mirror map for the UVs)
  const angL = (v: number) => Math.atan2(Math.abs(P[v * 3]), P[v * 3 + 2] - zc);
  const left = (L: number[]) =>
    L.filter((v) => P[v * 3] > -1e-5).sort((a, b) => angL(a) - angL(b));
  const A = left(ring),
    B = left(tring);
  const half: number[] = [];
  {
    let i = 0,
      j = 0;
    while (i < A.length - 1 || j < B.length - 1) {
      if (
        j >= B.length - 1 ||
        (i < A.length - 1 && angL(A[i + 1]) <= angL(B[j + 1]))
      ) {
        half.push(A[i], A[i + 1], B[j]);
        i++;
      } else {
        half.push(B[j], B[j + 1], A[i]);
        j++;
      }
    }
  }
  const twin = (v: number) => {
    if (Math.abs(P[v * 3]) < 1e-5) return v;
    let best = v,
      bd = Infinity;
    for (const w of [...ring, ...tring]) {
      const d = Math.hypot(
        P[w * 3] + P[v * 3],
        P[w * 3 + 1] - P[v * 3 + 1],
        P[w * 3 + 2] - P[v * 3 + 2],
      );
      if (d < bd) ((bd = d), (best = w));
    }
    return best;
  };
  const stitch = [...half, ...half.map(twin)];
  // each strip triangle runs its loop edge against the face that already has it
  const dir = new Set<string>();
  for (let t = 0; t < T.length / 3; t++)
    for (let e = 0; e < 3; e++)
      dir.add(T[t * 3 + e] + ">" + T[t * 3 + ((e + 1) % 3)]);
  if (!stitchOnce) stitchOnce = stitch;
  for (let s = 0; s < stitchOnce.length; s += 3) {
    const [a, b, d] = [stitchOnce[s], stitchOnce[s + 1], stitchOnce[s + 2]];
    if (dir.has(a + ">" + b)) T.push(b, a, d);
    else T.push(a, b, d);
  }
  const nsT = stitchOnce.length / 3;
  // the eyeballs
  const eyeAt: number[] = [];
  const balls = (["L", "R"] as const).map((s) => {
    // the right ball is the left one mirrored (its split diagonals mirrored too: one mirror map)
    const bl = eyeball(m.eyes.L, fr.scale, 0, 0);
    const b =
      s === "L"
        ? bl
        : {
            ...bl,
            P: bl.P.map((x, i) => (i % 3 === 0 ? -x : x)),
            T: bl.T.map((_, i) => bl.T[i - (i % 3) + [0, 2, 1][i % 3]]),
          };
    const o = P.length / 3;
    for (let i = 0; i < b.P.length; i++) P.push(b.P[i]);
    for (let i = 0; i < b.P.length / 3; i++) eyeAt.push(s === "L" ? 0 : 1);
    let out = 0;
    for (let t = 0; t < b.T.length / 3; t++) {
      const n = normal(b.P, b.T[t * 3], b.T[t * 3 + 1], b.T[t * 3 + 2]);
      const cc = [0, 1, 2].map(
        (q) =>
          (b.P[b.T[t * 3] * 3 + q] +
            b.P[b.T[t * 3 + 1] * 3 + q] +
            b.P[b.T[t * 3 + 2] * 3 + q]) /
            3 -
          m.eyes[s][q],
      );
      out += Math.sign(n[0] * cc[0] + n[1] * cc[1] + n[2] * cc[2]);
    }
    for (let t = 0; t < b.T.length / 3; t++) {
      const [a, bb, d] = [b.T[t * 3], b.T[t * 3 + 1], b.T[t * 3 + 2]];
      T.push(o + a, o + (out < 0 ? d : bb), o + (out < 0 ? bb : d));
    }
    return { o, n: b.P.length / 3, ball: b };
  });
  const V = P.length / 3,
    F = T.length / 3;
  const Pf = Float64Array.from(P),
    Tf = Uint32Array.from(T);

  // leaf regions: the body keeps its own; a template corner takes its faces' most common zone
  const leafNames = f0.regions
    .map((r) => r.name)
    .filter((n) => !(n in groupRegions()));
  const leafOf: string[] = new Array(V).fill("");
  for (const n of leafNames)
    for (const v of reg(n).vertices)
      if (newOf[v] >= 0 && !gone.has(v)) leafOf[newOf[v]] = n;
  // the body's ring: its corners on the shoulders' slope (wider than the neck) go to the back or the chest
  const zr = order
    .filter((v) => gone.has(v))
    .reduce((s, v, _, a) => s + P0[v * 3 + 2] / a.length, 0);
  for (const v of order)
    if (gone.has(v))
      leafOf[newOf[v]] =
        Math.abs(P0[v * 3]) / k > NECK_HALF
          ? P0[v * 3 + 2] < zr
            ? "upper_back"
            : "chest"
          : "neck";
  const votes = new Map<number, Map<string, number>>();
  for (let t = 0; t < ntT; t++) {
    const x =
      (m.P[m.T[t * 3] * 3] +
        m.P[m.T[t * 3 + 1] * 3] +
        m.P[m.T[t * 3 + 2] * 3]) /
      3;
    const leaf = leafOfZone(m.zone[t], Math.abs(x) < 1e-4 ? 0 : x);
    for (let q = 0; q < 3; q++) {
      const v = m.T[t * 3 + q];
      const mm = votes.get(v) ?? votes.set(v, new Map()).get(v)!;
      mm.set(leaf, (mm.get(leaf) ?? 0) + 1);
    }
  }
  // a corner of a brow face is the brow's (the brow's top row has more forehead faces round it)
  for (let t = 0; t < ntT; t++)
    if (m.zone[t] === "brow")
      for (let q = 0; q < 3; q++) votes.get(m.T[t * 3 + q])!.set("~brow", 1e6);
  for (const [v, mm] of votes) {
    if (mm.has("~brow")) {
      const x = m.P[v * 3];
      if (Math.abs(x) > 1e-4) {
        leafOf[to + v] = x > 0 ? "left_brow" : "right_brow";
        continue;
      }
      mm.delete("~brow");
    }
    // the jaw's back corner under the ear is the cheek's side (the jaw's width is read on its front line)
    if (/^(R\.)?sa2$/.test(m.names[v])) {
      leafOf[to + v] = m.P[v * 3] > 0 ? "left_cheek" : "right_cheek";
      continue;
    }
    // the jaw's line (its corner above the angle and the two below) is the jaw's
    if (/^(R\.)?j[123]$/.test(m.names[v])) {
      leafOf[to + v] = "jaw";
      continue;
    }
    let best = "",
      bn = -1;
    for (const [l, n] of mm)
      if (n > bn || (n === bn && l < best)) {
        best = l;
        bn = n;
      }
    // a midline corner of a sided leaf (brow, cheek) goes to the centre leaf of its faces
    leafOf[to + v] = best;
  }
  // the balls and the socket caps are the eyes' own
  balls.forEach((b, s) => {
    for (let i = 0; i < b.n; i++)
      leafOf[b.o + i] = s ? "right_eye" : "left_eye";
  });
  capOf.forEach((s, i) => (leafOf[to + nh + i] = s ? "right_eye" : "left_eye"));
  const leaves = leafNames;
  const regions = leaves.map((name) => ({
    name,
    vertices: Uint32Array.from(
      leafOf.flatMap((l, v) => (l === name ? [v] : [])),
    ),
    how: reg(name).how,
  }));
  const groups = { ...groupRegions() } as Record<string, string[]>;
  // the eyes' parts (not leaves; the UV charts and the paint read them): the balls, the sockets' backs with the lid rims
  for (const [s, side] of [
    [0, "left"],
    [1, "right"],
  ] as const) {
    const ball = balls[s];
    regions.push({
      name: `${side}_eyeball`,
      vertices: Uint32Array.from({ length: ball.n }, (_, i) => ball.o + i),
      how: { from: "P7.10 eyeball" },
    });
    const rim = ["i_in", "i_u1", "i_u2", "i_out", "i_l2", "i_l1"].map(
      (n) => to + m.names.indexOf((s ? "R." : "") + n),
    );
    const cap = capOf.flatMap((x, i) => (x === s ? [to + nh + i] : []));
    regions.push({
      name: `${side}_socket`,
      vertices: Uint32Array.from([...rim, ...cap].sort((a, b) => a - b)),
      how: { from: "P7.10 socket back" },
    });
  }
  for (const r of f0.regions) {
    if (!(r.name in groups)) continue;
    const set = new Set(groups[r.name]);
    regions.push({
      name: r.name,
      vertices: Uint32Array.from(
        leafOf.flatMap((l, v) => (set.has(l) ? [v] : [])),
      ),
      how: r.how,
    });
  }

  // source bone weights: the body's own; the head's from the nearest old head corner; the balls on their eye bone
  const bi0 = f0.carried.perVertex.source_bone,
    bw0 = f0.carried.perVertex.source_weight;
  const st = bi0.stride;
  const bi = new Float32Array(V * st),
    bw = new Float32Array(V * st);
  order.forEach((v, i) => {
    for (let q = 0; q < st; q++) {
      bi[i * st + q] = bi0.data[v * st + q];
      bw[i * st + q] = bw0.data[v * st + q];
    }
  });
  // P7.10b: the body's source weights as on the first base
  if (first) {
    const fi = first.carried.perVertex.source_bone,
      fw = first.carried.perVertex.source_weight;
    if (fi.stride !== st) throw new Error("splice: first base weight stride");
    let changed = 0;
    firstOf.forEach((o, i) => {
      if (o < 0) return;
      for (let q = 0; q < st; q++) {
        if (
          bi[i * st + q] !== fi.data[o * st + q] ||
          Math.abs(bw[i * st + q] - fw.data[o * st + q]) > 1e-7
        )
          changed++;
        bi[i * st + q] = fi.data[o * st + q];
        bw[i * st + q] = fw.data[o * st + q];
      }
    });
    console.log(
      `${sex}: body source weights from the first base (${changed} values differed)`,
    );
  }
  const oldHead = new SurfaceGrid(
    P0,
    T0,
    (t) => [0, 1, 2].some((q) => gone.has(T0[t * 3 + q])),
    0.01,
  );
  for (let i = 0; i < m.P.length / 3; i++) {
    const cp = oldHead.closest([m.P[i * 3], m.P[i * 3 + 1], m.P[i * 3 + 2]]);
    const q0 = cp.bary.indexOf(Math.max(...cp.bary));
    const v = T0[cp.face * 3 + q0];
    for (let q = 0; q < st; q++) {
      bi[(to + i) * st + q] = bi0.data[v * st + q];
      bw[(to + i) * st + q] = bw0.data[v * st + q];
    }
  }
  capOf.forEach((s, i) => {
    const v = to + m.names.indexOf((s ? "R." : "") + "i_in");
    for (let q = 0; q < st; q++) {
      bi[(to + nh + i) * st + q] = bi[v * st + q];
      bw[(to + nh + i) * st + q] = bw[v * st + q];
    }
  });
  balls.forEach((b, s) => {
    const id = bones.indexOf(s ? "eye.R" : "eye.L");
    if (id < 0) throw new Error("splice: no eye bone");
    for (let i = 0; i < b.n; i++) {
      bi.fill(0, (b.o + i) * st, (b.o + i + 1) * st);
      bw.fill(0, (b.o + i) * st, (b.o + i + 1) * st);
      bi[(b.o + i) * st] = id;
      bw[(b.o + i) * st] = 1;
    }
  });

  let f: FixedMesh = {
    hash: connectivityHash(V, Tf),
    positions: Pf,
    triangles: Tf,
    faceGroup: new Uint32Array(F),
    groups: f0.groups,
    hardEdges: new Uint32Array(0),
    regions,
    landmarks: [],
    mirror: mirrorPairs(Pf, 1e-4),
    morphs: [],
    carried: {
      uv: new Float32Array(F * 6),
      perVertex: {
        source_bone: { stride: st, data: bi },
        source_weight: { stride: st, data: bw },
      },
    },
  };
  // landmarks: on a kept face, the same face; else cast again on the template (the eyes on the ball fronts)
  const onHead = new SurfaceGrid(
    Pf,
    Tf,
    (t) => t >= nbT && t < nbT + ntT,
    0.01,
  );
  const onBall = new SurfaceGrid(
    Pf,
    Tf,
    (t) => t >= nbT + ntT + ncT + nsT,
    0.01,
  );
  for (const l of f0.landmarks) {
    if (triOld[l.face] >= 0) {
      f.landmarks.push({ ...l, face: triOld[l.face] });
      continue;
    }
    // the chin on its stated corner, the nose tip halfway along the tip's midline edge (the morphs move these corners)
    const corner = (
      { chin: ["m_pg"], nose_tip: ["nt", "R.nt"] } as Record<string, string[]>
    )[l.name];
    if (corner) {
      const vs = corner.map((n) => to + m.names.indexOf(n));
      const t = [...Array(F).keys()].find(
        (u) =>
          u >= nbT &&
          vs.every((v) => [0, 1, 2].some((q) => Tf[u * 3 + q] === v)),
      )!;
      const bary = [0, 1, 2].map((q) =>
        vs.includes(Tf[t * 3 + q]) ? 1 / vs.length : 0,
      ) as V3;
      f.landmarks.push({
        name: l.name,
        face: t,
        bary,
        how: { from: "P7.10 head template", corner: corner.join(" ") },
      });
      continue;
    }
    const p = [0, 1, 2].map((q) =>
      l.bary.reduce((s, w, j) => s + w * P0[T0[l.face * 3 + j] * 3 + q], 0),
    ) as V3;
    let cp = (/_eye$/.test(l.name) ? onBall : onHead).closest(p);
    if (/_eye$/.test(l.name)) {
      // the eye: the iris centre (the ball's front pole)
      const cc = m.eyes[l.name.startsWith("left") ? "L" : "R"];
      cp = onBall.closest([cc[0], cc[1], cc[2] + 0.03]);
    }
    f.landmarks.push({
      name: l.name,
      face: cp.face,
      bary: cp.bary,
      how: { from: "P7.10 head template", gap_mm: +(cp.d * 1000).toFixed(2) },
    });
  }
  if (first) keepFirstLandmarks(f, first, sex);

  // morphs: the stored three and every human morph that moves the head, carried
  const have = new Set(f0.morphs.map((x) => x.name));
  const write: [string, Float64Array][] = [];
  for (const mo of fm.morphs) {
    const P1 = posed(fm, { [mo.name]: 1 });
    let head = 0;
    for (const v of gone)
      head = Math.max(
        head,
        Math.hypot(
          P1[v * 3] - P0[v * 3],
          P1[v * 3 + 1] - P0[v * 3 + 1],
          P1[v * 3 + 2] - P0[v * 3 + 2],
        ),
      );
    if (!have.has(mo.name) && head < 3e-4) continue;
    if (LID_MORPHS.includes(mo.name)) continue;
    const Q = Float64Array.from(Pf);
    order.forEach((v, i) => {
      for (let q = 0; q < 3; q++) Q[i * 3 + q] = P1[v * 3 + q];
    });
    const d = c.deltas[mo.name];
    if (d) for (let i = 0; i < nh * 3; i++) Q[to * 3 + i] += d[i];
    const e = c.eyes[mo.name];
    if (e) {
      balls.forEach((b, s) => {
        const dd = s ? e.R : e.L;
        for (let i = 0; i < b.n; i++)
          for (let q = 0; q < 3; q++) Q[(b.o + i) * 3 + q] += dd[q];
      });
      capOf.forEach((s, i) => {
        const dd = s ? e.R : e.L;
        for (let q = 0; q < 3; q++) Q[(to + nh + i) * 3 + q] += dd[q];
      });
    }
    write.push([mo.name, Q]);
  }
  for (const [name, pose] of RIG) {
    const Q = Float64Array.from(Pf);
    const L = poseLids(m.P, m.names, m.eyes, pose);
    for (let i = 0; i < nh * 3; i++) Q[to * 3 + i] = L[i];
    if (pose.yaw || pose.pitch)
      balls.forEach((b, s) => {
        const R = turnBall(
          b.ball.P,
          m.eyes[s ? "R" : "L"],
          pose.yaw ?? 0,
          pose.pitch ?? 0,
        );
        Q.set(R, b.o * 3);
      });
    write.push([name, Q]);
  }
  // P7.10b: the body's morph offsets as on the first base (every morph it has; none for the rest)
  if (first) {
    const ff = withHumanMorphs(first).fixed;
    const FP = first.positions;
    for (const [name, Q] of write) {
      const has = ff.morphs.some((x) => x.name === name);
      const A = has ? posed(ff, { [name]: 1 }) : FP;
      firstOf.forEach((o, j) => {
        if (o < 0) return;
        for (let q = 0; q < 3; q++)
          Q[j * 3 + q] = Pf[j * 3 + q] + (A[o * 3 + q] - FP[o * 3 + q]);
      });
    }
  }
  for (const [name, Q] of write) {
    const r = applyFixed(f, [{ morph: "difference", name }], {
      ...f,
      positions: Q,
    });
    f = r.fixed;
  }
  const rep = checkMesh(toRegionMesh(f), { pieces: 3, listLimit: 200 });
  {
    const sec = (t: number) =>
      t < nbT
        ? "body"
        : t < nbT + ntT
          ? "head:" + m.zone[t - nbT]
          : t < nbT + ntT + ncT
            ? "cap"
            : t < nbT + ntT + ncT + nsT
              ? "stitch"
              : "ball";
    const tally = new Map<string, number>();
    for (const x of rep.faults)
      if (x.kind === "self-intersection") {
        const s = x.triangles.map(sec).sort().join("/");
        tally.set(s, (tally.get(s) ?? 0) + 1);
      }
    console.log("crossings", JSON.stringify(Object.fromEntries(tally)));
    if (process.env.CROSS) {
      const nm = (t: number) =>
        t >= nbT && t < nbT + ntT
          ? [0, 1, 2].map((q) => m.names[m.T[(t - nbT) * 3 + q]]).join(" ")
          : sec(t);
      const pairs = new Map<string, number>();
      for (const x of rep.faults)
        if (x.kind === "self-intersection") {
          const s = x.triangles.map(nm).join(" | ");
          pairs.set(s, (pairs.get(s) ?? 0) + 1);
        }
      console.log([...pairs.keys()].join("\n"));
      for (const x of rep.faults)
        if (x.kind === "self-intersection" && x.at[0] > 0) {
          const ce = m.eyes.L;
          const d = [0, 1, 2].map((q) => (x.at[q] - ce[q]) / k);
          const r = Math.hypot(...d);
          console.log(
            x.triangles.map(sec).join("/"),
            "r",
            r.toFixed(1),
            "polar",
            ((Math.acos(d[2] / r) * 180) / Math.PI).toFixed(0),
            "az",
            ((Math.atan2(d[1], d[0]) * 180) / Math.PI).toFixed(0),
          );
        }
    }
  }
  const chk =
    `${rep.ok ? "valid" : "not valid"} ${JSON.stringify(rep.counts)} pieces ${rep.pieces}; ` +
    rep.faults
      .filter((x) => x.kind !== "open")
      .slice(0, 4)
      .map((x) => `${x.kind} ${x.region} [${x.at}] ${x.detail}`)
      .join("; ");
  {
    const sec = (t: number) =>
      t < nbT
        ? "body"
        : t < nbT + ntT
          ? "head"
          : t < nbT + ntT + ncT
            ? "cap"
            : t < nbT + ntT + ncT + nsT
              ? "stitch"
              : "ball";
    const de = new Map<string, number>();
    const bad = new Map<string, number>();
    for (let t = 0; t < F; t++)
      for (let e = 0; e < 3; e++) {
        const key = Tf[t * 3 + e] + ">" + Tf[t * 3 + ((e + 1) % 3)];
        if (de.has(key)) {
          const s = sec(de.get(key)!) + "/" + sec(t);
          bad.set(s, (bad.get(s) ?? 0) + 1);
        } else de.set(key, t);
      }
    console.log(
      "same-direction edges",
      JSON.stringify(Object.fromEntries(bad)),
    );
    const open = new Map<string, number>();
    for (let t = 0; t < F; t++)
      for (let e = 0; e < 3; e++) {
        const a = Tf[t * 3 + e],
          b = Tf[t * 3 + ((e + 1) % 3)];
        if (!de.has(b + ">" + a)) open.set(sec(t), (open.get(sec(t)) ?? 0) + 1);
      }
    console.log(
      "open edges by section",
      JSON.stringify(Object.fromEntries(open)),
    );
  }
  newHash[sex] = f.hash;
  console.log(
    `${sex}: ${V} vertices (body ${nb}, head ${nh}, balls ${V - nb - nh}), ${F} triangles (body ${nbT}, head ${ntT}, stitch ${nsT}, balls ${F - nbT - ntT - nsT}); ring ${ring.length} to 8; hash ${f.hash}; mirror unpaired ${[...f.mirror].filter((x) => x < 0).length}; morphs ${f.morphs.map((x) => x.name).join(" ")}; check ${chk}`,
  );
  const { doc: d0 } = createDoc({ name: `human_${sex}` });
  const d2 = freezeIntoDoc(d0, f).doc;
  fs.writeFileSync(path.join(out, `base-${sex}.json`), JSON.stringify(d2));

  // vertex maps: each old vertex (this hash and the one before) to its closest point of the new base
  const all = new SurfaceGrid(
    Pf,
    Tf,
    (t) => (t < nbT + ntT || t >= nbT + ntT + ncT) && t < nbT + ntT + ncT + nsT,
    0.01,
  );
  const mapOf = (pts: Float64Array) => {
    const n = pts.length / 3,
      face = new Uint32Array(n),
      bary = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = i < 0 ? -1 : -1;
      void v;
      const keep = i < V0 && pts === P0 && newOf[i] >= 0 && !gone.has(i);
      if (keep) {
        // a kept body vertex: exact, on one of its own faces
        const nv = newOf[i];
        let t = 0;
        for (; t < nbT; t++)
          if (Tf[t * 3] === nv || Tf[t * 3 + 1] === nv || Tf[t * 3 + 2] === nv)
            break;
        face[i] = t;
        for (let q = 0; q < 3; q++)
          bary[i * 3 + q] = Tf[t * 3 + q] === nv ? 1 : 0;
        continue;
      }
      const cp = all.closest([pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]]);
      face[i] = cp.face;
      bary.set(cp.bary, i * 3);
    }
    return {
      face: Buffer.from(face.buffer).toString("base64"),
      bary: Buffer.from(bary.buffer).toString("base64"),
    };
  };
  (maps[f0.hash] ??= {})[sex] = mapOf(P0);
  // the map before: its points on the old base, then onto the new
  const prevFile = path.join(src, "vertex-map-45862f2685f45beb.json");
  if (fs.existsSync(prevFile)) {
    const j = JSON.parse(fs.readFileSync(prevFile, "utf8"));
    const fb = Buffer.from(j[sex].face, "base64"),
      bb = Buffer.from(j[sex].bary, "base64");
    const fa = new Uint32Array(fb.buffer, fb.byteOffset, fb.byteLength / 4),
      ba = new Float32Array(bb.buffer, bb.byteOffset, bb.byteLength / 4);
    const pts = new Float64Array(fa.length * 3);
    for (let i = 0; i < fa.length; i++)
      for (let q = 0; q < 3; q++)
        pts[i * 3 + q] = [0, 1, 2].reduce(
          (s, j2) => s + ba[i * 3 + j2] * P0[T0[fa[i] * 3 + j2] * 3 + q],
          0,
        );
    (maps[j.from] ??= {})[sex] = mapOf(pts);
  }
}
for (const [from, v] of Object.entries(maps))
  fs.writeFileSync(
    path.join(out, `vertex-map-${from}.json`),
    JSON.stringify({
      format: "agent-art.vertex-map",
      version: 1,
      from,
      to: newHash.female,
      ...v,
    }),
  );
console.log(
  `maps from ${Object.keys(maps).join(", ")} to ${JSON.stringify(newHash)}`,
);

function normal(P: ArrayLike<number>, a: number, b: number, c: number): V3 {
  const u = [0, 1, 2].map((q) => P[b * 3 + q] - P[a * 3 + q]),
    w = [0, 1, 2].map((q) => P[c * 3 + q] - P[a * 3 + q]);
  return [
    u[1] * w[2] - u[2] * w[1],
    u[2] * w[0] - u[0] * w[2],
    u[0] * w[1] - u[1] * w[0],
  ];
}
/** The corners of the one open loop of a triangle list. */
function openRing(T: number[]): number[] {
  const n = new Map<string, number>();
  for (let t = 0; t < T.length / 3; t++)
    for (let e = 0; e < 3; e++) {
      const a = T[t * 3 + e],
        b = T[t * 3 + ((e + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      n.set(key, (n.get(key) ?? 0) + 1);
    }
  return [
    ...new Set(
      [...n]
        .filter(([, x]) => x === 1)
        .flatMap(([key]) => key.split(",").map(Number)),
    ),
  ];
}

/**
 * P7.10b: the landmarks of the first base (45862f2685f45beb) whose triangle is still on the body
 * take that triangle and barycentric again; `neck_front` and `crown` are placed so the skeleton's
 * neck joint (`baseSkeleton`: [0, neck_front.y, (neck_front.z + crown.z) / 2 - 0.02]) is the first
 * base's, so no bone below the neck moves (neck_front on the neck's front midline at the old height,
 * crown on the scalp's midline at the depth that keeps the sum).
 */
function keepFirstLandmarks(f: FixedMesh, o: FixedMesh, sex: string): void {
  const key = (Q: ArrayLike<number>, i: number) =>
    [0, 1, 2].map((q) => Q[i * 3 + q].toFixed(6)).join(",");
  const idx = new Map<string, number>();
  for (let i = 0; i < f.positions.length / 3; i++)
    idx.set(key(f.positions, i), i);
  const tk = new Map<string, number>();
  for (let t = 0; t < f.triangles.length / 3; t++)
    tk.set([0, 1, 2].map((q) => f.triangles[t * 3 + q]).join(","), t);
  const kept: string[] = [];
  for (const l of o.landmarks) {
    const c = [0, 1, 2].map((q) =>
      idx.get(key(o.positions, o.triangles[l.face * 3 + q])),
    );
    if (c.includes(undefined)) continue;
    for (let r = 0; r < 3; r++) {
      const t = tk.get([c[r], c[(r + 1) % 3], c[(r + 2) % 3]].join(","));
      if (t === undefined) continue;
      const k = f.landmarks.findIndex((x) => x.name === l.name);
      f.landmarks[k] = {
        ...f.landmarks[k],
        face: t,
        bary: [l.bary[r], l.bary[(r + 1) % 3], l.bary[(r + 2) % 3]],
      };
      kept.push(l.name);
      break;
    }
  }
  const at = (m: FixedMesh, n: string): V3 => {
    const l = m.landmarks.find((x) => x.name === n)!;
    return [0, 1, 2].map((q) =>
      l.bary.reduce(
        (s, w, j) => s + w * m.positions[m.triangles[l.face * 3 + j] * 3 + q],
        0,
      ),
    ) as V3;
  };
  const onf = at(o, "neck_front"),
    ocr = at(o, "crown");
  if (!process.env.P710_NECKJOINT) {
    console.log(
      `${sex}: landmarks on their first-base faces: ${kept.join(", ")}`,
    );
    return;
  }
  const nfh = rayHit(f, [0, onf[1], 1], [0, 0, -1]);
  const nfz = [0, 1, 2].reduce(
    (s, j) =>
      s + nfh.bary[j] * f.positions[f.triangles[nfh.face * 3 + j] * 3 + 2],
    0,
  );
  const crh = rayHit(f, [0, 3, onf[2] + ocr[2] - nfz], [0, -1, 0]);
  for (const [name, h] of [
    ["neck_front", nfh],
    ["crown", crh],
  ] as const) {
    const k = f.landmarks.findIndex((x) => x.name === name);
    f.landmarks[k] = {
      ...f.landmarks[k],
      face: h.face,
      bary: h.bary,
      how: { from: "P7.10b: the first base's neck joint kept" },
    };
  }
  console.log(
    `${sex}: landmarks on their first-base faces: ${kept.join(", ")}; neck_front and crown keep the neck joint`,
  );
}

/** The first triangle a ray meets (Moller-Trumbore), with its barycentric. */
function rayHit(
  f: FixedMesh,
  o: V3,
  d: V3,
): { face: number; bary: [number, number, number] } {
  const P = f.positions,
    T = f.triangles;
  let best = Infinity,
    bf = -1,
    bb: [number, number, number] = [0, 0, 0];
  const c = (t: number, j: number) =>
    [0, 1, 2].map((q) => P[T[t * 3 + j] * 3 + q]);
  for (let t = 0; t < T.length / 3; t++) {
    const a = c(t, 0),
      b = c(t, 1),
      cc = c(t, 2);
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      e2 = [cc[0] - a[0], cc[1] - a[1], cc[2] - a[2]];
    const p = [
      d[1] * e2[2] - d[2] * e2[1],
      d[2] * e2[0] - d[0] * e2[2],
      d[0] * e2[1] - d[1] * e2[0],
    ];
    const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
    if (Math.abs(det) < 1e-14) continue;
    const s = [o[0] - a[0], o[1] - a[1], o[2] - a[2]];
    const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) / det;
    if (u < -1e-9 || u > 1 + 1e-9) continue;
    const qv = [
      s[1] * e1[2] - s[2] * e1[1],
      s[2] * e1[0] - s[0] * e1[2],
      s[0] * e1[1] - s[1] * e1[0],
    ];
    const v = (d[0] * qv[0] + d[1] * qv[1] + d[2] * qv[2]) / det;
    if (v < -1e-9 || u + v > 1 + 1e-9) continue;
    const dist = (e2[0] * qv[0] + e2[1] * qv[1] + e2[2] * qv[2]) / det;
    if (dist > 0 && dist < best)
      ((best = dist), (bf = t), (bb = [1 - u - v, u, v]));
  }
  if (bf < 0) throw new Error(`splice: no surface along the ray from ${o}`);
  return { face: bf, bary: bb };
}
