// H4 proof (development time). Usage: node proof.ts <evidence dir> <tag> [hands|holds|bends|poses|clips|all]
// Renders without private content only (generated stand-ins and the base bodies).
import fs from "node:fs";
import path from "node:path";
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import {
  crossings,
  forward,
  solvePose,
} from "../../../../../src/core3d/rig/index.ts";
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

/** The crossing pairs grouped by the bones that own their triangles (most share at the corners). */
function whereCross(a: ReturnType<typeof after>, P: ArrayLike<number>): string {
  const T = a.f.triangles;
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
  return (
    [...n]
      .sort((p, q) => q[1] - p[1])
      .map(([k, v]) => `${k} ${v}`)
      .join(", ") || "none"
  );
}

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

/** Two views of a bent joint: along the hinge (the profile) and into the crook. */
function jointViews(
  sk: ReturnType<typeof after>["skeleton"],
  pose: ReturnType<typeof solvePose>["pose"],
  joint: string,
) {
  const posed = forward(sk, pose);
  const i = sk.byName.get(joint)!;
  const b = sk.bones[i];
  const J = posed.world[i].t as V3;
  const hinge = qRot(posed.world[i].q, [1, 0, 0]);
  const pDir = qRot(posed.world[b.parent].q, [0, 1, 0]);
  const cDir = qRot(posed.world[i].q, [0, 1, 0]);
  let inner = sub(cDir, pDir);
  if (Math.hypot(...inner) < 1e-3) inner = qRot(posed.world[i].q, [0, 0, 1]);
  inner = norm(inner);
  const upOf = (d: V3): V3 => (Math.abs(d[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]);
  const profile = norm(hinge);
  const crook = norm(add(inner, scl(profile, 0.6)));
  return { J, views: [profile, crook].map((d) => ({ dir: d, up: upOf(d) })) };
}

if (want("bends")) {
  const { BENDS, baseRig } =
    await import("../../../../../src/core3d/human/rig.ts");
  const { loadBase } = await import("../../../../../src/core3d/human/base.ts");
  const { thicknessKept } =
    await import("../../../../../src/core3d/rig/measure.ts");
  const groups: Record<string, string[]> = {
    arms: [
      "elbow 90",
      "elbow 140",
      "shoulder up",
      "shoulder forward",
      "shoulder across",
      "wrist 70",
      "wrist twist 90",
    ],
    legs: ["knee 120", "knee 150", "hip 90", "hip 110", "neck 40"],
    fingers: [
      "thumb curl",
      "index curl",
      "middle curl",
      "ring curl",
      "little curl",
    ],
  };
  for (const sex of SEXES) {
    const f = loadBase(sex);
    const mesh = { positions: f.positions, triangles: f.triangles };
    const bef = baseRig(f, { target: "fold" });
    const aft = baseRig(f);
    for (const [g, names] of Object.entries(groups)) {
      const rows: Tile[][] = [];
      const labels: string[][] = [];
      for (const n of names) {
        const b = BENDS.find((x) => x.name === n)!;
        const m = (r: typeof aft) => {
          const p = solvePose(r.skeleton, b.pose).pose;
          const P = skinWithCorrectives(
            mesh,
            r.skeleton,
            r.weights,
            p,
            r.correctives,
          ).positions;
          const c = crossMarks(P, mesh.triangles);
          const t = thicknessKept(
            mesh,
            r.skeleton,
            r.weights,
            forward(r.skeleton, p),
            P,
            b.joint,
          );
          return { p, P, c, t };
        };
        const mb = m(bef),
          ma = m(aft);
        say(
          `${sex} ${n}: before (H3 correctives, fold target) ${mb.c.count} crossings, thickness ${mb.t.mean.toFixed(3)} (least ${mb.t.least.toFixed(2)}); after (volume target) ${ma.c.count} crossings, thickness ${ma.t.mean.toFixed(3)} (least ${ma.t.least.toFixed(2)}), ${ma.t.vertices} vertices`,
        );
        const scale =
          g === "fingers"
            ? 4200
            : n.startsWith("wrist")
              ? 2200
              : g === "legs"
                ? 900
                : 1300;
        const jb = jointViews(bef.skeleton, mb.p, b.joint);
        const ja = jointViews(aft.skeleton, ma.p, b.joint);
        rows.push([
          tile(
            mb.P,
            mesh.triangles,
            jb.views[0].dir,
            jb.views[0].up,
            jb.J,
            scale,
            300,
            mb.c.marks,
          ),
          tile(
            ma.P,
            mesh.triangles,
            ja.views[0].dir,
            ja.views[0].up,
            ja.J,
            scale,
            300,
            ma.c.marks,
          ),
          tile(
            ma.P,
            mesh.triangles,
            ja.views[1].dir,
            ja.views[1].up,
            ja.J,
            scale,
            300,
            ma.c.marks,
          ),
        ]);
        labels.push([
          `${sex} ${n} BEFORE: ${mb.c.count} x, thick ${mb.t.mean.toFixed(2)}`,
          `AFTER profile: ${ma.c.count} x, thick ${ma.t.mean.toFixed(2)}`,
          `AFTER crook`,
        ]);
      }
      await sheet(
        path.join(ev, `bends-${g}-${sex}-${tag}.png`),
        rows,
        labels,
        `${sex} ${g}: before (H3 correctives) | after (volume-target correctives), linear blend as a file plays it. Red = crossings; thick = thickness kept at the joint.`,
      );
    }
  }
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

if (want("holds")) {
  const { solveHold } = await import("../../../../../src/core3d/rig/hold.ts");
  const { joinMeshes } = await import("../../../../../src/core3d/rig/grip.ts");
  const { landmarkAt } =
    await import("../../../../../src/core3d/soft/fixed/mesh.ts");
  const { rifleStandIn, pistolStandIn } = await import("./standins.ts");
  const stances = [
    ["shouldered rifle", "shouldered", rifleStandIn(), "on"],
    ["low ready rifle", "low_ready", rifleStandIn(), "along"],
    ["pistol, two hands", "pistol_two", pistolStandIn(), "on"],
    ["pistol, one hand", "pistol_one", pistolStandIn(), "on"],
  ] as const;
  for (const sex of SEXES) {
    const aft = rigOf(sex);
    const mesh = { positions: aft.f.positions, triangles: aft.f.triangles };
    const h = {
      mesh,
      sk: aft.skeleton,
      w: aft.weights,
      correctives: aft.correctives,
    };
    const eye = landmarkAt(aft.f, "right_eye") as V3;
    const rows: Tile[][] = [];
    const labels: string[][] = [];
    for (const [label, stance, object, trigger] of stances) {
      const t0 = performance.now();
      const r = solveHold(h, { name: label, object, stance, eye, trigger });
      say(
        `${sex} ${label} (${Math.round(performance.now() - t0)} ms): ${r.reply.replace(/\n/g, " | ")}`,
      );
      const s = skinWithCorrectives(
        mesh,
        aft.skeleton,
        aft.weights,
        r.pose,
        aft.correctives,
      ).positions;
      const c = crossMarks(s, mesh.triangles);
      say(`   crossings by bones: ${whereCross(aft, s)}`);
      const both = joinMeshes([
        { positions: s, triangles: mesh.triangles },
        r.report.mesh,
      ]);
      const nT = mesh.triangles.length / 3;
      const col = (t: number): V3 => (t >= nT ? OBJ : SKIN);
      const E = r.report.eyeAt;
      const d = norm(qRot(r.report.place.q, [0, 0, 1]));
      // first person: only what lies in front of the eye
      const front: number[] = [];
      const ids: number[] = [];
      for (let t = 0; t < both.triangles.length; t += 3) {
        let z = 0;
        for (let k = 0; k < 3; k++) {
          const v = both.triangles[t + k];
          z +=
            ((both.positions[3 * v] - E[0]) * d[0] +
              (both.positions[3 * v + 1] - E[1]) * d[1] +
              (both.positions[3 * v + 2] - E[2]) * d[2]) /
            3;
        }
        if (z > 0.06) {
          front.push(
            both.triangles[t],
            both.triangles[t + 1],
            both.triangles[t + 2],
          );
          ids.push(t / 3);
        }
      }
      const gC = add(
        r.report.place.t,
        qRot(r.report.place.q, object.frames.grip.at),
      );
      const centre = add(scl(add(gC, add(E, scl(d, 0.3))), 0.5), [0, -0.05, 0]);
      rows.push([
        tile(
          both.positions,
          Uint32Array.from(front),
          scl(d, -1),
          [0, 1, 0],
          add(E, add(scl(d, 0.4), [0, -0.12, 0])),
          900,
          360,
          undefined,
          (t) => (c.marks.has(ids[t]) ? [0.95, 0.15, 0.1] : col(ids[t])),
        ),
        tile(
          both.positions,
          both.triangles,
          [-1, 0.05, 0],
          [0, 1, 0],
          centre,
          700,
          360,
          c.marks,
          col,
        ),
        tile(
          both.positions,
          both.triangles,
          norm([-0.7, 0.35, 0.7]),
          [0, 1, 0],
          centre,
          800,
          360,
          c.marks,
          col,
        ),
      ]);
      const rep = r.report;
      labels.push([
        `${sex} ${label}, from the eye: ${c.count} x`,
        `side: palms ${rep.hands.map((x) => x.mm.toFixed(0)).join(" / ")} mm${rep.butt !== undefined ? `, butt ${rep.butt.toFixed(0)} mm` : ""}${rep.eye !== undefined ? `, eye ${rep.eye.toFixed(0)} mm` : ""}`,
        `three-quarter${rep.trigger !== undefined ? `: trigger ${rep.trigger.toFixed(0)} mm` : ""}${rep.nearStop.length ? `, ${rep.nearStop.length} near stop` : ""}`,
      ]);
    }
    await sheet(
      path.join(ev, `holds-${sex}-${tag}.png`),
      rows,
      labels,
      `${sex}: hold statements on stand-ins (blue). From the eye (first person), the right side, three-quarter front. Red = crossings.`,
    );
  }
}

fs.writeFileSync(
  path.join(ev, `proof-${tag}-${what.replace(/,/g, "+")}.txt`),
  log.join("\n") + "\n",
);
