// H3 exploration (development time): joints of the base skeleton against the landmarks.
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { baseSkeleton } from "../../../../../src/core3d/human/rig.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/mesh.ts";

for (const sex of ["female", "male"] as const) {
  const f = loadBase(sex);
  const b = baseSkeleton(f);
  console.log(sex, b.reply);
  console.log(JSON.stringify(b.joints));
  const sk = b.skeleton;
  const show = (n: string) => {
    const x = sk.bones[sk.byName.get(n)!];
    console.log(n, x.head.map((v) => v.toFixed(3)).join(","), "->", x.tail.map((v) => v.toFixed(3)).join(","), (x.length * 1000).toFixed(0), "mm");
  };
  for (const n of ["upper_arm.L", "forearm.L", "forearm_twist.L", "hand.L", "thumb_1.L", "thumb_2.L", "thumb_3.L", "index_1.L", "index_2.L", "index_3.L", "little_1.L", "upper_leg.L", "lower_leg.L", "foot.L"]) show(n);
  // region boundaries: vertices of leaf a with a neighbour in leaf b
  const leaf = new Map(f.regions.map((r) => [r.name, new Set(r.vertices)]));
  const nb: Set<number>[] = Array.from({ length: f.positions.length / 3 }, () => new Set());
  for (let t = 0; t < f.triangles.length; t += 3) for (let k = 0; k < 3; k++) nb[f.triangles[t + k]].add(f.triangles[t + ((k + 1) % 3)]);
  const bnd = (a: string, b: string) => {
    const A = leaf.get(a)!, B = leaf.get(b)!;
    let c = [0, 0, 0], n = 0;
    for (const v of A) if ([...nb[v]].some((u) => B.has(u))) { for (let q = 0; q < 3; q++) c[q] += f.positions[3 * v + q]; n++; }
    for (const v of B) if ([...nb[v]].some((u) => A.has(u))) { for (let q = 0; q < 3; q++) c[q] += f.positions[3 * v + q]; n++; }
    return c.map((x) => (x / n).toFixed(3)).join(",") + ` (${n})`;
  };
  for (const fi of ["thumb", "index", "little"]) console.log(fi, "1/2", bnd(`left_${fi}_1`, `left_${fi}_2`), "2/3", bnd(`left_${fi}_2`, `left_${fi}_3`), "palm/1", bnd(`left_palm`, `left_${fi}_1`), "back/1", bnd(`left_hand_back`, `left_${fi}_1`));
  console.log("elbow", bnd("left_upper_arm", "left_forearm"), "wrist", bnd("left_forearm", "left_hand_back"), "knee", bnd("left_thigh", "left_shin"));
  for (const n of ["left_shoulder", "left_elbow", "left_wrist", "left_knuckle_index", "left_knuckle_thumb", "left_hip", "left_knee", "left_ankle"])
    console.log(n, (landmarkAt(f, n) as number[]).map((v) => v.toFixed(3)).join(","));
}
