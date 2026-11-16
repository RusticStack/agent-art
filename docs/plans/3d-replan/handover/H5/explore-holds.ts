// H5 development: where the crossings of each hold come from. Usage: node explore-holds.ts <sex> [stance,...]
import { after } from "../H3/common.ts";
import { solveHold } from "../../../../../src/core3d/rig/hold.ts";
import {
  crossings,
  skinWithCorrectives,
} from "../../../../../src/core3d/rig/index.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/mesh.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import { rifleStandIn, pistolStandIn } from "../H4/standins.ts";

const [sex, which = "shouldered,low_ready,pistol_two,pistol_one"] =
  process.argv.slice(2) as [Sex, string];
const a = after(sex);
const mesh = { positions: a.f.positions, triangles: a.f.triangles };
const h = { mesh, sk: a.skeleton, w: a.weights, correctives: a.correctives };
const eye = landmarkAt(a.f, "right_eye") as V3;
export function owners(P: ArrayLike<number>) {
  const T = mesh.triangles;
  const owner = (t: number) => {
    const s = new Map<number, number>();
    for (let k = 0; k < 3; k++) {
      const v = T[3 * t + k];
      for (let j = 0; j < 4; j++) {
        const b = a.weights.joints[4 * v + j];
        if (b >= 0) s.set(b, (s.get(b) ?? 0) + a.weights.shares[4 * v + j]);
      }
    }
    let best = -1,
      bw = -1;
    for (const [b, w] of s) if (w > bw) [best, bw] = [b, w];
    return a.skeleton.bones[best].name;
  };
  const n = new Map<string, number>();
  for (const [x, y] of crossings(P, T).pairs) {
    const k = [owner(x), owner(y)].sort().join("/");
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  return [...n].map(([k, v]) => `${k} ${v}`).join(", ") || "none";
}
for (const st of which.split(",")) {
  const object = st.startsWith("pistol") ? pistolStandIn() : rifleStandIn();
  const t0 = performance.now();
  const r = solveHold(h, {
    name: st,
    object,
    stance: st as "shouldered",
    eye,
    trigger: st === "low_ready" ? "along" : "on",
  });
  const P = skinWithCorrectives(
    mesh,
    a.skeleton,
    a.weights,
    r.pose,
    a.correctives,
  ).positions;
  console.log(
    `${sex} ${st} ${Math.round(performance.now() - t0)} ms: ${r.reply.split("\n").slice(0, 4).join(" | ")}`,
  );
  console.log("   by bones:", owners(P));
  const ang = (n: string) => {
    const x = r.pose.angles[a.skeleton.byName.get(n)!];
    return `${n} ${Math.round(x.x)},${Math.round(x.y)},${Math.round(x.z)}`;
  };
  console.log(
    "   ",
    [
      "spine",
      "chest",
      "upper_chest",
      "neck",
      "head",
      "shoulder.R",
      "shoulder.L",
      "upper_arm.R",
      "upper_arm.L",
      "forearm.R",
      "forearm.L",
      "hand.R",
      "hand.L",
    ]
      .map(ang)
      .join("; "),
  );
  // the torso alone: arms back at rest
  const p2 = {
    ...r.pose,
    angles: r.pose.angles.map((x, i) =>
      /arm|hand|thumb|index|middle|ring|little|forearm/.test(
        a.skeleton.bones[i].name,
      )
        ? { x: 0, y: 0, z: 0 }
        : { ...x },
    ),
  };
  const P2 = skinWithCorrectives(
    mesh,
    a.skeleton,
    a.weights,
    p2,
    a.correctives,
  ).positions;
  console.log("   torso only:", owners(P2));
}
