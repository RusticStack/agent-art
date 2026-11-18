// P7.10 face route (development time): morphs carried onto the template; checks at weight 1 and for
// four people seeds per sex.
import { headOf } from "./frame.ts";
import {
  withHumanMorphs,
  generatePerson,
} from "../../../../../../src/core3d/human/morphs.ts";
import {
  carryMorphs,
  mixed,
  morphCheck,
} from "../../../../../../src/core3d/human/head-carry.ts";
export function carriedOf(sex: "female" | "male") {
  const h = headOf(sex);
  const f = withHumanMorphs(h.base).fixed;
  return { ...h, c: carryMorphs(h.m, f as never, h.fr) };
}
if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  for (const sex of ["female", "male"] as const) {
    const { m, c } = carriedOf(sex);
    console.log(sex, c.lines.join(" "));
    const rows = c.names.map((n) =>
      morphCheck(m, mixed(m, c, { [n]: 1 }).P, n),
    );
    console.log(
      "  at weight 1: " +
        rows
          .filter(
            (r) =>
              r.flipped ||
              r.planeTurn > 6 ||
              ["jaw_open", "smile", "brow_up"].includes(r.name),
          )
          .map(
            (r) =>
              `${r.name} turn ${r.planeTurn} flipped ${r.flipped} gap ${r.mouthGap} lip area ${r.lipArea}`,
          )
          .join("; "),
    );
    for (const mn of (
      process.env.CARRY_SHOW ?? "jaw_open,smile,brow_down"
    ).split(",")) {
      const P = mixed(m, c, { [mn]: 1 }).P;
      const nt = m.T.length / 3;
      const area = (Q: ArrayLike<number>, t: number) => {
        const [a, b, d] = [0, 1, 2].map((q) => m.T[t * 3 + q]);
        const u = [
            Q[b * 3] - Q[a * 3],
            Q[b * 3 + 1] - Q[a * 3 + 1],
            Q[b * 3 + 2] - Q[a * 3 + 2],
          ],
          v = [
            Q[d * 3] - Q[a * 3],
            Q[d * 3 + 1] - Q[a * 3 + 1],
            Q[d * 3 + 2] - Q[a * 3 + 2],
          ];
        return [
          u[1] * v[2] - u[2] * v[1],
          u[2] * v[0] - u[0] * v[2],
          u[0] * v[1] - u[1] * v[0],
        ];
      };
      const out: string[] = [];
      for (let t = 0; t < nt; t++) {
        const n0 = area(m.P, t),
          n1 = area(P, t);
        const dot = n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2];
        const r = Math.hypot(...n1) / Math.hypot(...n0);
        const nm = [0, 1, 2].map((q) => m.names[m.T[t * 3 + q]]).join("/");
        if (dot < 0) out.push(`flip ${nm}`);
        else if (
          /^lip_/.test(m.zone[t]) &&
          Math.abs(r - 1) > 0.15 &&
          !nm.startsWith("R.")
        )
          out.push(`${nm} x${r.toFixed(2)}`);
      }
      console.log(`  ${mn}: ` + out.join(", "));
    }
    for (const wj of [0.3, 0.5]) {
      const r = morphCheck(m, mixed(m, c, { jaw_open: wj }).P, "jaw");
      console.log(
        `  jaw_open ${wj}: gap ${r.mouthGap} mm, lip area change ${r.lipArea}, turn ${r.planeTurn}, flipped ${r.flipped}`,
      );
    }
    for (let s = 1; s <= 4; s++) {
      const w = generatePerson(sex, s).weights;
      const r = morphCheck(m, mixed(m, c, w).P, "seed " + s);
      console.log(
        `  seed ${s}: turn ${r.planeTurn} flipped ${r.flipped} gap ${r.mouthGap}`,
      );
    }
  }
}
