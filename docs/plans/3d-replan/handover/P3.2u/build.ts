// P3.2u build runner (not product code): the multi-view craft from a tracing document and a body list.
// Everything it writes goes to <out>, which must be the package's private scratch folder. Nothing here
// names or describes the pictures; the body list (spec.json) holds outline names and numbers only.
// Run: node docs/plans/3d-replan/handover/P3.2u/build.ts <doc> <views.json> <spec.json> <out> [only=a,b] [nosheets]
// spec.json: { bodies: [{ name, kind, spec, mirror?, run_in?, continue? }], compare: { body: [outlines] } }
//   kind "from_views": spec is a from_views spec; "plate": spec is a plate spec (corners in metres or
//   { outline, y, step } read off a top-view outline); "steps": spec is a stepped-body spec.
//   run_in: { into, length, dir?, flare? }; continue: { into, length } (this body's end takes into's start).
import fs from "node:fs";
import path from "node:path";
import { refsOf } from "../../../../../src/core3d/ref/refset.ts";
import { buildFromViews } from "../../../../../src/core3d/soft/fromviews.ts";
import { buildPlate } from "../../../../../src/core3d/soft/plate.ts";
import { buildStepped } from "../../../../../src/core3d/soft/steps.ts";
import { buildSkin } from "../../../../../src/core3d/soft/skin.ts";
import { runIn, continueInto } from "../../../../../src/core3d/soft/runin.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { joinBodies } from "../../../../../src/core3d/soft/join.ts";
import { fitToViews } from "../../../../../src/core3d/fit/views.ts";
import { compareOutlines } from "../../../../../src/core3d/compare/outlines.ts";
import {
  findOutline,
  outlineWorld,
  viewFrame,
} from "../../../../../src/core3d/ref/views.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { concat, mirrored } from "../../../../../test/3d/soft/viewcraft.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../../../src/core3d/kernel/mesh/types.ts";
import type { SoftBody } from "../../../../../src/core3d/soft/types.ts";

const [docFile, viewsFile, specFile, out, ...flags] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const only = flags
  .find((f) => f.startsWith("only="))
  ?.slice(5)
  .split(",");
const noSheets = flags.includes("nosheets");
const doc = JSON.parse(fs.readFileSync(docFile, "utf8"));
const views = JSON.parse(fs.readFileSync(viewsFile, "utf8")) as Record<
  string,
  { file: string; origin: [number, number] }
>;
const origin_px = Object.fromEntries(
  Object.entries(views).map(([k, v]) => [k, v.origin]),
);
const refs = {
  ...refsOf(doc),
  files: Object.fromEntries(Object.entries(views).map(([k, v]) => [k, v.file])),
};
for (const p of refs.pictures) if (views[p.name]) p.file = views[p.name].file;
type RunIn = { into: string; length: number; dir?: Vec3; flare?: number };
type BodyItem = {
  name: string;
  kind: "from_views" | "plate" | "steps";
  spec: Record<string, unknown>;
  mirror?: boolean;
  run_in?: RunIn | RunIn[];
  /** heights not seen in a side view: a side profile made from handles, fitted to all views */
  fit?: {
    z: [number, number];
    nose: number;
    handles: {
      name: "bottom" | "top";
      value: number;
      min: number;
      max: number;
    }[];
    outlines: { outline: string; picture?: string }[];
  };
  continue?: { into: string; length: number };
  sheet?: boolean;
  /** with the flag "join": weld this body into another */
  weld?: { into: string; depth?: number };
};
const spec = JSON.parse(fs.readFileSync(specFile, "utf8")) as {
  bodies: BodyItem[];
  compare?: Record<string, string[]>;
};
const lines: string[] = [];
const built = new Map<string, SoftBody>();
const items = spec.bodies.filter((b) => !only || only.includes(b.name));

/** Plate corners read off a top-view outline at a stated height. */
function plateSpec(s: Record<string, unknown>): Record<string, unknown> {
  if (typeof s.outline !== "string") return s;
  const o = findOutline(refs, s.outline);
  const f = viewFrame(refs, o.picture, { origin_px });
  // a top-view outline gives x and z (y stated); a side-view outline gives y and z (x stated);
  // tilt: { deg, from } lifts y by (|x| - from) tan(deg) (a fin's dihedral)
  const tilt = s.tilt as { deg: number; from: number } | undefined;
  const pts = outlineWorld(o, f, Number(s.step ?? 12)).map((p) => {
    const x = s.x !== undefined ? Number(s.x) : p[0];
    let y = s.y !== undefined ? Number(s.y) : p[1];
    if (tilt)
      y += (Math.abs(x) - tilt.from) * Math.tan((tilt.deg * Math.PI) / 180);
    return [x, y, p[2]] as Vec3;
  });
  const { outline: _o, y: _y, x: _x, step: _s, tilt: _t, ...rest } = s;
  return { ...rest, outline: pts };
}

for (const it of items) {
  let b: SoftBody;
  if (it.kind === "from_views" && it.fit) {
    const fit = it.fit;
    const left = viewFrame(refs, "left", { origin_px });
    const pname = `${it.name}_fitprofile`;
    // the profile as a side-view outline: a box from z0 to z1 with a sloped nose
    const profileOf = (v: Record<string, number>) => {
      const [z0, z1] = fit.z;
      const zn = z1 - fit.nose;
      const mid = (v.bottom + v.top) / 2;
      const w: Vec3[] = [
        [0, v.bottom, z0],
        [0, v.top, z0],
        [0, v.top, zn],
        [0, mid, z1],
        [0, v.bottom, zn],
      ];
      const px = w.map((p) => left.projector.px(p) as [number, number]);
      const xs = px.map((p) => p[0]);
      const ys = px.map((p) => p[1]);
      refs.outlines = refs.outlines.filter((o) => o.name !== pname);
      refs.outlines.push({
        name: pname,
        picture: "left",
        closed: true,
        made_by: "polygon",
        bounds_px: [
          Math.min(...xs),
          Math.min(...ys),
          Math.max(...xs) - Math.min(...xs),
          Math.max(...ys) - Math.min(...ys),
        ],
        segments_px: px.map((p, i) => [...p, ...px[(i + 1) % px.length]]),
      } as never);
    };
    const make = (v: Record<string, number>) => {
      profileOf(v);
      return buildFromViews(
        it.name,
        { origin_px, ...it.spec, profile: pname } as never,
        { refs },
      );
    };
    const others = [...built.entries()].flatMap(([n, ob]) => {
      const m = items.find((x) => x.name === n);
      return m?.mirror ? [ob.mesh, mirrored(ob.mesh)] : [ob.mesh];
    });
    const res = fitToViews({
      handles: fit.handles.map((h) => ({ ...h })),
      build: (v) => {
        const m = make(v).mesh;
        return concat([...others, m, ...(it.mirror ? [mirrored(m)] : [])]);
      },
      refs,
      outlines: fit.outlines,
      origin_px,
    });
    lines.push(...res.lines);
    b = make(res.values);
    lines.push(...b.report.slice(0, 1));
  } else if (it.kind === "from_views") {
    b = buildFromViews(it.name, { origin_px, ...it.spec } as never, { refs });
    lines.push(...b.report.filter((l) => !l.startsWith("assumed")));
  } else if (it.kind === "plate") {
    b = buildPlate(it.name, plateSpec(it.spec) as never);
    lines.push(...b.report.slice(0, 3));
  } else {
    b = buildStepped(it.name, it.spec as never, buildSkin);
    lines.push(...b.report.slice(0, 3));
  }
  if (it.continue) {
    const into = built.get(it.continue.into);
    if (into) {
      b = continueInto(it.name, b, into, { length: it.continue.length });
      lines.push(...b.report.slice(0, 1));
    }
  }
  for (const ri of [it.run_in ?? []].flat()) {
    const into = built.get(ri.into);
    if (into) {
      b = runIn(it.name, b, into, ri);
      lines.push(...b.report.slice(0, 1));
    }
  }
  built.set(it.name, b);
}
const parts: RegionMesh[] = [];
for (const it of items) {
  const b = built.get(it.name) as SoftBody;
  parts.push(b.mesh);
  if (it.mirror) parts.push(mirrored(b.mesh));
}
let model = concat(parts);
if (flags.includes("join")) {
  const k = await MeshKernel.load();
  const jp = items.map((it) => ({
    name: it.name,
    body: built.get(it.name) as SoftBody,
    ...(it.mirror ? { mirror: true } : {}),
    ...(it.weld ? { into: it.weld.into, weld: it.weld.depth ?? 0.05 } : {}),
  }));
  const t0 = Date.now();
  const joined = joinBodies(k, "craft", jp as never);
  lines.push(
    `join: ${((Date.now() - t0) / 1000).toFixed(1)} s; ${joined.report
      .filter((x) => /^(join|welds|contact|craft)/.test(x))
      .join(" | ")
      .slice(0, 700)}`,
  );
  model = joined.mesh;
}

// whole-model facts: closed or not, smallest face angle
const chk = checkMesh(model);
let minAng = 180;
let under5 = 0;
const P = model.positions;
const T = model.triangles;
for (let t = 0; t < T.length; t += 3) {
  const v = [0, 1, 2].map((k) => [
    P[T[t + k] * 3],
    P[T[t + k] * 3 + 1],
    P[T[t + k] * 3 + 2],
  ]);
  for (let k = 0; k < 3; k++) {
    const a = v[k];
    const b = v[(k + 1) % 3];
    const c = v[(k + 2) % 3];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const lu = Math.hypot(...u);
    const lw = Math.hypot(...w);
    if (!(lu > 0 && lw > 0)) continue;
    const cos = (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (lu * lw);
    const ang = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
    if (ang < minAng) minAng = ang;
  }
}
for (let t = 0; t < T.length; t += 3) {
  const v = [0, 1, 2].map((k) => [
    P[T[t + k] * 3],
    P[T[t + k] * 3 + 1],
    P[T[t + k] * 3 + 2],
  ]);
  const ang = [0, 1, 2].map((k) => {
    const a = v[k];
    const b = v[(k + 1) % 3];
    const c = v[(k + 2) % 3];
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cos =
      (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) /
      ((Math.hypot(...u) || 1) * (Math.hypot(...w) || 1));
    return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
  });
  if (Math.min(...ang) < 5) under5++;
}
lines.push(
  `model: ${parts.length} pieces, ${T.length / 3} triangles; ${chk.counts.open ? `${chk.counts.open} open edges` : "closed"}, ${chk.pieces} pieces in the check (${chk.message}); smallest face angle ${minAng.toFixed(2)} deg, ${under5} triangles under 5 deg`,
);
const bodies = Object.fromEntries(
  Object.entries(spec.compare ?? {}).filter(([k]) => built.has(k)),
);
const cmp = await compareOutlines(model, refs, {
  bodies,
  out: noSheets ? undefined : path.join(out, "outlines"),
  origin_px,
});
lines.push("outline numbers:", ...cmp.lines);
fs.writeFileSync(path.join(out, "numbers.txt"), lines.join("\n"));
console.log(lines.join("\n"));
fs.writeFileSync(
  path.join(out, "model.json"),
  JSON.stringify({
    positions: Array.from(model.positions),
    triangles: Array.from(model.triangles),
  }),
);
if (!noSheets) {
  const studio = new Studio();
  const shade = {
    edges: "feature",
    light: { key: "upper_front_left", ratio: 4 },
  } as never;
  fs.writeFileSync(
    path.join(out, "model-8views.png"),
    (await studio.sheet(fromRegionMesh(model, "clay"), shade)).png,
  );
  for (const it of items.filter((i) => i.sheet)) {
    const b = built.get(it.name) as SoftBody;
    const m = it.mirror ? concat([b.mesh, mirrored(b.mesh)]) : b.mesh;
    fs.writeFileSync(
      path.join(out, `${it.name}-8views.png`),
      (await studio.sheet(fromRegionMesh(m, "clay"), shade)).png,
    );
  }
  await studio.close();
}
