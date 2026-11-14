// A second picture of a part that stands in another place there: a stock pulled out, a lid
// opened, a lever turned. A pose per picture (`{ body, slide: [axis, metres] }` or
// `{ body, turn: [axis, degrees, about?] }`) moves that body's pair points and edges before the
// camera is solved and the overlay drawn; "solve" in place of the number finds it. Free groups
// whose solved x is impossible (outside the model's box, or across the mid-plane) are named,
// with a pose as the likely cause.
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { decode, renderCrop } from "../backends/picture.ts";
import { meshFromJSON } from "../kernel/mesh/types.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { Basis } from "./campairs.ts";
import {
  DepthRefusal,
  bodyOfRegion,
  measureWidths,
  meshEdges,
  overlaySvg,
  projectBasis,
  solvePointCamera,
} from "./depth.ts";
import type {
  MeshEdges,
  PairResidual,
  PointCamera,
  PointPair,
} from "./depth.ts";

import { bodiesOfPoints, groupPairs } from "./pairgroups.ts";
import { widthTable } from "./width-table.ts";
import type { TableView } from "./width-table.ts";

type V3 = [number, number, number];
type Axis = "x" | "y" | "z";

/** A body stated as posed differently in this picture. */
export type Pose = {
  body: string;
  /** Along an axis, metres ("solve": found from the pairs). */
  slide?: [Axis, number | "solve"];
  /** About an axis through `about` (default the origin), degrees ("solve": found). */
  turn?: [Axis, number | "solve", V3?];
};

/** A pair that may belong to a body (its point moves with that body's pose). */
export type BodyPair = PointPair & { body?: string };

export type PoseFound = {
  body: string;
  kind: "slide" | "turn";
  axis: Axis;
  value: number;
  solved: boolean;
};

export type SecondView = PointCamera & {
  poses: PoseFound[];
  /** Free groups whose x cannot be (outside the model's box or across the mid-plane). */
  impossible: { name: string; x: number; body?: string }[];
};

const AX: Record<Axis, number> = { x: 0, y: 1, z: 2 };
const mm = (v: number) => (v * 1000).toFixed(1);

/** A point moved by one pose value. */
export function posePoint(X: V3, p: PoseFound, about?: V3): V3 {
  const k = AX[p.axis];
  if (p.kind === "slide") {
    const out: V3 = [X[0], X[1], X[2]];
    out[k] += p.value;
    return out;
  }
  const c = about ?? [0, 0, 0];
  const a = (p.value * Math.PI) / 180;
  const cs = Math.cos(a);
  const sn = Math.sin(a);
  const d: V3 = [X[0] - c[0], X[1] - c[1], X[2] - c[2]];
  // right-handed turn about the axis
  const [i, j] = k === 0 ? [1, 2] : k === 1 ? [2, 0] : [0, 1];
  const r: V3 = [d[0], d[1], d[2]];
  r[i] = d[i]! * cs - d[j]! * sn;
  r[j] = d[i]! * sn + d[j]! * cs;
  return [r[0] + c[0], r[1] + c[1], r[2] + c[2]];
}

function resolved(poses: Pose[], values: number[]): PoseFound[] {
  let k = 0;
  return poses.flatMap((p) => {
    const out: PoseFound[] = [];
    for (const kind of ["slide", "turn"] as const) {
      const s = p[kind];
      if (!s) continue;
      const solved = s[1] === "solve";
      out.push({
        body: p.body,
        kind,
        axis: s[0],
        value: solved ? values[k++]! : (s[1] as number),
        solved,
      });
    }
    return out;
  });
}

function aboutOf(poses: Pose[], f: PoseFound): V3 | undefined {
  return f.kind === "turn"
    ? poses.find((p) => p.body === f.body)?.turn?.[2]
    : undefined;
}

/** Pairs with each posed body's points moved. */
export function posedPairs(
  pairs: BodyPair[],
  poses: Pose[],
  found: PoseFound[],
): PointPair[] {
  return pairs.map((pr) => {
    let m = pr.model;
    for (const f of found)
      if (pr.body === f.body) m = posePoint(m, f, aboutOf(poses, f));
    const { body: _b, ...rest } = pr;
    return { ...rest, model: m };
  });
}

/** Mesh edges with each posed body's corners moved (for the overlay). */
export function posedEdges(
  E: MeshEdges,
  poses: Pose[],
  found: PoseFound[],
): MeshEdges {
  if (!found.length) return E;
  const pos = Float64Array.from(E.pos);
  const moved = new Uint8Array(pos.length / 3);
  for (const f of found) {
    const b = E.bodies.indexOf(f.body);
    if (b < 0) continue;
    for (let t = 0; t < E.triBody.length; t++) {
      if (E.triBody[t] !== b) continue;
      for (let c = 0; c < 3; c++) {
        const v = E.tri[3 * t + c]!;
        if (moved[v]) continue;
        moved[v] = 1;
        const X = posePoint(
          [E.pos[3 * v]!, E.pos[3 * v + 1]!, E.pos[3 * v + 2]!],
          f,
          aboutOf(poses, f),
        );
        pos.set(X, 3 * v);
      }
    }
  }
  return { ...E, pos };
}

/** The model's box across (x), from a mesh. */
export function boxOf(mesh: RegionMesh): { min: V3; max: V3 } {
  const P = mesh.positions;
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i++) {
    min[i % 3] = Math.min(min[i % 3]!, P[i]!);
    max[i % 3] = Math.max(max[i % 3]!, P[i]!);
  }
  return { min, max };
}

/**
 * The camera of a second picture from point pairs, with bodies posed differently there.
 * A pose value "solve" is found by the least pair rms over a range (slide +-0.15 m, turn
 * +-45 degrees), refined by golden section. `box` (the model's bounds) names free groups whose
 * x is impossible.
 */
export function solveSecondView(
  pairs: BodyPair[],
  W: number,
  H: number,
  opts: {
    fov?: [number, number];
    poses?: Pose[];
    box?: { min: V3; max: V3 };
    starts?: number;
  } = {},
): SecondView {
  const poses = opts.poses ?? [];
  for (const p of poses) {
    if (!p.slide && !p.turn)
      throw new DepthRefusal(
        `pose of "${p.body}" has neither slide nor turn: give slide: ["z", 0.03] or slide: ["z", "solve"].`,
      );
    if (!pairs.some((q) => q.body === p.body))
      throw new DepthRefusal(
        `pose of "${p.body}": no pair has body: "${p.body}", so the pose moves nothing. Give the pairs on that part body: "${p.body}".`,
      );
  }
  const unknown = poses.flatMap((p) =>
    (["slide", "turn"] as const).flatMap((k) =>
      p[k] && p[k]![1] === "solve" ? [k] : [],
    ),
  );
  const solveAt = (values: number[], starts?: number): PointCamera =>
    solvePointCamera(posedPairs(pairs, poses, resolved(poses, values)), W, H, {
      ...(opts.fov ? { fov: opts.fov } : {}),
      ...(starts ? { starts } : {}),
    });
  const rmsAt = (values: number[]): number => {
    try {
      return solveAt(values, 10).rmsPx;
    } catch {
      return Infinity;
    }
  };
  const values = unknown.map(() => 0);
  let base = NaN;
  if (unknown.length) {
    base = rmsAt(values);
    // coordinate search: a coarse scan, then golden section around the best
    for (let round = 0; round < (unknown.length > 1 ? 2 : 1); round++)
      unknown.forEach((kind, i) => {
        const span = kind === "slide" ? 0.15 : 45;
        const n = 30;
        let best = values[i]!;
        let bestR = Infinity;
        for (let k = 0; k <= n; k++) {
          const v = -span + (2 * span * k) / n;
          const t = values.slice();
          t[i] = v;
          const r = rmsAt(t);
          if (r < bestR) {
            bestR = r;
            best = v;
          }
        }
        let lo = best - (2 * span) / n;
        let hi = best + (2 * span) / n;
        const g = (Math.sqrt(5) - 1) / 2;
        const f = (v: number) => {
          const t = values.slice();
          t[i] = v;
          return rmsAt(t);
        };
        let a = hi - g * (hi - lo);
        let b = lo + g * (hi - lo);
        let fa = f(a);
        let fb = f(b);
        for (let it = 0; it < 24; it++) {
          if (fa < fb) {
            hi = b;
            b = a;
            fb = fa;
            a = hi - g * (hi - lo);
            fa = f(a);
          } else {
            lo = a;
            a = b;
            fa = fb;
            b = lo + g * (hi - lo);
            fb = f(b);
          }
        }
        values[i] = (lo + hi) / 2;
      });
  }
  const cam = solveAt(values, opts.starts);
  const found = resolved(poses, values);
  const lines = cam.lines.slice();
  for (const f of found) {
    const dir = `${f.value < 0 ? "-" : "+"}${f.axis.toUpperCase()}`;
    lines.push(
      f.kind === "slide"
        ? `pose ${f.solved ? "found" : "used"}: "${f.body}" stands ${Math.abs(f.value).toFixed(3)} m further along ${dir} in this picture (slide ${f.axis} ${f.value >= 0 ? "+" : ""}${f.value.toFixed(4)} m)${f.solved && Number.isFinite(base) ? `; rms ${cam.rmsPx.toFixed(1)} px, ${base.toFixed(1)} px without it` : ""}`
        : `pose ${f.solved ? "found" : "used"}: "${f.body}" turned ${f.value.toFixed(1)} deg about ${f.axis.toUpperCase()} in this picture${f.solved && Number.isFinite(base) ? `; rms ${cam.rmsPx.toFixed(1)} px, ${base.toFixed(1)} px without it` : ""}`,
    );
  }
  // impossible free groups: outside the box across, or on the other side of the mid-plane
  const impossible: SecondView["impossible"] = [];
  const maxX = opts.box
    ? Math.max(Math.abs(opts.box.min[0]), Math.abs(opts.box.max[0]))
    : Math.max(...pairs.map((p) => Math.abs(p.model[0]))) * 1.5;
  for (const g of cam.groups) {
    const across =
      Math.abs(g.model) > 0.001 && Math.sign(g.x) !== Math.sign(g.model);
    const outside = Math.abs(g.x) > maxX + 0.002;
    if (!across && !outside) continue;
    const body = pairs.find((p) => p.free === g.name)?.body;
    impossible.push({ name: g.name, x: g.x, ...(body ? { body } : {}) });
  }
  if (impossible.length) {
    const posed = new Set(poses.map((p) => p.body));
    lines.push(
      `impossible: ${impossible.map((g) => `group "${g.name}" x ${mm(g.x)} mm`).join(", ")}: outside the model's box across (x within ${mm(maxX)} mm of the mid-plane) or on the other side of it. Likely cause: that part stands in another place in this picture (an adjustable or moving part). ${impossible.some((g) => g.body && posed.has(g.body)) ? "Its pose does not explain it yet: try the other axis, or a turn." : `State it: pose: [{ "body": "${impossible[0]!.body ?? "<body of these pairs>"}", "slide": ["z", "solve"] }] and give that part's pairs "body".`}`,
    );
  }
  return { ...cam, lines, poses: found, impossible };
}

/** A region mesh with each posed body's corners moved (for measures through the camera). */
export function posedMesh(
  mesh: RegionMesh,
  poses: Pose[],
  found: PoseFound[],
): RegionMesh {
  if (!found.length) return mesh;
  const P = Float64Array.from(mesh.positions);
  const T = mesh.triangles;
  const done = new Uint8Array(P.length / 3);
  for (const f of found) {
    for (let t = 0; t < mesh.region.length; t++) {
      if (bodyOfRegion(mesh.regions[mesh.region[t]!]!.name) !== f.body)
        continue;
      for (let c = 0; c < 3; c++) {
        const v = T[3 * t + c]!;
        if (done[v]) continue;
        done[v] = 1;
        P.set(
          posePoint(
            [P[3 * v]!, P[3 * v + 1]!, P[3 * v + 2]!],
            f,
            aboutOf(poses, f),
          ),
          3 * v,
        );
      }
    }
  }
  return { ...mesh, positions: P };
}

// ---------------------------------------------------------------- the trace CLI's ops

/** A second view's camera as the trace state keeps it (per picture, by name). */
export type ViewStore = {
  basis: Basis;
  poses: Pose[];
  found: PoseFound[];
  fov: number;
  rmsPx: number;
  pairs: PairResidual[];
};

export type ViewCtx = {
  picture: string;
  width: number;
  height: number;
  /** The state's stored second views (changed in place). */
  store: Record<string, ViewStore>;
  /** A new output picture path. */
  out: (kind: string) => string;
};

function readMesh(file: unknown): { mesh: RegionMesh; file: string } {
  const p = resolve(String(file ?? ""));
  if (!file || !existsSync(p))
    throw new DepthRefusal(
      `mesh not found: ${file ? p : "(none given)"}. Give "mesh": "<model>.json" (the kernel's saved mesh, with body regions).`,
    );
  const j = JSON.parse(readFileSync(p, "utf8"));
  if (!j.triangles || !j.regions)
    throw new DepthRefusal(
      `mesh ${p} has no body regions; give the kernel's saved mesh (meshToJSON), which names each body.`,
    );
  return { mesh: meshFromJSON(j), file: p };
}

const posesOf = (v: unknown): Pose[] =>
  v === undefined ? [] : Array.isArray(v) ? (v as Pose[]) : [v as Pose];

function viewOf(
  ctx: ViewCtx,
  call: Record<string, unknown>,
): [string, ViewStore] {
  const name = String(call.view ?? call.name ?? "second");
  const v = ctx.store[name];
  if (!v)
    throw new DepthRefusal(
      `no second view "${name}" on this picture${Object.keys(ctx.store).length ? ` (there are: ${Object.keys(ctx.store).join(", ")})` : ""}. Solve it first: {"op":"second_view","name":"${name}","pairs":[{"name":"a","model":[x,y,z],"picture":[px,py]}, ...]}`,
    );
  return [name, v];
}

/** Clamp a rect [x, y, w, h] to the picture; the whole picture when none. */
function rectOf(ctx: ViewCtx, r: unknown) {
  if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite))
    return { x: 0, y: 0, w: ctx.width, h: ctx.height };
  const x = Math.max(0, Math.min(ctx.width - 1, Math.round(r[0])));
  const y = Math.max(0, Math.min(ctx.height - 1, Math.round(r[1])));
  return {
    x,
    y,
    w: Math.max(1, Math.min(ctx.width - x, Math.round(r[2]))),
    h: Math.max(1, Math.min(ctx.height - y, Math.round(r[3]))),
  };
}

async function drawOverlay(
  ctx: ViewCtx,
  v: ViewStore,
  mesh: RegionMesh,
  call: Record<string, unknown>,
): Promise<{ picture: string; drawn: string[]; size_px: [number, number] }> {
  const E = posedEdges(meshEdges(mesh), v.poses, v.found);
  const rect = rectOf(ctx, call.rect);
  const whole = rect.w === ctx.width && rect.h === ctx.height;
  const zoom = Math.max(
    whole ? 0.1 : 1,
    Math.min(
      8,
      Number(
        call.zoom ??
          (whole
            ? Math.min(1, 1600 / ctx.width)
            : Math.min(6, 900 / Math.max(rect.w, rect.h))),
      ),
    ),
  );
  const bodies = Array.isArray(call.bodies)
    ? (call.bodies as string[])
    : undefined;
  const unknown = (bodies ?? []).filter((b) => !E.bodies.includes(b));
  if (unknown.length)
    throw new DepthRefusal(
      `no body ${unknown.map((b) => `"${b}"`).join(", ")} in the mesh; its bodies: ${E.bodies.slice(0, 40).join(", ")}${E.bodies.length > 40 ? ", ..." : ""}.`,
    );
  const svg = overlaySvg(E, v.basis, ctx.width, ctx.height, {
    ...(bodies ? { bodies } : {}),
    ...(call.pairs === false ? {} : { pairs: v.pairs }),
    view: { ...rect, zoom },
  });
  const drawn = [...svg.matchAll(/font-family="sans-serif">([^<]+)<\/text>/g)]
    .map((m) => m[1]!)
    .filter((n) => E.bodies.includes(n));
  const out = ctx.out("overlay");
  const s = await renderCrop(
    ctx.picture,
    rect,
    zoom,
    { left: 0, top: 0 },
    svg,
    out,
    true,
  );
  return { picture: out, drawn, size_px: [s.width, s.height] };
}

/**
 * The trace CLI's second-view ops on the open picture:
 * - `second_view`: camera from pairs (`pairs`, `fov`, `pose`, `mesh` for the model's box and an
 *   overlay), kept under `name` (default "second");
 * - `overlay`: the model's edges over the picture through a kept view (`bodies`, `rect`, `zoom`);
 * - `measure`: widths of bodies through a kept view (`bodies`, `against`);
 * - `width_table`: one width proposal per flat body from every kept view of this picture
 *   (`views`, default all) and of other pictures' trace states (`with: [{ state, view }]`, the
 *   picture of the opposite side), each with its uncertainty and what it rests on (`bodies`).
 */
export async function secondViewOp(
  op: "second_view" | "overlay" | "measure" | "width_table",
  call: Record<string, unknown>,
  ctx: ViewCtx,
): Promise<Record<string, unknown>> {
  if (op === "second_view") {
    const pairs = call.pairs as BodyPair[] | undefined;
    if (!Array.isArray(pairs))
      throw new DepthRefusal(
        'give "pairs": [{"name":"a","model":[x,y,z],"picture":[px,py]}, ...]; a pair on a body of unknown x takes "free":"<group>", a pair on a posed part "body":"<body>".',
      );
    const poses = posesOf(call.pose);
    const m = call.mesh !== undefined ? readMesh(call.mesh) : null;
    // pairs ranked and grouped by body (pairgroups.ts): said when one body cannot fit
    const groups = () =>
      groupPairs(pairs, ctx.width, ctx.height, {
        ...(Array.isArray(call.fov)
          ? { fov: call.fov as [number, number] }
          : {}),
        ...(m
          ? {
              bodyOf: bodiesOfPoints(
                m.mesh,
                pairs.map((p) => p.model),
              ),
            }
          : {}),
      });
    let v: SecondView;
    try {
      v = solveSecondView(pairs, ctx.width, ctx.height, {
        ...(Array.isArray(call.fov)
          ? { fov: call.fov as [number, number] }
          : {}),
        poses,
        ...(m ? { box: boxOf(m.mesh) } : {}),
      });
    } catch (e) {
      if (!(e instanceof DepthRefusal) || pairs.length < 6) throw e;
      const g = groups();
      throw new DepthRefusal(`${e.message} ${g.lines.join(" ")}`);
    }
    if (v.rmsPx > 3 && pairs.length >= 6 && !poses.length)
      v = { ...v, lines: [...v.lines, ...groups().lines] };
    const name = String(call.name ?? "second");
    ctx.store[name] = {
      basis: v.basis,
      poses,
      found: v.poses,
      fov: v.fov,
      rmsPx: v.rmsPx,
      pairs: v.pairs,
    };
    const reply: Record<string, unknown> = {
      ok: true,
      view: name,
      lines: v.lines,
      rms_px: Number(v.rmsPx.toFixed(2)),
      fov_deg: Number(v.fov.toFixed(1)),
      residuals: Object.fromEntries(
        v.pairs.map((p) => [p.name, Number(p.px.toFixed(1))]),
      ),
      ...(v.groups.length
        ? {
            groups: Object.fromEntries(
              v.groups.map((g) => [
                g.name,
                {
                  x_m: Number(g.x.toFixed(4)),
                  model_m: g.model,
                  pairs: g.pairs,
                },
              ]),
            ),
          }
        : {}),
      ...(v.poses.length
        ? {
            poses: v.poses.map((p) => ({
              body: p.body,
              [p.kind]: [
                p.axis,
                Number(p.value.toFixed(p.kind === "slide" ? 4 : 2)),
              ],
              solved: p.solved,
            })),
          }
        : {}),
      ...(v.impossible.length
        ? { impossible: v.impossible.map((g) => g.name) }
        : {}),
    };
    if (m) {
      const o = await drawOverlay(ctx, ctx.store[name]!, m.mesh, call);
      reply.picture = o.picture;
      reply.drawn = o.drawn;
    }
    reply.next = `Open the overlay: {"op":"overlay","view":"${name}","mesh":"<model>.json","bodies":["<body>"],"rect":[x,y,w,h]}; widths: {"op":"measure","view":"${name}","mesh":"<model>.json","bodies":["<body>"]}.`;
    return reply;
  }
  if (op === "width_table") return widthTableOp(call, ctx);
  const [name, v] = viewOf(ctx, call);
  const m = readMesh(call.mesh);
  if (op === "overlay") {
    const o = await drawOverlay(ctx, v, m.mesh, call);
    return {
      ok: true,
      view: name,
      picture: o.picture,
      size_px: o.size_px,
      drawn: o.drawn,
      ...(v.found.length
        ? {
            posed: v.found.map(
              (p) => `${p.body} ${p.kind} ${p.axis} ${p.value.toFixed(4)}`,
            ),
          }
        : {}),
      next: "Open it. Each body's seen edges in its own colour; cyan circles are the picture points, orange dots where the model puts them.",
    };
  }
  // measure
  const raster = await decode(ctx.picture);
  const mesh = posedMesh(m.mesh, v.poses, v.found);
  const bodies = Array.isArray(call.bodies)
    ? (call.bodies as string[])
    : undefined;
  const r = measureWidths(mesh, v.basis, raster, {
    ...(bodies ? { bodies } : {}),
    ...(typeof call.against === "string" ? { against: call.against } : {}),
  });
  return {
    ok: true,
    view: name,
    lines: r.lines,
    widths: Object.fromEntries(
      r.bodies.map((b) => [
        b.body,
        { model_m: b.modelWidth, seen_m: b.seenWidth },
      ]),
    ),
    next: "A width with support under 50 % is weak: check it on the overlay (bodies, rect).",
  };
}

/** Where a model point falls on the picture through a kept view (null behind the camera). */
export const viewPoint = (v: ViewStore, X: V3) => projectBasis(v.basis, X);

/** The `width_table` op: every kept view (this picture's, and other states' given in `with`). */
async function widthTableOp(
  call: Record<string, unknown>,
  ctx: ViewCtx,
): Promise<Record<string, unknown>> {
  const m = readMesh(call.mesh);
  const names = Array.isArray(call.views)
    ? (call.views as string[])
    : Object.keys(ctx.store);
  const others = Array.isArray(call.with)
    ? (call.with as { state?: string; view?: string; name?: string }[])
    : [];
  if (!names.length && !others.length)
    throw new DepthRefusal(
      'no kept view on this picture. Solve one first: {"op":"second_view","name":"L","pairs":[...]}; then {"op":"width_table","mesh":"<model>.json","with":[{"state":"<state of the other picture>.json","view":"R"}]}.',
    );
  const views: TableView[] = [];
  const here = names.length ? await decode(ctx.picture) : null;
  for (const nm of names) {
    const [n, v] = viewOf(ctx, { view: nm });
    views.push({
      name: n,
      basis: v.basis,
      picture: here!,
      mesh: posedMesh(m.mesh, v.poses, v.found),
    });
  }
  for (const w of others) {
    const file = resolve(String(w.state ?? ""));
    if (!w.state || !existsSync(file))
      throw new DepthRefusal(
        `trace state not found: ${w.state ? file : "(none given)"}. Give "with": [{"state":"<state>.json","view":"<name>"}], the state of the other picture, where that view was solved.`,
      );
    const st = JSON.parse(readFileSync(file, "utf8")) as {
      picture?: string;
      second_views?: Record<string, ViewStore>;
    };
    const vn = String(w.view ?? "second");
    const v = st.second_views?.[vn];
    if (!v || !st.picture)
      throw new DepthRefusal(
        `no second view "${vn}" in ${file}${st.second_views ? ` (there are: ${Object.keys(st.second_views).join(", ")})` : ""}. Solve it on that picture first.`,
      );
    views.push({
      name: String(w.name ?? vn),
      basis: v.basis,
      picture: await decode(st.picture),
      mesh: posedMesh(m.mesh, v.poses, v.found),
    });
  }
  const bodies = Array.isArray(call.bodies)
    ? (call.bodies as string[])
    : undefined;
  const t = widthTable(m.mesh, views, bodies ? { bodies } : {});
  return {
    ok: true,
    views: views.map((v) => v.name),
    lines: t.lines,
    widths: Object.fromEntries(
      t.rows.map((r) => [
        r.body,
        {
          width_m: r.width,
          plus_minus_m: r.uncertainty,
          basis: r.basis,
          model_m: r.modelWidth,
        },
      ]),
    ),
    next: "Give each body its proposed width in its statement (width: <m>); a row resting on one side only is a guess about the unseen side: add the picture of the opposite side with with: [{ state, view }].",
  };
}
