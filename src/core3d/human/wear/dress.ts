// dress: one call that puts an outfit on a person. Pieces are built in layer order (under, mid,
// outer, gear; statement order within a layer), each over the pieces built before it that it can
// touch; soft pieces are fixed over the test poses (fixFit), every piece is checked in every pose
// against the body and the pieces under it, the hide mask removes the covered skin. The reply is
// one line per piece with its worst pose, then the totals.
import type { WearBody } from "./body.ts";
import { leafSet } from "./body.ts";
import type { SoftSpec, WearPiece, Layer } from "./soft.ts";
import { LAYERS, buildSoft } from "./soft.ts";
import type { GearSpec } from "./gear.ts";
import { buildGear } from "./gear.ts";
import type { FitPose, FitReport } from "./fit.ts";
import { allPoses, compressBody, fitCheck, fixFit } from "./fit.ts";
import type { HideMask } from "./hide.ts";
import { hideMask } from "./hide.ts";

export type PieceSpec = SoftSpec | GearSpec;

export interface Dressed {
  body: WearBody;
  /** Built pieces in layer order. */
  pieces: WearPiece[];
  mask: HideMask;
  /** Per piece: its fit report over the poses (after the fix). */
  fit: FitReport[];
  /** Per pose: crossings with the body and with the layers under, summed over the pieces. */
  /** Contact: another body part pressed onto a piece in the pose (not counted as a crossing). */
  totals: { pose: string; body: number; layers: number; contact: number }[];
  poses: FitPose[];
  ms: number;
  reply: string;
}

const layerOf = (s: PieceSpec): Layer =>
  s.kind === "soft" ? s.layer : (s.layer ?? "gear");

/** Box of a piece's points, grown by a margin. */
function box(p: WearPiece, m: number): [number[], number[]] {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < p.positions.length / 3; v++)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p.positions[3 * v + k] - m);
      hi[k] = Math.max(hi[k], p.positions[3 * v + k] + m);
    }
  return [lo, hi];
}
const meet = (a: [number[], number[]], b: [number[], number[]]) =>
  [0, 1, 2].every((k) => a[0][k] <= b[1][k] && b[0][k] <= a[1][k]);

/**
 * Dresses a person: `dress(body, [PIECES.trousers, PIECES.tshirt, KIT.boot, GEAR.belt])`.
 * `fix: false` skips fixFit; `poses` replaces the test poses (default: arms up, elbow 120,
 * squat, stride, hold, kneel, rifle hold).
 */
export function dress(
  person: WearBody,
  specs: PieceSpec[],
  opts: {
    fix?: boolean;
    poses?: FitPose[];
    margin?: number;
    /** Called with a line per step (piece built and fixed, body compressed, checks). */
    log?: (line: string) => void;
  } = {},
): Dressed {
  const t0 = performance.now();
  let body = person;
  const names = new Set<string>();
  for (const s of specs) {
    if (names.has(s.name))
      throw new Error(
        `dress: two pieces named "${s.name}"; rename one (mirrored pieces end in _r)`,
      );
    names.add(s.name);
  }
  const order = specs
    .map((s, i) => ({ s, i, l: LAYERS.indexOf(layerOf(s)) }))
    .sort((a, b) => a.l - b.l || a.i - b.i)
    .map((x) => x.s);
  const poses = opts.poses ?? allPoses(body);
  const built: WearPiece[] = [];
  const fit: FitReport[] = [];
  const unders: WearPiece[][] = [];
  // a piece's region of the body, to choose which lower pieces it can touch
  for (const s of order) {
    let p: WearPiece;
    // the lower pieces whose box meets this one's (its body regions grown 8 cm, or a probe build
    // of a strap or case) are the ones it is built over, fixed against and checked against
    const near = (b: [number[], number[]]) =>
      built.filter((u) => meet(box(u, 0.01), b));
    if (s.kind === "soft" || s.kind === "plate") {
      const leaves = leafSet(body, s.regions);
      const lo = [Infinity, Infinity, Infinity],
        hi = [-Infinity, -Infinity, -Infinity];
      for (let v = 0; v < body.positions.length / 3; v++) {
        if (!leaves.has(body.leafOfVertex[v])) continue;
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], body.positions[3 * v + k] - 0.08);
          hi[k] = Math.max(hi[k], body.positions[3 * v + k] + 0.08);
        }
      }
      const under = near([lo, hi]);
      if (s.kind === "plate") {
        p = buildGear(body, s, under);
        built.push(p);
        unders.push(under);
        continue;
      }
      p = buildSoft(body, s, under);
      if (opts.fix !== false) p = fixFit(body, p, { under, poses }).piece;
      unders.push(under);
    } else {
      const probe = buildGear(body, s, []);
      const under = near(box(probe, 0.03));
      p = buildGear(body, s, under);
      // a soft strap takes the fix like cloth; a rigid piece stays as built
      if (opts.fix !== false && p.kind === "soft")
        p = fixFit(body, p, { under, poses }).piece;
      unders.push(under);
    }
    built.push(p);
    opts.log?.(`${p.name}: ${Math.round(performance.now() - t0)} ms`);
  }
  // flesh under the cloth gives way where the body folds onto itself (body keys per pose)
  let compressed = "";
  if (opts.fix !== false && built.length) {
    const c = compressBody(body, built, { poses });
    body = c.body;
    compressed = c.reply.split("\n")[0];
    opts.log?.(`${c.reply}\n${Math.round(performance.now() - t0)} ms`);
  }
  built.forEach((p, i) => fit.push(fitCheck(body, p, unders[i], poses)));
  opts.log?.(`checked: ${Math.round(performance.now() - t0)} ms`);
  const mask = hideMask(body, built, { margin: opts.margin ?? 0.03 });
  const poseNames = fit[0]?.poses.map((x) => x.pose) ?? [];
  const totals = poseNames.map((pose, k) => {
    let b = 0,
      l = 0,
      c = 0;
    for (const f of fit) {
      b += f.poses[k].crossBody;
      c += f.poses[k].contact;
      for (const n of Object.values(f.poses[k].crossLower)) l += n;
    }
    return { pose, body: b, layers: l, contact: c };
  });
  const lines = fit.map((f) => {
    const worst = [...f.poses].sort(
      (a, b) =>
        b.crossBody +
        Object.values(b.crossLower).reduce((s, x) => s + x, 0) -
        (a.crossBody + Object.values(a.crossLower).reduce((s, x) => s + x, 0)),
    )[0];
    const lw = Object.values(worst.crossLower).reduce((s, x) => s + x, 0);
    return `  ${f.piece}: ${worst.crossBody + lw ? `worst ${worst.pose} (${worst.crossBody} with the body, ${lw} with layers under)` : "clear in every pose"}, clearance min ${(Math.min(...f.poses.map((x) => x.clearanceMin)) * 1000).toFixed(1)} mm`;
  });
  const ms = Math.round(performance.now() - t0);
  const faces = built.reduce((s, p) => s + p.role.length, 0);
  return {
    body,
    pieces: built,
    mask,
    fit,
    totals,
    poses,
    ms,
    reply: `dressed ${body.sex} in ${built.length} pieces (${faces} faces), ${mask.count} body faces hidden, ${ms} ms${compressed ? `; ${compressed}` : ""}\ncrossings per pose (body / layers / contact): ${totals.map((t) => `${t.pose} ${t.body}/${t.layers}/${t.contact}`).join(", ")}\n${lines.join("\n")}${poses
      .filter((p) => p.note)
      .map((p) => `\npose ${p.name}: ${p.note}`)
      .join("")}`,
  };
}
