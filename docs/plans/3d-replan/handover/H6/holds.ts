// H6 development and proof numbers, item 3: the third-person holds (crossings by owner bones,
// trigger pad, butt to pocket, wrist off its stop, palms).
// node holds.ts <sex> [stances]
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { solveHold } from "../../../../../src/core3d/rig/hold.ts";
import type { HoldStance } from "../../../../../src/core3d/rig/hold.ts";
import { skinWithCorrectives } from "../../../../../src/core3d/rig/index.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/mesh.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import { after } from "../H3/common.ts";
import { owners } from "../H5/explore-holds-owners.ts";
import { pistol, rifle } from "./standins.ts";

const [sex, list] = process.argv.slice(2) as [Sex, string?];
const a = after(sex);
const mesh = { positions: a.f.positions, triangles: a.f.triangles };
const h = { mesh, sk: a.skeleton, w: a.weights, correctives: a.correctives };
const eye = landmarkAt(a.f, "right_eye") as V3;
for (const st of (list ?? "shouldered,low_ready,pistol_two,pistol_one").split(
  ",",
) as HoldStance[]) {
  const object = (st.startsWith("pistol") ? pistol() : rifle()).object;
  const t0 = performance.now();
  const r = solveHold(h, {
    name: st,
    object,
    stance: st,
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
  const rep = r.report;
  console.log(
    `${sex} ${st} (${Math.round(performance.now() - t0)} ms): ${rep.crossings} crossings [${owners(h, P)}]; palms ${rep.hands.map((x) => `${x.role} ${x.mm.toFixed(1)} mm ${x.degrees.toFixed(0)} deg`).join(", ")}; trigger ${rep.trigger?.toFixed(1) ?? "-"} mm; butt ${rep.butt?.toFixed(0) ?? "-"} mm; near stop: ${rep.nearStop.join("; ") || "none"}`,
  );
}
