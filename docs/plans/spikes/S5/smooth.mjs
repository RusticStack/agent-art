// S5: can manifold's smoothing produce usable rounded edges on a boolean result? (numbers only)
// node smooth.mjs
import { CASES } from './cases.mjs';
import { initManifold, toManifoldMeshes, fromManifoldMesh, tagFaces } from './lib.mjs';
const W = await initManifold();
const { Manifold, Mesh } = W;

const keyOf = (vp, np, v) => `${Math.round(vp[v * np] * 1e4)},${Math.round(vp[v * np + 1] * 1e4)},${Math.round(vp[v * np + 2] * 1e4)}`;
function dihedral(mm) {
  const np = mm.numProp, vp = mm.vertProperties, tv = mm.triVerts, key = new Map();
  const pid = (v) => { const k = keyOf(vp, np, v); let i = key.get(k); if (i === undefined) key.set(k, i = key.size); return i; };
  const E = new Map(), nrm = [];
  for (let t = 0; t < mm.numTri; t++) {
    const p = [0, 1, 2].map((k) => tv[t * 3 + k]), P = p.map((v) => [vp[v * np], vp[v * np + 1], vp[v * np + 2]]);
    const u = P[1].map((x, i) => x - P[0][i]), w = P[2].map((x, i) => x - P[0][i]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n) || 1;
    nrm.push(n.map((x) => x / l));
    const ids = p.map(pid);
    for (let k = 0; k < 3; k++) { const a = ids[k], b = ids[(k + 1) % 3], kk = a < b ? `${a}_${b}` : `${b}_${a}`; (E.get(kk) || E.set(kk, []).get(kk)).push(t); }
  }
  let max = 0, over20 = 0;
  for (const l of E.values()) if (l.length === 2) { const d = Math.acos(Math.max(-1, Math.min(1, nrm[l[0]][0] * nrm[l[1]][0] + nrm[l[0]][1] * nrm[l[1]][1] + nrm[l[0]][2] * nrm[l[1]][2]))) * 180 / Math.PI; if (d > max) max = d; if (d > 20) over20++; }
  return { maxDihedralDeg: +max.toFixed(1), edgesOver20deg: over20 };
}
const describe = (label, M, ref) => {
  const bb = M.boundingBox();
  const over = Math.max(...bb.max.map((x, i) => x - ref.max[i]), ...bb.min.map((x, i) => ref.min[i] - x));
  return { label, tris: M.numTri(), volumeChangePct: +(100 * (M.volume() - ref.volume) / ref.volume).toFixed(2), bboxOvershoot: +over.toFixed(3), ...dihedral(M.getMesh()) };
};

const rows = [];
// --- (1) plain 100 px cube, minSmoothness sweep (the "fillet" parameter of smoothOut)
{
  const cube = Manifold.cube([100, 100, 100], true);
  const ref = { ...cube.boundingBox(), volume: cube.volume() };
  for (const s of [0, 0.02, 0.05, 0.1, 0.2, 0.5]) rows.push(describe(`cube smoothOut(80, ${s}) refine(8)`, cube.smoothOut(80, s).refine(8), ref));
}
// --- (2) cylinder-through-box boolean: halfedge smoothness only on the intersection edges (Manifold.smooth)
function selective(A, B, smooth, refine, label, preDivide) {
  tagFaces(A, 'A'); tagFaces(B, 'B');
  const conv = toManifoldMeshes([A, B], { props: false, faceIds: true });
  const mans = conv.meshes.map((m) => Manifold.ofMesh(m));
  const R = mans[0].subtract(mans[1]);
  const ref = { ...R.boundingBox(), volume: R.volume() };
  const mm = R.getMesh();
  const np = mm.numProp, vp = mm.vertProperties, tv = mm.triVerts;
  // which input each triangle comes from
  const inputOf = new Uint8Array(mm.numTri);
  for (let r = 0; r < mm.runOriginalID.length; r++) { const ri = conv.table.runs.get(mm.runOriginalID[r]); for (let t = mm.runIndex[r] / 3; t < mm.runIndex[r + 1] / 3; t++) inputOf[t] = ri.input; }
  const pidMap = new Map(); const pid = (v) => { const k = keyOf(vp, np, v); let i = pidMap.get(k); if (i === undefined) pidMap.set(k, i = pidMap.size); return i; };
  const E = new Map();
  for (let t = 0; t < mm.numTri; t++) for (let k = 0; k < 3; k++) { const a = pid(tv[t * 3 + k]), b = pid(tv[t * 3 + (k + 1) % 3]); const kk = a < b ? `${a}_${b}` : `${b}_${a}`; (E.get(kk) || E.set(kk, []).get(kk)).push([t, k]); }
  const sharp = [];
  let cross = 0;
  for (const l of E.values()) {
    const isCross = l.length === 2 && inputOf[l[0][0]] !== inputOf[l[1][0]];
    if (isCross) cross++;
    for (const [t, k] of l) sharp.push({ halfedge: t * 3 + k, smoothness: isCross ? smooth : 0 });
  }
  const meshNoTan = new Mesh({ numProp: 3, vertProperties: vp, triVerts: tv, mergeFromVert: mm.mergeFromVert, mergeToVert: mm.mergeToVert });
  const S = Manifold.smooth(meshNoTan, sharp).refine(refine);
  const out = describe(`${label}: smooth=${smooth} refine(${refine}), ${cross} cut edges`, S, ref);
  return out;
}
for (const [sm, rf] of [[0.1, 6], [0.3, 6], [0.5, 6], [0.5, 12]]) {
  const { A, B } = CASES['cyl-box']();
  rows.push(selective(A, B, sm, rf, 'cyl-box coarse (box 2x2 per face)'));
}
for (const [sm, rf] of [[0.3, 6]]) {
  const { A, B } = CASES['cyl-box']();
  // finer box: re-make with 8x8 grid so the cut edge is surrounded by small triangles
  const A8 = CASES['boxes-offset']().A; void A8;
  const FXm = (await import('./lib.mjs')).FX;
  rows.push(selective(FXm.boxMesh([-50, -50, -50], [50, 50, 50], { n: 10 }), B, sm, rf, 'cyl-box, box 10x10 per face'));
}
console.log(JSON.stringify(rows, null, 1));

// --- (3) morphological rounding: opening (erode then dilate by a sphere) rounds convex edges with a true radius; closing rounds concave ones
{
  const { A, B } = CASES['cyl-box']();
  tagFaces(A, 'A'); tagFaces(B, 'B');
  const conv = toManifoldMeshes([A, B], { props: false, faceIds: false });
  const mans = conv.meshes.map((m) => Manifold.ofMesh(m));
  const R = mans[0].subtract(mans[1]);
  const ref = { ...R.boundingBox(), volume: R.volume() };
  const res = [];
  for (const [r, seg] of [[2, 12], [2, 24]]) {
    const ball = Manifold.sphere(r, seg);
    let t = performance.now();
    const opened = R.minkowskiDifference(ball).minkowskiSum(ball);
    opened.numTri();
    res.push({ ...describe(`opening r=${r} sphere(${seg}) (convex edges)`, opened, ref), ms: Math.round(performance.now() - t) });
    t = performance.now();
    const closed = R.minkowskiSum(ball).minkowskiDifference(ball);
    closed.numTri();
    res.push({ ...describe(`closing r=${r} sphere(${seg}) (concave edges)`, closed, ref), ms: Math.round(performance.now() - t) });
  }
  console.error(JSON.stringify(res, null, 1));
}
