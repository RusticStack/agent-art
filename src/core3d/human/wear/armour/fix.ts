// The rigid fit fix of armour: where a plate comes nearer the body (or a piece under it) than
// `gap` in a test pose, the plate (or each lame on its own) is moved as one: a translation found
// in that pose, stored as a corrective key of the pose driven by the pose's driver bone. The
// plate never bends; it rides out on the body as a strapped plate does.
import type { V3 } from "../../../rig/math.ts";
import { qConj, qRot } from "../../../rig/math.ts";
import { TriTree, faceNormals, vertexNormals } from "../../../rig/geom.ts";
import type { Corrective } from "../../../rig/corrective.ts";
import { correctiveWeights, skinLinear } from "../../../rig/corrective.ts";
import { forward } from "../../../rig/pose.ts";
import { INFLUENCES } from "../../../rig/weights.ts";
import type { WearBody } from "../body.ts";
import { add3, dot3, len3, scale3, sub3, unit3 } from "../body.ts";
import { corner } from "../anchor.ts";
import type { FitPose } from "../fit.ts";
import { poseBody, posePiece, solveFitPose } from "../fit.ts";
import type { WearPiece } from "../soft.ts";
import { crossPairs } from "../cross.ts";
import type { ArmourPiece } from "./plate.ts";

interface Surf {
  P: Float64Array;
  T: Uint32Array;
  tree: TriTree;
  fn: Float64Array;
  vn: Float64Array;
}
function surf(P: Float64Array, T: Uint32Array): Surf {
  const m = { positions: P, triangles: T };
  return {
    P,
    T,
    tree: new TriTree(m),
    fn: faceNormals(m),
    vn: vertexNormals(m),
  };
}
function signed(s: Surf, p: V3, reach = 0.2): { d: number; n: V3 } {
  const c = s.tree.closest(p, reach);
  if (c.tri < 0) return { d: reach, n: [0, 1, 0] };
  const vn: V3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const v = s.T[3 * c.tri + k];
    for (let j = 0; j < 3; j++) vn[j] += s.vn[3 * v + j] * c.bary[k];
  }
  const fn: V3 = [s.fn[3 * c.tri], s.fn[3 * c.tri + 1], s.fn[3 * c.tri + 2]];
  const d = sub3(p, c.point);
  const l = len3(d);
  const sg = dot3(d, len3(vn) > 1e-9 ? vn : fn) >= 0 ? 1 : -1;
  return { d: sg * l, n: l > 1e-9 ? scale3(unit3(d), sg) : fn };
}

function mainBone(p: WearPiece, v: number): number {
  let b = -1,
    s = -1;
  for (let k = 0; k < INFLUENCES; k++) {
    const x = p.weights.shares[v * INFLUENCES + k];
    if (x > s) ((s = x), (b = p.weights.joints[v * INFLUENCES + k]));
  }
  return b;
}

/**
 * Moves an armour piece out of the body (and the pieces under it) in each test pose, rigidly per
 * plate or lame, by a corrective key of the pose: `fixArmour(body, plate, { poses, under })`.
 * Only the body faces the plate lies on at rest (within 6 cm) push it: an arm folded across a
 * chest plate is a contact, not a fit fault.
 */
export function fixArmour(
  body: WearBody,
  piece: ArmourPiece,
  opts: { poses: FitPose[]; under?: WearPiece[]; gap?: number },
): { piece: ArmourPiece; reply: string } {
  const gap = opts.gap ?? 0.002;
  const under = opts.under ?? [];
  const nv = piece.positions.length / 3;
  // groups that move as one: each lame, or the whole piece
  const group = new Int32Array(nv).fill(0);
  for (let f = 0; f < piece.lame.length; f++)
    for (let k = 0; k < 3; k++)
      group[piece.triangles[3 * f + k]] = Math.max(0, piece.lame[f]);
  const groups = Math.max(...group) + 1;
  // the body faces the piece lies on at rest
  const pt = new TriTree({
    positions: piece.positions,
    triangles: piece.triangles,
  });
  const BT = body.triangles;
  const own = new Uint8Array(BT.length / 3);
  for (let t = 0; t < own.length; t++) {
    const c: V3 = [0, 0, 0];
    for (let k = 0; k < 3; k++)
      for (let j = 0; j < 3; j++)
        c[j] += body.positions[3 * BT[3 * t + k] + j] / 3;
    if (pt.closest(c, 0.06).tri >= 0) own[t] = 1;
  }
  const ownT: number[] = [];
  for (let t = 0; t < own.length; t++)
    if (own[t]) ownT.push(BT[3 * t], BT[3 * t + 1], BT[3 * t + 2]);
  const ownTri = Uint32Array.from(ownT);
  let meanX = 0;
  for (let v = 0; v < nv; v++) meanX += piece.positions[3 * v] / nv;
  const spansBoth = (() => {
    let l = 0,
      r = 0;
    for (let v = 0; v < nv; v++) {
      if (piece.positions[3 * v] > 0.03) l++;
      if (piece.positions[3 * v] < -0.03) r++;
    }
    return l > nv * 0.1 && r > nv * 0.1;
  })();
  let current: ArmourPiece = piece;
  const lines: string[] = [];
  for (const fp of opts.poses) {
    const pose = solveFitPose(body, fp.pose);
    const posed = forward(body.skeleton, pose);
    const bp = poseBody(body, pose);
    const bs = surf(bp, ownTri);
    const posedUnder = under.map((u) =>
      surf(posePiece(body, u, pose), u.triangles),
    );
    const cw = correctiveWeights(body.skeleton, pose, current.correctives);
    const mix = new Float64Array(nv * 3);
    current.correctives.forEach((c, k) => {
      if (cw[k])
        for (let i = 0; i < mix.length; i++) mix[i] += c.offsets[i] * cw[k];
    });
    const shift: V3[] = Array.from({ length: groups }, () => [0, 0, 0] as V3);
    let movedAny = false;
    for (let it = 0; it < 10; it++) {
      const rest = new Float64Array(nv * 3);
      for (let v = 0; v < nv; v++) {
        const b = mainBone(current, v);
        const back =
          b >= 0
            ? qRot(qConj(posed.skin[b].q), shift[group[v]])
            : shift[group[v]];
        for (let k = 0; k < 3; k++)
          rest[3 * v + k] =
            current.positions[3 * v + k] + mix[3 * v + k] + back[k];
      }
      const pp = skinLinear(rest, current.weights, posed);
      // per group: the pushes its vertices need
      const need: { n: V3; d: number }[][] = Array.from(
        { length: groups },
        () => [],
      );
      for (let v = 0; v < nv; v++) {
        const q = corner(pp, v);
        let s = signed(bs, q);
        for (const u of posedUnder) {
          const c = signed(u, q, 0.05);
          if (c.d < s.d && c.d < 0.05) s = c;
        }
        if (s.d < gap) need[group[v]].push({ n: s.n, d: gap - s.d });
      }
      // crossing faces count too (a face through a thin part with its corners outside)
      const hits = crossPairs(pp, current.triangles, bs.P, bs.T).a;
      for (const t of hits) {
        const v = current.triangles[3 * t];
        const s = signed(bs, corner(pp, v));
        need[group[v]].push({ n: s.n, d: Math.max(0.002, gap - s.d) });
      }
      let moved = false;
      for (let g = 0; g < groups; g++) {
        if (!need[g].length) continue;
        // the mean push direction, long enough for the worst along it
        let dir: V3 = [0, 0, 0];
        for (const x of need[g]) dir = add3(dir, scale3(x.n, x.d));
        if (len3(dir) < 1e-9) continue;
        dir = unit3(dir);
        let worst = 0;
        for (const x of need[g])
          worst = Math.max(worst, x.d / Math.max(0.3, dot3(x.n, dir)));
        shift[g] = add3(
          shift[g],
          scale3(dir, Math.min(0.03, worst * 0.6 + 0.0005)),
        );
        moved = true;
      }
      if (!moved) break;
      movedAny = true;
    }
    if (!movedAny) continue;
    const sides =
      fp.pose.mirror && !spansBoth
        ? [meanX >= 0 ? "L" : "R"]
        : fp.pose.mirror
          ? ["L"]
          : [fp.driver.endsWith(".R") ? "R" : "L"];
    for (const S of sides) {
      const bone = fp.driver.replace(/\.[LR]$/, `.${S}`);
      const bi = body.skeleton.byName.get(bone);
      if (bi === undefined) continue;
      const offsets = new Float64Array(nv * 3);
      let largest = 0,
        at: V3 = [0, 0, 0],
        count = 0;
      // the key holds the piece's own correctives on this driver in this pose, plus the shift
      const own2 = new Float64Array(nv * 3);
      current.correctives.forEach((c, k) => {
        if (c.driver.bone !== bone || !cw[k]) return;
        for (let i = 0; i < own2.length; i++) own2[i] += c.offsets[i] * cw[k];
      });
      for (let v = 0; v < nv; v++) {
        const b = mainBone(current, v);
        const back =
          b >= 0
            ? qRot(qConj(posed.skin[b].q), shift[group[v]])
            : shift[group[v]];
        for (let k = 0; k < 3; k++)
          offsets[3 * v + k] = own2[3 * v + k] + back[k];
        const l = Math.hypot(
          offsets[3 * v],
          offsets[3 * v + 1],
          offsets[3 * v + 2],
        );
        if (l > 5e-5) count++;
        if (l > largest) ((largest = l), (at = corner(current.positions, v)));
      }
      const key: Corrective = {
        name: `fit_${piece.name}_${fp.name.replace(/\s+/g, "_")}_${S}`,
        driver: { bone, angles: { ...pose.angles[bi] } },
        offsets,
        vertices: count,
        largest,
        at,
      };
      current = { ...current, correctives: [...current.correctives, key] };
    }
    const most = Math.max(...shift.map((s) => len3(s)));
    lines.push(
      `  ${fp.name}: moved out ${(most * 1000).toFixed(1)} mm as one (${groups > 1 ? `${groups} lames each` : "the whole plate"})`,
    );
  }
  return {
    piece: current,
    reply: `fixArmour ${piece.name}: ${lines.length ? `${lines.length} poses keyed` : "clear in every pose"}\n${lines.join("\n")}`,
  };
}
