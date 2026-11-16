// H4 proof (development time). Usage: node proof.ts <evidence dir> <tag> [hands|holds|bends|poses|clips|all]
// Renders without private content only (generated stand-ins and the base bodies).
import fs from "node:fs";
import path from "node:path";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { forward, solvePose } from "../../../../../src/core3d/rig/index.ts";
import { skinWithCorrectives } from "../../../../../src/core3d/rig/corrective.ts";
import {
  add,
  norm,
  qRot,
  scl,
  sub,
} from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import { sheet } from "../P7.1/render.ts";
import type { Tile } from "../P7.1/render.ts";
import { after, crossMarks, tile } from "../H3/common.ts";

const [ev, tag, what = "all"] = process.argv.slice(2);
fs.mkdirSync(ev, { recursive: true });
const log: string[] = [];
const say = (s: string) => (console.log(s), log.push(s));
const want = (s: string) => what === "all" || what.split(",").includes(s);
const SEXES: Sex[] = ["female", "male"];
const rigs = new Map<Sex, ReturnType<typeof after>>();
const rigOf = (s: Sex) => {
  if (!rigs.has(s)) rigs.set(s, after(s));
  return rigs.get(s)!;
};
const SKIN: V3 = [0.84, 0.68, 0.58];
const OBJ: V3 = [0.45, 0.55, 0.7];

/** Three views of a hand: back, palm, thumb side, centred on the palm. */
function handViews(
  sk: ReturnType<typeof after>["skeleton"],
  pose: ReturnType<typeof solvePose>["pose"],
  side = "L",
) {
  const posed = forward(sk, pose);
  const hi = sk.byName.get(`hand.${side}`)!;
  const w = posed.world[hi];
  const centre = add(w.t, qRot(w.q, [0, sk.bones[hi].length * 0.9, 0]));
  const palm = qRot(w.q, [0, 0, 1]);
  const along = qRot(w.q, [0, 1, 0]);
  const thumbSide = qRot(w.q, [side === "L" ? -1 : 1, 0, 0]);
  return {
    centre,
    views: [
      { name: "back", dir: scl(palm, -1), up: along },
      { name: "palm", dir: palm, up: along },
      {
        name: "thumb side",
        dir: norm(add(thumbSide, scl(palm, 0.2))),
        up: along,
      },
    ],
  };
}

if (want("hands")) {
  const g = await import("../../../../../src/core3d/rig/grip.ts");
  for (const sex of SEXES) {
    const aft = rigOf(sex);
    const mesh = { positions: aft.f.positions, triangles: aft.f.triangles };
    const h = {
      mesh,
      sk: aft.skeleton,
      w: aft.weights,
      correctives: aft.correctives,
    };
    const rows: Tile[][] = [];
    const labels: string[][] = [];
    for (const n of ["relaxed", "fist", "point", "pinch"] as const) {
      const t0 = performance.now();
      const r = g.handPose(h, n, "L");
      const s = skinWithCorrectives(
        mesh,
        aft.skeleton,
        aft.weights,
        r.pose,
        aft.correctives,
      );
      const c = crossMarks(s.positions, mesh.triangles);
      const pad =
        n === "pinch"
          ? g.skinGap(h, s.positions, "thumb_3.L", "index_3.L")
          : NaN;
      say(
        `${sex} hand ${n} (${Math.round(performance.now() - t0)} ms): ${r.reply.replace(/\n/g, " | ")}; whole body ${c.count} crossings${n === "pinch" ? `; pads ${(pad * 1000).toFixed(1)} mm apart` : ""}`,
      );
      const hv = handViews(aft.skeleton, r.pose);
      rows.push(
        hv.views.map((v) =>
          tile(
            s.positions,
            mesh.triangles,
            v.dir,
            v.up,
            hv.centre,
            2600,
            300,
            c.marks,
          ),
        ),
      );
      labels.push(
        hv.views.map(
          (v) =>
            `${sex} ${n} ${v.name}: ${c.count} x${n === "pinch" ? `, pads ${(pad * 1000).toFixed(1)} mm` : ""}`,
        ),
      );
    }
    // grips: a cylinder and a pistol grip in the rest hand
    const rest = solvePose(aft.skeleton, { name: "rest" });
    const hi = aft.skeleton.byName.get("hand.L")!;
    const sock = aft.skeleton.sockets.find((x) => x.name === "grip.L")!;
    const W = rest.posed.world[hi];
    const palmN = qRot(W.q, [0, 0, 1]);
    const across = norm(qRot(W.q, sock.axis!));
    const palmPt = add(W.t, qRot(W.q, sub(sock.local, [0, 0, 0.025])));
    const along = qRot(W.q, [0, 1, 0]);
    const cyl = {
      kind: "cylinder" as const,
      name: "cylinder r 17 mm",
      centre: add(palmPt, scl(palmN, 0.021)),
      axis: across,
      radius: 0.017,
      length: 0.14,
    };
    const pg = g.pistolGripMesh(
      add(palmPt, scl(palmN, 0.028)),
      norm(add(across, scl(along, -0.25))),
      palmN,
      { width: 0.03, depth: 0.05, height: 0.12 },
    );
    const pgo = {
      kind: "mesh" as const,
      name: "pistol grip",
      positions: pg.positions,
      triangles: pg.triangles,
    };
    for (const o of [cyl, pgo]) {
      const t0 = performance.now();
      const seated = g.openForGrip(h, rest.pose, "L", o, palmN);
      const o2 = seated.object;
      const f1 = g.closeFingers(h, seated.pose, "L", {
        fingers: ["index", "middle", "ring", "little"],
        object: o2,
      });
      const f2 = g.closeThumb(h, f1.pose, "L", { object: o2 });
      const s = skinWithCorrectives(
        mesh,
        aft.skeleton,
        aft.weights,
        f2.pose,
        aft.correctives,
      );
      const c = crossMarks(s.positions, mesh.triangles);
      say(
        `${sex} grip ${o.name} (${Math.round(performance.now() - t0)} ms): seated ${(seated.moved * 1000).toFixed(0)} mm; ${f1.reply.replace(/\n/g, " | ")} || ${f2.reply}; whole body ${c.count} crossings`,
      );
      const om =
        o2.kind === "cylinder"
          ? g.cylinderMesh(o2.centre, o2.axis, o2.radius, o2.length, 20)
          : {
              positions: o2.positions as Float64Array,
              triangles: o2.triangles as Uint32Array,
            };
      const both = g.joinMeshes([
        { positions: s.positions, triangles: mesh.triangles },
        om,
      ]);
      const nT = mesh.triangles.length / 3;
      const hv = handViews(aft.skeleton, f2.pose);
      rows.push(
        hv.views.map((v) =>
          tile(
            both.positions,
            both.triangles,
            v.dir,
            v.up,
            hv.centre,
            2600,
            300,
            c.marks,
            (t) => (t >= nT ? OBJ : SKIN),
          ),
        ),
      );
      labels.push(
        hv.views.map((v) => `${sex} ${o.name} ${v.name}: ${c.count} x`),
      );
    }
    await sheet(
      path.join(ev, `hands-${sex}-${tag}.png`),
      rows,
      labels,
      `${sex} left hand with thumb opposition: named poses and grips (back, palm, thumb side). Linear blend + correctives. Red = crossings; blue = held object.`,
    );
  }
}

fs.writeFileSync(
  path.join(ev, `proof-${tag}-${what.replace(/,/g, "+")}.txt`),
  log.join("\n") + "\n",
);
