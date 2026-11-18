// H9 proof, step 1 (development time): the support hand on the hand guard, bare, rifle ready, from
// H8's solved composition. Row 1: H8 (H8's carbine with its 78 mm stand-in guard, H8's closing).
// Row 2: H9 (the real-size guard, grasp.ts). Views: from the eye, from below, from outside, along
// the guard from the muzzle, the frame. Prints the section 4 numbers and the visible share.
// node step1.ts <sex> <solved json> <out dir> [private dir] [target crop ...] [--elbows]
import { readFileSync, writeFileSync } from "node:fs";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import {
  fpCompose,
  fpForward,
  fpSkin,
} from "../../../../../src/core3d/rig/fparms.ts";
import type {
  FpComposition,
  FpPose,
  FpRig,
} from "../../../../../src/core3d/rig/fparms.ts";
import { fpRig } from "../../../../../src/core3d/rig/fparms.ts";
import {
  graspReport,
  handData,
  partShape,
} from "../../../../../src/core3d/rig/grasp.ts";
import type {
  GripPart,
  PartShape,
} from "../../../../../src/core3d/rig/grasp.ts";
import { fingerReport } from "../../../../../src/core3d/rig/fpfingers.ts";
import {
  DEG,
  add,
  cross,
  dot,
  norm,
  qAxis,
  qFromTo,
  qMul,
  qRot,
  sub,
} from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import { background, draw, loadTile, writeSheet } from "../H7/render.ts";
import type { Img, Paint } from "../H7/render.ts";
import { frame, shrink } from "../H8/render8.ts";
import { paintOf, person } from "../H8/setup.ts";
import { carbine as carbine8 } from "../H8/weapons.ts";
import { carbine as carbine9 } from "./weapons.ts";

const [sex, keepFile, outDir, privDir, ...crops] = process.argv
  .slice(2)
  .filter((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--elbow") as [
  Sex,
  string,
  string,
  string?,
  ...string[],
];
const kept = JSON.parse(readFileSync(keepFile, "utf8"));
const k = kept[`${sex}:dressed:rifle:ready`] as {
  c: FpComposition;
  fov: number;
  near?: number;
};
const t0 = performance.now();
const p = person(sex, "bare");
const g8 = carbine8(),
  g9 = carbine9();
const rig8 = fpRig(p.h, { gun: g8, eye: p.eye, scale: 1.1, cut: 0.7 });
const rig9 = fpRig(p.h, { gun: g9, eye: p.eye, scale: 1.1, cut: 0.7 });
for (const r of [rig8, rig9]) {
  r.camera.weaponFov = k.fov;
  r.camera.near = k.near ?? 0.02;
}
const part9 = g9.frames.parts![0];
// H8's guard measured with the same frame; its top plane is the rail teeth's top (as the advisor's)
const part8: GripPart = { ...part9, top: 0.0426, keepOut: [] };
const ps8 = partShape(part8, g8.body),
  ps9 = partShape(part9, g9.body);
const width = (ps: PartShape) => {
  const xs = ps.section.map((q) => q[0]),
    ys = ps.section.map((q) => q[1]);
  return `${((Math.max(...xs) - Math.min(...xs)) * 1000).toFixed(0)} x ${((Math.max(...ys) - Math.min(...ys)) * 1000).toFixed(0)} mm`;
};
console.log(
  `${sex}: guard section H8 ${width(ps8)}, H9 ${width(ps9)}; palm skin ${(handData(rig9, "L").palmSkin * 1000).toFixed(1)} mm`,
);

const c8 = fpCompose(rig8, k.c, { name: "h8" });
const t1 = performance.now();
const elbowArg = process.argv.indexOf("--elbow");
let comp9: FpComposition =
  elbowArg > 0
    ? {
        ...k.c,
        support: {
          ...k.c.support!,
          elbow: process.argv[elbowArg + 1].split(",").map(Number) as [
            number,
            number,
            number,
          ],
        },
      }
    : k.c;
let c9 = fpCompose(rig9, comp9, { name: "h9" });
let elbowLine =
  elbowArg > 0
    ? `support elbow target ${comp9.support!.elbow.join(", ")} (stated)`
    : "support elbow target kept from H8's solve";
if (process.argv.includes("--elbows")) {
  // the elbow targets were solved for H8's buried anchor; an 18-point grid of the support elbow
  // picked by the grip's score, the hand in view and the forearm leaving downward stands in for the
  // solve of step 7
  const score = (c: typeof c9) => {
    const vis = visible(rig9, c.pose);
    // the grip's own score, the hand in view, and the forearm leaving downward (wrist to elbow, view y up)
    const sup = c.arms.find((a) => a.role === "support")!;
    const down = -sup.dir[1];
    return (
      (c.grasp?.place.score ?? 0) +
      (vis < 0.2 ? 100 : 0) +
      200 * Math.max(0, 0.75 - down)
    );
  };
  let best = score(c9);
  const e0 = k.c.support!.elbow;
  for (const dr of [-0.1, 0, 0.1])
    for (const df of [-0.1, 0, 0.1])
      for (const dd of [0, 0.1]) {
        if (!dr && !df && !dd) continue;
        const comp: FpComposition = {
          ...k.c,
          support: {
            ...k.c.support!,
            elbow: [e0[0] + dr, e0[1] + dd, e0[2] + df],
          },
        };
        const c = fpCompose(rig9, comp, { name: "h9" });
        const sc = score(c);
        if (sc < best) ((best = sc), (c9 = c), (comp9 = comp));
      }
  elbowLine = `support elbow target ${comp9.support!.elbow.map((x) => x.toFixed(3)).join(", ")} (H8 ${e0.map((x) => x.toFixed(3)).join(", ")}) from an 18-point grid (right and forward +-10 cm, down +10 cm)`;
}
const ms9 = performance.now() - t1;
const lines: string[] = [];
for (const [label, rig, c, ps] of [
  ["H8", rig8, c8, ps8],
  ["H9", rig9, c9, ps9],
] as const) {
  const n = graspReport(rig, c.pose, ps, "L");
  const sup = c.arms.find((a) => a.role === "support")!;
  lines.push(`${label}: ${n.reply}`);
  lines.push(
    `  flex ${n.flex.map((f) => f.map((x) => x.toFixed(0)).join("/")).join(", ")}; gaps mm ${n.gaps.map((g) => g.map((x) => x.toFixed(1)).join("/")).join(", ")}; support palm miss ${sup.mm.toFixed(1)} mm ${sup.degrees.toFixed(0)} deg, wrist ${sup.wrist.x.toFixed(0)}/${sup.wrist.y.toFixed(0)}/${sup.wrist.z.toFixed(0)}; fingers: ${fingerReport(rig, c.pose).reply}`,
  );
}
const gp = c9.grasp!.place;
lines.push(elbowLine);
lines.push(
  `H9 compose ${(ms9 / 1000).toFixed(1)} s; grasp contact ${gp.phi.toFixed(0)} deg, spin ${gp.spin.toFixed(0)} deg, along ${(gp.along * 1000).toFixed(0)} mm, offset ${(gp.offset * 1000).toFixed(1)} mm in ${gp.rounds} rounds; skin check: capsules grown ${c9.grasp!.fingers!.extraMm.map((x) => x.toFixed(1)).join("/")} mm, backed ${c9.grasp!.fingers!.backed} steps, thumb ${c9.grasp!.fingers!.thumb.map((t) => `${t.x.toFixed(0)},${t.y.toFixed(0)},${t.z.toFixed(0)}`).join(" / ")}`,
);

// ---- views
type View = "eye" | "below" | "outside" | "muzzle";
function viewQ(rig: FpRig, pose: FpPose, from: View) {
  const P = fpSkin(rig, pose);
  const hv = handData(rig, "L").verts;
  let c: V3 = [0, 0, 0];
  for (const v of hv) c = add(c, [P[3 * v], P[3 * v + 1], P[3 * v + 2]]);
  c = [c[0] / hv.length, c[1] / hv.length, c[2] / hv.length];
  let r = 0;
  for (const v of hv)
    r = Math.max(
      r,
      Math.hypot(P[3 * v] - c[0], P[3 * v + 1] - c[1], P[3 * v + 2] - c[2]),
    );
  const Wq = fpForward(rig, pose).world[rig.roots.weapon].q;
  const dir: V3 =
    from === "eye"
      ? norm(c)
      : from === "below"
        ? norm([0, 1, 0.35])
        : from === "outside"
          ? norm([-1, 0.3, 0.3])
          : norm(qRot(Wq, [0, 0.05, -1]));
  const d = r * 2.6;
  const eye = sub(c, [dir[0] * d, dir[1] * d, dir[2] * d]);
  const q0 = qFromTo(dir, [0, 0, 1]);
  const upW = qRot(q0, Math.abs(dir[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]);
  const u2 = norm([upW[0], upW[1], 0]);
  const roll = Math.atan2(
    dot(cross([0, 1, 0], u2), [0, 0, 1]),
    dot([0, 1, 0], u2),
  );
  const q = qMul(qAxis([0, 0, 1], -roll), q0);
  const Q = new Float64Array(P.length);
  for (let v = 0; v < P.length / 3; v++)
    Q.set(qRot(q, sub([P[3 * v], P[3 * v + 1], P[3 * v + 2]], eye)), 3 * v);
  return { Q, fov: (2 * Math.atan((r * 1.25) / d)) / DEG };
}
function view(
  rig: FpRig,
  pose: FpPose,
  paint: Paint,
  from: View,
  size = 400,
): Img {
  const { Q, fov } = viewQ(rig, pose, from);
  return draw(background(size, size), Q, rig.mesh.triangles, fov, paint, 0.005);
}
/** Visible share of the support hand from the eye: hand pixels with the weapon over hand pixels without. */
function visible(rig: FpRig, pose: FpPose, size = 400): number {
  const { Q, fov } = viewQ(rig, pose, "eye");
  const hv = new Set(handData(rig, "L").verts);
  const T = rig.mesh.triangles;
  const mask: Paint = {
    colour: (t) =>
      t < rig.armsT &&
      hv.has(T[3 * t]) &&
      hv.has(T[3 * t + 1]) &&
      hv.has(T[3 * t + 2])
        ? [1, 0, 0]
        : [0, 0, 1],
  };
  const count = (im: Img) => {
    let n = 0;
    for (let i = 0; i < im.w * im.h; i++)
      if (
        im.img[3 * i] > 0 &&
        im.img[3 * i + 1] === 0 &&
        im.img[3 * i + 2] === 0
      )
        n++;
    return n;
  };
  const all = count(draw(background(size, size), Q, T, fov, mask, 0.005));
  const arms = count(
    draw(
      background(size, size),
      Q,
      T.subarray(0, rig.armsT * 3),
      fov,
      mask,
      0.005,
    ),
  );
  return arms ? all / arms : 0;
}
const vis8 = visible(rig8, c8.pose),
  vis9 = visible(rig9, c9.pose);
lines.push(
  `visible share of the support hand from the eye: H8 ${(vis8 * 100).toFixed(0)} %, H9 ${(vis9 * 100).toFixed(0)} %`,
);
for (const l of lines) console.log(l);

const tiles: { im: Img; left: number; top: number; label?: string }[] = [];
const rows = [
  ["H8 (78 mm stand-in guard, H8 closing)", rig8, c8.pose, g8],
  ["H9 (48 mm guard, grasp.ts)", rig9, c9.pose, g9],
] as const;
const views: Record<string, Img[]> = {};
for (const [r, [label, rig, pose, gun]] of rows.entries()) {
  const paint = paintOf(rig, p, gun.colours);
  const top = 28 + r * 440;
  const v = (["eye", "below", "outside", "muzzle"] as View[]).map((f) =>
    view(rig, pose, paint, f),
  );
  views[r] = v;
  tiles.push({
    im: v[0],
    left: 0,
    top,
    label: `${label}: support hand from the eye`,
  });
  tiles.push({ im: v[1], left: 410, top, label: "from below" });
  tiles.push({ im: v[2], left: 820, top, label: "from outside" });
  tiles.push({
    im: v[3],
    left: 1230,
    top,
    label: "along the guard from the muzzle",
  });
  tiles.push({
    im: await shrink(frame(rig, pose, paint), 711, 400),
    left: 1640,
    top,
    label: "the frame (1280 x 720)",
  });
}
const file = `${outDir}/step1-${sex}-bare-ready.png`;
await writeSheet(
  file,
  tiles,
  2360,
  28 + 2 * 440,
  `H9 step 1, ${sex} bare, rifle ready, support hand on the hand guard: H8 above, H9 below`,
);
writeFileSync(`${outDir}/step1-${sex}-bare-ready.txt`, lines.join("\n") + "\n");
console.log(`wrote ${file}`);
if (privDir && crops.length) {
  const pt: { im: Img; left: number; top: number; label?: string }[] = [];
  const v = views[1];
  pt.push({ im: v[0], left: 0, top: 28, label: "H9 from the eye" });
  pt.push({ im: v[2], left: 410, top: 28, label: "H9 from outside" });
  pt.push({ im: v[3], left: 820, top: 28, label: "H9 along the guard" });
  for (const [i, cf] of crops.entries()) {
    const meta = (await import("sharp")).default(cf);
    const m = await meta.metadata();
    const h = Math.round((400 * m.height!) / m.width!);
    pt.push({
      im: await loadTile(cf, 0, 0, m.width!, m.height!, 400, h),
      left: 1230 + i * 410,
      top: 28,
      label: `target ${i + 1}`,
    });
  }
  const pf = `${privDir}/step1-${sex}-vs-target.png`;
  await writeSheet(
    pf,
    pt,
    2050,
    28 + 520,
    `H9 step 1, ${sex} bare: support hand beside the target crops (private)`,
  );
  console.log(`wrote ${pf}`);
}
console.log(`${((performance.now() - t0) / 1000).toFixed(0)} s`);
