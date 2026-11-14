// P2.12 probe: a thin stated rectangle, a small ringed circle and a circle with snap off, on
// generated pictures. Prints the sides, segments and radii the fit returns.
// Run: node docs/plans/3d-replan/handover/P2.12/trace-probe.ts
import { gradient } from "../../../../../src/core3d/ref/edges.ts";
import {
  fitStated,
  statedFromShape,
} from "../../../../../src/core3d/ref/stated.ts";
import { paint, sdRoundRect } from "../../../../../test/3d/ref/synthetic.ts";

const common = { pref: "nearest" as const, step: "any" as const, search: 6 };

// a thin bar 60 x 4 px, dark on light
for (const [h, sh, ang] of [
  [2, 3, 0],
  [3, 4, 0],
  [3, 6, 0],
  [4, 4, 12],
  [6, 8, 30],
  [10, 11, 0],
]) {
  const th = (ang! * Math.PI) / 180;
  const pic = paint(120, 60, (x, y) => {
    const dx = x - 60;
    const dy = y - 30;
    const u = dx * Math.cos(th) + dy * Math.sin(th);
    const v = -dx * Math.sin(th) + dy * Math.cos(th);
    return sdRoundRect([u, v], [0, 0], 30, h! / 2, 0) < 0 ? 40 : 200;
  });
  const S = statedFromShape(
    { shape: "rect", centre: [60.6, 30.4], size: [59, sh!], angle: ang },
    common,
  );
  const F = fitStated(gradient(pic), S);
  console.log(
    `bar ${h} px: sides seen ${F.sides.map((s) => (s.seen ? 1 : 0)).join("")}, segments ${F.segments.length}: ${F.segments.map((s) => s.kind).join(",")}`,
    F.sides.map((s) => s.why ?? "").join(" | "),
  );
}

// a small pin: dark disc r 5 with a light ring r 2.5 inside (a head with a highlight)
for (const r of [3, 4, 5, 7, 10]) {
  const pic = paint(60, 60, (x, y) => {
    const d = Math.hypot(x - 30, y - 30);
    // a weak rim (head 120 on 150) round a strong highlight (240)
    return d < r * 0.5 ? 240 : d < r ? 120 : 150;
  });
  const S = statedFromShape(
    { shape: "circle", centre: [30.5, 29.6], size: [r * 1.6, r * 1.6] },
    common,
  );
  const F = fitStated(gradient(pic), S);
  const p = F.sides[0]!.prim as { r?: number };
  console.log(`pin r ${r}: fitted r ${p.r?.toFixed(2)}`);
  const K = fitStated(gradient(pic), { ...S, snap: false });
  console.log(
    `  snap off: r ${(K.sides[0]!.prim as { r?: number }).r?.toFixed(2)} (stated ${(r * 0.8).toFixed(2)})`,
  );
}
