// H8 diagnosis (development time): the arm skin's crossings by surface pair (skin, sleeve, glove by
// face role, cut cap), at rest and in a composition; only pairs between triangles that cross
// nothing at rest are counted for the pose (what the frame check gates on).
// node diag-cross.ts <sex> <bare|dressed> [<solved json> <key>] [--scale k] [--cut c]
import { existsSync, readFileSync } from "node:fs";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { FP_COMPOSITIONS, fpCompose, fpSkin } from "../../../../../src/core3d/rig/fparms.ts";
import type { FpComposition } from "../../../../../src/core3d/rig/fparms.ts";
import { crossings } from "../../../../../src/core3d/rig/measure.ts";
import { CLOTH, person, rigs } from "./setup.ts";

const args = process.argv.slice(2);
const [sex, dress, json, key] = args as [Sex, "bare" | "dressed", string?, string?];
const opt = (n: string) => (args.indexOf(n) >= 0 ? args[args.indexOf(n) + 1] : undefined);
const p = person(sex, dress);
const rig = rigs(p, { scale: +(opt("--scale") ?? 1.25), cut: +(opt("--cut") ?? 0.7) }).rifle;
let comp: FpComposition = FP_COMPOSITIONS.long.ready!;
if (json && key && existsSync(json)) {
  const k = JSON.parse(readFileSync(json, "utf8"))[key];
  comp = k.c;
  rig.camera.weaponFov = k.fov;
}
const kind = (t: number) => {
  const j = rig.triFrom[t];
  if (j < 0) return "cap";
  const s = p.src[j];
  if (s.kind === "body") return "skin";
  const piece = p.pieces[s.piece!];
  const role = ["out", "in", "rim", "band", "detail"][piece.role[s.tri]];
  return `${s.colour === CLOTH.glove ? "glove" : "sleeve"}.${role}`;
};
const T = Uint32Array.from(rig.mesh.triangles).subarray(0, rig.armsT * 3);
const rest = new Set<number>();
for (const [a, b] of crossings(Float64Array.from(rig.mesh.positions).subarray(0, rig.armsV * 3), T).pairs) {
  rest.add(a);
  rest.add(b);
}
const pose = fpCompose(rig, comp, {}).pose;
const P = fpSkin(rig, pose);
const c = crossings(P.subarray(0, rig.armsV * 3), T);
const m = new Map<string, number>();
for (const [a, b] of c.pairs) {
  if (rest.has(a) || rest.has(b)) continue;
  const sideA = rig.sideOf[T[3 * a]] ? "R" : "L",
    sideB = rig.sideOf[T[3 * b]] ? "R" : "L";
  const k = [`${sideA}:${kind(a)}`, `${sideB}:${kind(b)}`].sort().join(" x ");
  m.set(k, (m.get(k) ?? 0) + 1);
}
console.log(`${key ?? "ready (preset)"}: ${c.count} in all; the pose's own by pair:`, JSON.stringify([...m].sort((x, y) => y[1] - x[1])));
