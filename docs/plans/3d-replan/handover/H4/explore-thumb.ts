// H4 exploration (development time): what the thumb's three angles do, in the palm's frame.
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { baseRig } from "../../../../../src/core3d/human/rig.ts";
import { forward, solvePose } from "../../../../../src/core3d/rig/index.ts";
import { dot, qRot, rApply, sub } from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";

const t0 = performance.now();
const f = loadBase("female");
const r = baseRig(f, { correctives: false });
console.log(`rig ${Math.round(performance.now() - t0)} ms`);
const sk = r.skeleton;
const hi = sk.byName.get("hand.L")!;
const t = ["thumb_1.L", "thumb_2.L", "thumb_3.L"].map((n) => sk.byName.get(n)!);
for (const i of [hi, ...t])
  console.log(
    sk.bones[i].name,
    JSON.stringify(sk.bones[i].limits),
    sk.bones[i].length.toFixed(4),
  );
function frame(pose: ReturnType<typeof solvePose>["pose"]) {
  const P = forward(sk, pose);
  const H = P.world[hi];
  // hand frame: Y along, Z palm, X across (for the left hand, -X is toward the thumb?)
  const loc = (p: V3) => {
    const d = sub(p, H.t);
    return [
      dot(d, qRot(H.q, [1, 0, 0])),
      dot(d, qRot(H.q, [0, 1, 0])),
      dot(d, qRot(H.q, [0, 0, 1])),
    ]
      .map((x) => (x * 1000).toFixed(0))
      .join(",");
  };
  const tip = rApply(P.world[t[2]], [0, sk.bones[t[2]].length, 0]);
  const mid = P.world[t[1]].t as V3;
  return `mcp ${loc(mid)} tip ${loc(tip)} (hand frame mm: x, along, palm)`;
}
const rest = solvePose(sk, { name: "r" }).pose;
console.log("rest", frame(rest));
const ib = sk.byName.get("index_1.L")!,
  lb = sk.byName.get("little_1.L")!,
  mb = sk.byName.get("middle_2.L")!;
{
  const P = forward(sk, rest);
  const H = P.world[hi];
  for (const b of [ib, lb, mb]) {
    const d = sub(P.world[b].t as V3, H.t);
    console.log(
      sk.bones[b].name,
      [0, 1, 2]
        .map((k) =>
          (
            dot(
              d,
              qRot(
                H.q,
                [
                  [1, 0, 0],
                  [0, 1, 0],
                  [0, 0, 1],
                ][k] as V3,
              ),
            ) * 1000
          ).toFixed(0),
        )
        .join(","),
    );
  }
}
for (const ax of ["x", "y", "z"] as const)
  for (const v of [-30, 30, 60]) {
    const p = solvePose(sk, { name: "t" }).pose;
    p.angles[t[0]][ax] = v;
    console.log(`thumb_1 ${ax} ${v}:`, frame(p));
  }
