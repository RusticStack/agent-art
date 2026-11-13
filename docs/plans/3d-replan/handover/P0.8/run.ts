// P0.8 trial runner. Usage: node docs/plans/3d-replan/handover/P0.8/run.ts <bake|fit|weights> <evidence dir>
// Writes sheets (through the studio sheet) and prints numbers as JSON lines.

import fs from "node:fs";
import path from "node:path";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { BONE_COLOURS, BVH, colourMesh, combine, flat, subdivide } from "./geom.ts";
import type { Mesh, V3 } from "./geom.ts";
import {
  SKELETON, bakeCurvature, bakeOcclusion, buildBlock, buildBody, buildSleeve, compact, denseOf,
  distancesTo, heatWeights, nearestBoneWeights, poseMatrices, shrinkFit, skin, sliceRibbons, transferWeights,
} from "./ops.ts";
import type { Weights } from "./ops.ts";

const [what, outDir] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const log = (o: object) => console.log(JSON.stringify(o));
const ms = (t0: number) => Math.round(performance.now() - t0);
const studio = new Studio();
const save = async (name: string, mesh: any, opts: any) => {
  const s = await studio.sheet(mesh, { colors: true, ...opts });
  const f = path.join(outDir, name);
  fs.writeFileSync(f, s.png);
  log({ sheet: f, width: s.width, height: s.height });
};
const grey = (g: number): V3 => [g, g, g];
const BODY_EDGE = 0.055;
const CLAY: V3 = [0.72, 0.72, 0.72];
const SHELL: V3 = [0.85, 0.55, 0.25];

function weightColour(W: Weights, v: number): V3 {
  const c: V3 = [0, 0, 0];
  for (let k = 0; k < 4; k++) {
    const b = W.bone[4 * v + k];
    if (b < 0) continue;
    for (let d = 0; d < 3; d++) c[d] += W.w[4 * v + k] * BONE_COLOURS[b][d];
  }
  return c;
}

/** Keep triangles whose centroid passes `keep`. */
function crop(m: Mesh, keep: (c: V3) => boolean): Mesh {
  const idx: number[] = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    const c: V3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) for (let d = 0; d < 3; d++) c[d] += m.positions[3 * m.indices[t + k] + d] / 3;
    if (keep(c)) idx.push(m.indices[t], m.indices[t + 1], m.indices[t + 2]);
  }
  return compact({ positions: m.positions, indices: Uint32Array.from(idx) });
}

/** Crop with per-vertex colours carried along. */
function cropColoured(m: Mesh, vcol: (v: number) => V3, keep: (c: V3) => boolean) {
  const fc: number[] = [];
  const idx: number[] = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    const c: V3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) for (let d = 0; d < 3; d++) c[d] += m.positions[3 * m.indices[t + k] + d] / 3;
    if (!keep(c)) continue;
    idx.push(m.indices[t], m.indices[t + 1], m.indices[t + 2]);
    const col = [0, 0, 0];
    for (let k = 0; k < 3; k++) { const v = vcol(m.indices[t + k]); for (let d = 0; d < 3; d++) col[d] += v[d] / 3; }
    fc.push(...col);
  }
  return { m: { positions: m.positions, indices: Uint32Array.from(idx) } as Mesh, fc: Float32Array.from(fc) };
}

async function bake() {
  const lib = await loadMesh();
  const coarse = buildBlock(lib);
  log({ block: "coarse", triangles: coarse.indices.length / 3, vertices: coarse.positions.length / 3 });
  let m = coarse;
  const levels: Mesh[] = [];
  for (let k = 0; k < 6; k++) { levels.push(m); if (m.indices.length / 3 > 150000) break; m = subdivide(m); }
  const RAYS = 64, REACH = 0.03, RADIUS = 0.003;
  let shown: Mesh | null = null, ao: Float64Array | null = null, cu: Float64Array | null = null;
  for (const lv of levels) {
    const nt = lv.indices.length / 3;
    if (nt < 2000) continue;
    let t0 = performance.now();
    const bvh = new BVH(lv);
    const tBvh = ms(t0);
    t0 = performance.now();
    const o = bakeOcclusion(lv, bvh, RAYS, REACH);
    const tAo = ms(t0);
    t0 = performance.now();
    const c = bakeCurvature(lv, RADIUS);
    const tCu = ms(t0);
    log({ triangles: nt, bvhMs: tBvh, occlusionMs: tAo, rays: nt * RAYS, usPerRay: +((tAo * 1000) / (nt * RAYS)).toFixed(3), curvatureMs: tCu });
    if (!shown && nt > 30000) { shown = lv; ao = o; cu = c; }
  }
  const nt = shown!.indices.length / 3;
  const fcA = new Float32Array(nt * 3), fcC = new Float32Array(nt * 3);
  let cmin = Infinity, cmax = -Infinity;
  for (let t = 0; t < nt; t++) {
    fcA.set(grey(ao![t]), 3 * t);
    const g = 0.5 + 0.5 * Math.max(-1, Math.min(1, cu![t] / (Math.PI / 2)));
    fcC.set(grey(g), 3 * t);
    cmin = Math.min(cmin, cu![t]); cmax = Math.max(cmax, cu![t]);
  }
  log({ shownTriangles: nt, curvatureRangeRad: [+cmin.toFixed(3), +cmax.toFixed(3)], occlusionRange: [Math.min(...ao!), Math.max(...ao!)] });
  const pos = Float32Array.from(shown!.positions);
  const views = ["front_left", "front_right", "back_left", "top", "front", "front_left_low"];
  await save("bake-occlusion.png", { positions: pos, indices: shown!.indices, faceColors: fcA }, { views, edges: false, columns: 3 });
  await save("bake-curvature.png", { positions: pos, indices: shown!.indices, faceColors: fcC }, { views, edges: false, columns: 3 });
}

async function fit() {
  const lib = await loadMesh();
  const body = buildBody(lib, BODY_EDGE);
  const sleeve = buildSleeve(lib, 0.012);
  log({ body: body.indices.length / 3, sleeve: sleeve.indices.length / 3, sleeveVerts: sleeve.positions.length / 3 });
  const OFF = 0.008;
  const before = distancesTo(body, sleeve);
  const t0 = performance.now();
  const r = shrinkFit(sleeve, body, OFF);
  const tFit = ms(t0);
  const after = distancesTo(body, r.mesh);
  const rFlat = shrinkFit(sleeve, body, OFF, false);
  log({ flatFit: stats0(distancesTo(body, rFlat.mesh)), pushedOut: rFlat.pushed });
  const stats = (a: Float64Array) => {
    const s = [...a].sort((x, y) => x - y);
    return { min: +s[0].toFixed(4), p5: +s[Math.floor(s.length * 0.05)].toFixed(4), median: +s[s.length >> 1].toFixed(4), p95: +s[Math.floor(s.length * 0.95)].toFixed(4), max: +s[s.length - 1].toFixed(4), inside: s.filter((x) => x < 0).length };
  };
  function stats0(a: Float64Array) { const s = [...a].sort((x, y) => x - y); return { min: +s[0].toFixed(4), median: +s[s.length >> 1].toFixed(4), max: +s[s.length - 1].toFixed(4), inside: s.filter((x) => x < 0).length }; }
  // fold depth along the arm top line: spread of distance along x on the upper side
  log({ fitMs: tFit, offset: OFF, pushedOut: r.pushed, before: stats(before), after: stats(after) });
  const upper = (m: Mesh) => crop(m, (c) => c[1] > 1.15 && c[0] > 0.12);
  const bodyU = upper(body);
  const gap = 0.5;
  await save("fit-before-after.png", combine([
    { m: bodyU, off: [0, 0, 0], fc: flat(bodyU, CLAY) },
    { m: sleeve, off: [0, 0, 0], fc: flat(sleeve, SHELL) },
    { m: r.mesh, off: [0, -gap, 0], fc: flat(r.mesh, SHELL) },
    { m: bodyU, off: [0, -gap, 0], fc: flat(bodyU, CLAY) },
    { m: rFlat.mesh, off: [0, -2 * gap, 0], fc: flat(rFlat.mesh, SHELL) },
    { m: bodyU, off: [0, -2 * gap, 0], fc: flat(bodyU, CLAY) },
  ]), { views: ["front", "front_left"], columns: 2, tile: 1100 });
  // slices: z = 0 lengthwise (seen from the front) and x = 0.45 across (seen from the left)
  const W = 0.003;
  const parts = (axis: number, at: number, off: V3) => {
    const b = sliceRibbons(body, axis, at, W), s0 = sliceRibbons(sleeve, axis, at, W), s1 = sliceRibbons(r.mesh, axis, at, W), s2 = sliceRibbons(rFlat.mesh, axis, at, W);
    const lift = (m: Mesh, dz: number): Mesh => { const p = Float64Array.from(m.positions); for (let i = axis; i < p.length; i += 3) p[i] += dz; return { positions: p, indices: m.indices }; };
    return [
      { m: lift(b, 0.002), off, fc: flat(b, [0.1, 0.1, 0.1]) },
      { m: lift(s0, 0.001), off, fc: flat(s0, [0.95, 0.85, 0.2]) },
      { m: lift(s1, 0.003), off, fc: flat(s1, [0.9, 0.2, 0.15]) },
      { m: lift(s2, 0.004), off, fc: flat(s2, [0.95, 0.95, 0.95]) },
    ];
  };
  const along = combine(parts(2, 0.0, [0, 0, 0]).map((p) => ({ ...p, m: crop(p.m, (c) => c[0] > 0.1 && c[1] > 1.15) })).map((p) => ({ ...p, fc: p.fc.subarray(0, p.m.indices.length) })));
  await save("fit-slice-along.png", along, { views: ["front"], tile: 1800, edges: false });
  const across = combine([...parts(0, 0.45, [0, 0, 0]), ...parts(0, 0.62, [0, 0, 0.0]).map((p) => ({ ...p, m: { positions: Float64Array.from(p.m.positions).map((v, i) => (i % 3 === 2 ? v + 0.25 : v)), indices: p.m.indices } }))]);
  await save("fit-slice-across.png", across, { views: ["right"], tile: 1400, edges: false });
  fs.writeFileSync(path.join(outDir, "fit-shell.json"), JSON.stringify({ positions: [...r.mesh.positions], indices: [...r.mesh.indices] }));
  return { body, fitted: r.mesh };
}

async function weights() {
  const lib = await loadMesh();
  const body = buildBody(lib, BODY_EDGE);
  const nv = body.positions.length / 3;
  log({ body: body.indices.length / 3, vertices: nv });
  let t0 = performance.now();
  const heat = heatWeights(body);
  log({ heatMs: ms(t0), blindVertices: heat.blind, cgIterations: heat.iterations });
  t0 = performance.now();
  const near = nearestBoneWeights(body);
  log({ nearestMs: ms(t0) });
  const infl = (W: Weights) => { let s = 0; for (let v = 0; v < nv; v++) for (let k = 0; k < 4; k++) if (W.bone[4 * v + k] >= 0) s++; return +(s / nv).toFixed(2); };
  log({ heatInfluencesPerVertex: infl(heat.weights), nearestInfluencesPerVertex: infl(near) });
  // bleed check: weight of the left arm bones on vertices of the torso side (x < 0.12, y < 1.3) and the other arm
  const D = denseOf(heat.weights, nv, SKELETON.length);
  let bleed = 0, bleedMax = 0;
  for (let v = 0; v < nv; v++) {
    const x = body.positions[3 * v], y = body.positions[3 * v + 1];
    if (x < 0.1 && y < 1.25) { const w = D[1][v] + D[2][v]; if (w > 0.05) bleed++; bleedMax = Math.max(bleedMax, w); }
  }
  log({ leftArmWeightOnTorsoBelowArmpitVertices: bleed, max: +bleedMax.toFixed(3) });
  const legBleed = (() => { let n = 0, mx = 0; for (let v = 0; v < nv; v++) { const x = body.positions[3 * v], y = body.positions[3 * v + 1]; if (x < -0.02 && y < 0.85) { const w = D[5][v] + D[6][v]; if (w > 0.05) n++; mx = Math.max(mx, w); } } return { n, max: +mx.toFixed(3) }; })();
  log({ leftLegWeightOnRightLeg: legBleed });

  const poses = {
    elbow: (a: number) => poseMatrices({ 2: [[0, 0, 1], a] }),
    shoulder: (a: number) => poseMatrices({ 1: [[0, 0, 1], -a] }),
    knee: (a: number) => poseMatrices({ 6: [[1, 0, 0], a] }),
  };
  const regions: Record<string, (c: V3) => boolean> = {
    elbow: (c) => c[1] > 1.15 && c[0] > 0.05,
    shoulder: (c) => c[1] > 0.95 && c[0] > -0.05,
    knee: (c) => c[1] < 1.0 && c[0] > 0.0,
  };
  for (const joint of ["elbow", "shoulder", "knee"] as const) {
    const parts: { m: Mesh; off: V3; fc: Float32Array }[] = [];
    const step = joint === "knee" ? 0.45 : 0.95;
    const offFor = (col: number, row: number): V3 => joint === "knee" ? [0, -row * 1.05, -col * step] : [col * step, -row * (joint === "shoulder" ? 0.9 : 0.55), 0];
    [[heat.weights, 0], [near, 1]].forEach(([W, row]) => {
      const Wt = W as Weights;
      const wc = cropColoured(body, (v) => weightColour(Wt, v), regions[joint]);
      parts.push({ m: wc.m, off: offFor(0, row as number), fc: wc.fc });
      [0, 45, 90].forEach((a, i) => {
        const posed = skin(body, Wt, poses[joint](a));
        const c = crop(posed, regions[joint]);
        parts.push({ m: c, off: offFor(i + 1, row as number), fc: flat(c, CLAY) });
      });
    });
    const views = joint === "knee" ? ["left", "front_left"] : ["front", "back"];
    await save(`weights-${joint}.png`, combine(parts), { views, columns: 1, tile: 1600 });
    // volume check at 90 degrees: distance from joint to the inner crease
  }
  // weights of the whole body, two views
  const whole = (W: Weights) => colourMesh(body, (v) => weightColour(W, v));
  await save("weights-colours.png", combine([
    { m: body, off: [0, 0, 0], fc: whole(heat.weights).faceColors },
    { m: body, off: [1.9, 0, 0], fc: whole(near).faceColors },
  ]), { views: ["front", "back_left"], columns: 2, edges: false });

  // 3. weight transfer onto the fitted sleeve
  const sleeve = buildSleeve(lib, 0.012);
  const fitted = shrinkFit(sleeve, body, 0.008).mesh;
  t0 = performance.now();
  const sw = transferWeights(body, heat.weights, fitted, 10);
  const tTr = ms(t0);
  log({ transferMs: tTr, sleeveVertices: fitted.positions.length / 3 });
  const tests: [string, (a: number) => any][] = [["elbow", poses.elbow], ["shoulder", poses.shoulder]];
  const parts: { m: Mesh; off: V3; fc: Float32Array }[] = [];
  const swc = colourMesh(fitted, (v) => weightColour(sw, v));
  parts.push({ m: fitted, off: [0, 0.6, 0], fc: swc.faceColors });
  const reg = (c: V3) => c[1] > 0.95 && c[0] > 0.0;
  for (const [ri, [name, pose]] of tests.entries()) {
    for (const [ci, a] of [45, 90].entries()) {
      const mats = pose(a);
      const pb = skin(body, heat.weights, mats);
      const ps = skin(fitted, sw, mats);
      const sd = distancesTo(pb, ps);
      let inside = 0, minSd = Infinity;
      const where: number[] = [];
      for (let v = 0; v < sd.length; v++) { if (sd[v] < 0) { inside++; where.push(v); } minSd = Math.min(minSd, sd[v]); }
      const xs = where.map((v) => fitted.positions[3 * v]);
      log({ transferPose: `${name} ${a}`, sleeveVerticesInsideBody: inside, of: sd.length, deepestM: +minSd.toFixed(4), restXRange: xs.length ? [+Math.min(...xs).toFixed(3), +Math.max(...xs).toFixed(3)] : null });
      const pbc = crop(pb, reg);
      const off: V3 = [(ci + 1) * 0.95, -ri * 0.9, 0];
      parts.push({ m: pbc, off, fc: flat(pbc, CLAY) });
      // shell vertices inside the body in red
      const red = colourMesh(ps, (v) => (sd[v] < 0 ? [0.9, 0.1, 0.1] : SHELL));
      parts.push({ m: ps, off, fc: red.faceColors });
    }
  }
  await save("transfer-bends.png", combine(parts), { views: ["front", "back"], columns: 1, tile: 1600 });
}

try {
  if (what === "bake") await bake();
  else if (what === "fit") await fit();
  else if (what === "weights") await weights();
  else throw new Error("usage: run.ts <bake|fit|weights> <evidence dir>");
} finally {
  await studio.close();
}
