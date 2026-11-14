// P2.8b: a side picture stated as a perspective view through the trace op, from a private config.
// Lines along z and y may be taken from the line finder ("auto"), kept only when they agree with the
// camera (as in P2.15's proof); hand-stated lines, twins, length, origin and fov come from the config.
//   node docs/plans/3d-replan/handover/P2.8b/camera.ts <config.json> <side name>
// config: { doc (tracing document to work on, written in place), state_dir,
//   sides: { "<name>": { picture, stands_for, origin, origin_on?, length, auto?: bool,
//     lines?: { z?: [[a,b],...], y?: [...], x?: [...] }, twins?: [{near,far}], fov?, on?: {...} } } }
// Prints the reply lines and the sketch's path; writes <state_dir>/<name>-statements.json.
import fs from "node:fs";
import path from "node:path";
import { decode } from "../../../../../src/core3d/backends/picture.ts";
import { findLineStore } from "../../../../../src/core3d/ref/linestore.ts";
import {
  planePoint,
  project,
  solvePerspective,
  type Statements,
  type V2,
  type V3,
} from "../../../../../src/core3d/ref/perspective.ts";
import { run } from "../../../../../src/core3d/ref/trace.ts";

const cfg = JSON.parse(fs.readFileSync(process.argv[2]!, "utf8"));
const name = process.argv[3]!;
const s = cfg.sides[name];
const img = await decode(s.picture);
type L2 = [V2, V2];

function autoLines(): { z: L2[]; y: L2[] } {
  const S = findLineStore(img, undefined, { min_length: 40 });
  const ang = (a: V2, b: V2) =>
    (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  const z: L2[] = [];
  const y: L2[] = [];
  const box = s.box as [number, number, number, number] | undefined;
  const inBox = (p: V2) =>
    !box ||
    (p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3]);
  for (const l of S.lines) {
    if (!inBox(l.a) || !inBox(l.b)) continue;
    const a = ((ang(l.a, l.b) % 180) + 180) % 180;
    if ((a < 14 || a > 166) && l.length >= 90 && z.length < 24)
      z.push([l.a, l.b]);
    else if (Math.abs(a - 90) < 14 && l.length >= 40 && y.length < 16)
      y.push([l.a, l.b]);
  }
  return { z, y };
}

const hand = s.lines ?? {};
const auto = s.auto ? autoLines() : { z: [], y: [] };
const along = (["z", "y", "x"] as const)
  .map((axis) => ({
    axis,
    lines: [
      ...((auto as Record<string, L2[]>)[axis] ?? []),
      ...((hand[axis] ?? []) as L2[]),
    ],
  }))
  .filter((g) => g.lines.length);
let st: Statements = {
  stands_for: s.stands_for,
  origin: s.origin,
  ...(s.origin_on ? { origin_on: s.origin_on } : {}),
  length: s.length,
  along,
  ...(s.twins ? { twins: s.twins } : {}),
  ...(s.fov !== undefined ? { fov: s.fov } : {}),
};
// found lines include edges along no axis: drop those far off the camera of the rest (hand lines kept)
if (s.auto)
  for (let round = 0; round < 3; round++) {
    const c = solvePerspective(st, img.width, img.height);
    const miss = (axis: "z" | "y", l: L2) => {
      const [a, b] = l;
      const Pa = planePoint(c.basis, s.stands_for, 0, a);
      if (!Pa) return Infinity;
      const X: V3 = [0, Pa[1], s.stands_for === "left" ? -Pa[0] : Pa[0]];
      const d: V3 = axis === "z" ? [0, 0, 0.05] : [0, 0.05, 0];
      const q1 = project(c.basis, X)!;
      const q2 = project(c.basis, [X[0] + d[0], X[1] + d[1], X[2] + d[2]])!;
      const dx = q2[0] - q1[0];
      const dy = q2[1] - q1[1];
      return (
        Math.abs((b[0] - a[0]) * dy - (b[1] - a[1]) * dx) /
        (Math.hypot(dx, dy) || 1)
      );
    };
    st = {
      ...st,
      along: st.along!.map((g) => {
        if (g.axis === "x") return g;
        const handN = ((hand[g.axis] ?? []) as L2[]).length;
        const autoL = g.lines.slice(0, g.lines.length - handN);
        const d = autoL.map((l) => miss(g.axis as "z" | "y", l));
        const med = [...d].sort((p, q) => p - q)[Math.floor(d.length / 2)] ?? 0;
        return {
          axis: g.axis,
          lines: [
            ...autoL.filter((_, i) => d[i]! <= Math.max(3, 3 * med)),
            ...g.lines.slice(g.lines.length - handN),
          ],
        };
      }),
    };
  }
fs.mkdirSync(cfg.state_dir, { recursive: true });
fs.writeFileSync(
  path.join(cfg.state_dir, `${name}-statements.json`),
  JSON.stringify(st),
);
const state = path.join(cfg.state_dir, `${name}-state.json`);
if (!fs.existsSync(state))
  await run(state, {
    op: "open",
    picture: s.picture,
    view: "perspective",
    doc: cfg.doc,
    as: name,
  });
const rep = (await run(state, {
  op: "perspective",
  ...st,
  ...(s.on ? { on: s.on } : {}),
}).catch((e: Error) => ({ lines: [], error: e.message }))) as Record<
  string,
  unknown
>;
const counts = st.along!.map((g) => `${g.axis} ${g.lines.length}`).join(", ");
console.log(`lines ${counts}; twins ${st.twins?.length ?? 0}`);
for (const l of rep.lines as string[]) console.log(l);
if (rep.error) console.log(`error: ${String(rep.error)}`);
if (rep.outlines && process.env.OUTLINES)
  for (const [k, v] of Object.entries(rep.outlines as object))
    console.log(`  ${k}: ${v}`);
console.log(`picture ${rep.picture}`);

// the second view's pairs: model points read in the flat side picture (config.second.flat:
// { origin, mpp }), carried through this camera onto the plane at |x|, then the second camera solved
if (cfg.second && s.stands_for === "left" && !rep.error) {
  const sv = cfg.second;
  const docNow = JSON.parse(fs.readFileSync(cfg.doc, "utf8"));
  const rec = docNow.references.pictures.find(
    (p: { name: string }) => p.name === name,
  ).perspective;
  const O = sv.flat.origin as V2;
  const drop = new Set((process.env.DROP ?? "").split(","));
  const carried = sv.pairs
    .filter((p: { name: string }) => !drop.has(p.name))
    .map((p: { name: string; model: V3; picture: V2; px?: V2 }) => {
      const [x, y, z] = p.model;
      const px: V2 = p.px ?? [O[0] - z / sv.flat.mpp, O[1] - y / sv.flat.mpp];
      const q = planePoint(rec.basis, "left", Math.abs(x), px)!;
      return { name: p.name, picture: p.picture, model: [x, q[1], -q[0]] };
    });
  const { solvePointCamera } =
    await import("../../../../../src/core3d/ref/depth.ts");
  fs.writeFileSync(
    path.join(cfg.state_dir, "pairs-carried.json"),
    JSON.stringify(carried),
  );
  for (const [k, ps] of [
    ["flat", sv.pairs.filter((p: { name: string }) => !drop.has(p.name))],
    ["carried", carried],
  ] as const)
    try {
      const c = solvePointCamera(ps, sv.width, sv.height, { fov: sv.fov });
      console.log(
        `second view, ${k} points: rms ${c.rmsPx.toFixed(1)} px, worst ${c.worst.name} ${c.worst.px.toFixed(1)} px, fov ${c.fov.toFixed(1)}`,
      );
    } catch (e) {
      console.log(`second view, ${k}: ${(e as Error).message.slice(0, 300)}`);
    }
}
