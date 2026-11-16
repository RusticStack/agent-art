// H4 development: crossings and thickness kept at every stated bend for rig variants (numbers only).
// Usage: node bends-compare.ts <sex> <variant,...> where a variant is fold|volume with -nosmooth
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { BENDS, baseRig } from "../../../../../src/core3d/human/rig.ts";
import {
  crossings,
  skinWithCorrectives,
  solvePose,
} from "../../../../../src/core3d/rig/index.ts";
import { forward } from "../../../../../src/core3d/rig/pose.ts";
import { thicknessKept } from "../../../../../src/core3d/rig/measure.ts";

const [sex, variants] = process.argv.slice(2) as [Sex, string];
const f = loadBase(sex);
const mesh = { positions: f.positions, triangles: f.triangles };
for (const v of variants.split(",")) {
  const t0 = performance.now();
  const r = baseRig(f, {
    ...(v.startsWith("default")
      ? {}
      : {
          target: v.startsWith("fold")
            ? ("fold" as const)
            : ("volume" as const),
        }),
    smoothing: !v.endsWith("-nosmooth"),
  });
  const parts: string[] = [];
  let sum = 0;
  for (const b of BENDS) {
    const p = solvePose(r.skeleton, b.pose).pose;
    const P = skinWithCorrectives(
      mesh,
      r.skeleton,
      r.weights,
      p,
      r.correctives,
    ).positions;
    const c = crossings(P, f.triangles).count;
    const t = thicknessKept(
      mesh,
      r.skeleton,
      r.weights,
      forward(r.skeleton, p),
      P,
      b.joint,
    );
    sum += c;
    parts.push(`${b.name} ${c}x ${t.mean.toFixed(2)}`);
    if (c > 3 && process.env.WHERE) {
      const T = f.triangles;
      const owner = (t: number) => {
        const s = new Map<number, number>();
        for (let k = 0; k < 3; k++)
          for (let j = 0; j < 4; j++) {
            const bb = r.weights.joints[4 * T[3 * t + k] + j];
            if (bb >= 0)
              s.set(
                bb,
                (s.get(bb) ?? 0) + r.weights.shares[4 * T[3 * t + k] + j],
              );
          }
        return r.skeleton.bones[[...s].sort((x, y) => y[1] - x[1])[0][0]].name;
      };
      const n = new Map<string, number>();
      for (const [x, y] of crossings(P, T).pairs) {
        const k = [owner(x), owner(y)].sort().join("/");
        n.set(k, (n.get(k) ?? 0) + 1);
      }
      console.log(
        `   ${b.name}: ${[...n].map(([k, q]) => `${k} ${q}`).join(", ")}`,
      );
    }
  }
  console.log(
    `${sex} ${v} (${Math.round(performance.now() - t0)} ms, ${r.correctives.length} correctives): total ${sum} | ${parts.join(" | ")}`,
  );
}
