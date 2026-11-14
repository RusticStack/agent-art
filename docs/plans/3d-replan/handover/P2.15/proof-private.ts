// Private proof: an earlier tracing state's two side pictures stated as perspective views.
// Everything named comes from a private config file (paths, picture points); outputs go to the
// config's private folder only. Nothing is rebuilt.
//   node docs/plans/3d-replan/handover/P2.15/proof-private.ts <config.json>
// config: { out, doc (tracing document), mesh (built model .json), origin_flat: [x, y],
//   widths: { "<outline>": metres }, sides: [{ picture, name, stands_for, origin, length: {from,to,metres},
//   fov?: [lo, hi], lines?: { z: [[[x,y],[x,y]],...], y: [...] } }],
//   second: { width, height, pairs: [...], fov: [lo, hi] } }
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { decode } from "../../../../../src/core3d/backends/picture.ts";
import { findLineStore } from "../../../../../src/core3d/ref/linestore.ts";
import { placedOutline } from "../../../../../src/core3d/ref/placed.ts";
import {
  planePoint,
  project,
  solvePerspective,
  type Statements,
  type V2,
  type V3,
} from "../../../../../src/core3d/ref/perspective.ts";
import { solvePointCamera } from "../../../../../src/core3d/ref/depth.ts";
import { run } from "../../../../../src/core3d/ref/trace.ts";
import { refsOf } from "../../../../../src/core3d/ref/refset.ts";

const cfg = JSON.parse(fs.readFileSync(process.argv[2]!, "utf8"));
const out = path.resolve(cfg.out);
fs.mkdirSync(out, { recursive: true });
const docFile = path.join(out, "state.asset.json");
fs.copyFileSync(cfg.doc, docFile);
const flatDoc = JSON.parse(fs.readFileSync(cfg.doc, "utf8"));
const report: Record<string, unknown> = {};
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Lines along z (near level) and y (near upright) found on the picture, longest first. */
async function autoLines(
  file: string,
): Promise<{ z: [V2, V2][]; y: [V2, V2][] }> {
  const S = findLineStore(await decode(file), undefined, { min_length: 40 });
  const ang = (a: V2, b: V2) =>
    (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  const z: [V2, V2][] = [];
  const y: [V2, V2][] = [];
  for (const l of S.lines) {
    const a = ((ang(l.a, l.b) % 180) + 180) % 180;
    if ((a < 14 || a > 166) && l.length >= 90 && z.length < 24)
      z.push([l.a, l.b]);
    else if (Math.abs(a - 90) < 14 && l.length >= 40 && y.length < 16)
      y.push([l.a, l.b]);
  }
  return { z, y };
}

for (const s of cfg.sides) {
  const W0 = (await decode(s.picture)).width;
  const lines = s.lines ?? (await autoLines(s.picture));
  let st: Statements = {
    stands_for: s.stands_for,
    origin: s.origin,
    length: s.length,
    along: [
      { axis: "z", lines: lines.z },
      { axis: "y", lines: lines.y },
    ],
    ...(s.fov ? { fov: s.fov } : {}),
  };
  const img = await decode(s.picture);
  // robust: drop lines far off the rest (found lines include edges along no axis), twice
  for (let round = 0; round < 3; round++) {
    const c = solvePerspective(st, img.width, img.height);
    const keep = (axis: "z" | "y", ls: [V2, V2][]) => {
      const d = ls.map(([a, b]) => {
        // the line's miss: how far b lies off the line from a towards the axis vanishing point
        const ax: V3 = axis === "z" ? [0, 0, 1] : [0, 1, 0];
        const Pa = planePoint(c.basis, s.stands_for, 0, a);
        if (!Pa) return Infinity;
        const fr =
          s.stands_for === "left"
            ? [
                [0, 0, -1],
                [0, 1, 0],
              ]
            : [
                [0, 0, 1],
                [0, 1, 0],
              ];
        const X: V3 = [0, Pa[1], s.stands_for === "left" ? -Pa[0] : Pa[0]];
        const q1 = project(c.basis, X)!;
        const q2 = project(c.basis, [
          X[0] + ax[0] * 0.05,
          X[1] + ax[1] * 0.05,
          X[2] + ax[2] * 0.05,
        ])!;
        void fr;
        const dx = q2[0] - q1[0];
        const dy = q2[1] - q1[1];
        const L = Math.hypot(dx, dy) || 1;
        return Math.abs((b[0] - a[0]) * dy - (b[1] - a[1]) * dx) / L;
      });
      const med = [...d].sort((p, q) => p - q)[Math.floor(d.length / 2)]!;
      return ls.filter((_, i) => d[i]! <= Math.max(3, 3 * med));
    };
    st = {
      ...st,
      along: [
        { axis: "z", lines: keep("z", st.along![0]!.lines) },
        { axis: "y", lines: keep("y", st.along![1]!.lines) },
      ],
    };
  }
  // through the trace op on a private state: the camera kept on the document, its picture
  const state = path.join(out, `${s.name}-state.json`);
  fs.rmSync(state, { force: true });
  await run(state, {
    op: "open",
    picture: s.picture,
    view: "perspective",
    doc: docFile,
    as: s.name,
  });
  const on = Object.fromEntries(
    Object.entries(cfg.widths as Record<string, number>).map(([k, w]) => [
      k,
      { offset: w / 2 },
    ]),
  );
  const rep = (await run(state, {
    op: "perspective",
    ...st,
    ...(s.name === cfg.traced ? { on } : {}),
  })) as Record<string, unknown>;
  report[s.name] = {
    lines_kept: {
      z: st.along![0]!.lines.length,
      y: st.along![1]!.lines.length,
    },
    reply: rep.lines,
    fov: rep.fov_deg,
    fov_fixed: rep.fov_fixed,
    picture: rep.picture,
    width: W0,
  };
  // the side sheet through the camera (the earlier model, not rebuilt)
  const sheet = path.join(out, `${s.name}-sheet-camera.png`);
  const o = execFileSync(
    process.execPath,
    [
      path.resolve("src/core3d/look/cli.ts"),
      cfg.mesh,
      sheet,
      "--views",
      s.stands_for,
      "--ref-state",
      docFile,
      "--ref-picture",
      s.name,
    ],
    { encoding: "utf8", timeout: 400000 },
  );
  (report[s.name] as Record<string, unknown>).sheet =
    o.split("\n")[0]!.match(/overlay largest gap [0-9.]+ px[^|]*/)?.[0] ??
    o.slice(0, 200);
}

// per body: the flat outline against the carried one (mm), and the earlier model's near side
// (built from the flat outline at half its width) through the camera against the traced line (px)
const doc = JSON.parse(fs.readFileSync(docFile, "utf8"));
const pic = refsOf(doc).pictures.find((p) => p.name === cfg.traced)!;
const rec = pic.perspective as unknown as {
  basis: Parameters<typeof project>[0];
};
const bodies: Record<string, unknown> = {};
for (const [name, w] of Object.entries(cfg.widths as Record<string, number>)) {
  let flat;
  try {
    flat = placedOutline(flatDoc, name, { origin_px: cfg.origin_flat });
  } catch {
    continue;
  }
  const persp = placedOutline(doc, name);
  const pts = (po: typeof flat) => [
    po.loop.start,
    ...po.loop.segments.map((s) => s.to as V2),
  ];
  const a = pts(flat);
  const b = pts(persp);
  const mm =
    Math.max(...a.map((p, k) => Math.hypot(p[0] - b[k]![0], p[1] - b[k]![1]))) *
    1000;
  // before: the model's near side (flat outline at x = w/2) through the camera, against the picture
  const o = refsOf(flatDoc).outlines.find((x) => x.name === name)!;
  const tracedPx = o.segments_px.map((s) => [s[0]!, s[1]!] as V2);
  const before = Math.max(
    ...a.slice(0, tracedPx.length).map((q, k) => {
      const X: V3 = [w / 2, q[1], -q[0]];
      const p = project(rec.basis, X)!;
      return Math.hypot(p[0] - tracedPx[k]![0], p[1] - tracedPx[k]![1]);
    }),
  );
  bodies[name] = {
    flat_to_carried_mm: r1(mm),
    flat_size_mm: flat.size.map((v) => r1(v * 1000)),
    carried_size_mm: persp.size.map((v) => r1(v * 1000)),
    earlier_model_off_picture_px: r1(before),
    carried_off_picture_px: 0,
  };
}
report.bodies = bodies;

// the second view: its pairs' model points read off the flat-built model, and the same points
// carried through the side camera (their x kept), then the camera solved again
if (cfg.second) {
  const sv = cfg.second;
  const mpp = flatDoc.references.pictures.find(
    (p: { name: string }) => p.name === cfg.traced,
  ).scale.metres_per_px;
  const O = cfg.origin_flat as V2;
  const carried = sv.pairs.map(
    (p: { name: string; model: V3; picture: V2 }) => {
      const [x, y, z] = p.model;
      const px: V2 = [O[0] - z / mpp, O[1] - y / mpp];
      // traced on the near (left) side: carried onto the plane at |x|
      const q = planePoint(rec.basis, "left", Math.abs(x), px)!;
      return { ...p, model: [x, q[1], -q[0]] as V3 };
    },
  );
  const solve = (ps: typeof sv.pairs) => {
    try {
      const c = solvePointCamera(ps, sv.width, sv.height, { fov: sv.fov });
      return {
        rms_px: r1(c.rmsPx),
        worst: `${c.worst.name} ${r1(c.worst.px)} px`,
        fov: r1(c.fov),
        fov_fixed: c.fovFixed,
      };
    } catch (e) {
      return { refused: (e as Error).message.slice(0, 200) };
    }
  };
  report.second_view = { before: solve(sv.pairs), after: solve(carried) };
}
fs.writeFileSync(path.join(out, "proof.json"), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
