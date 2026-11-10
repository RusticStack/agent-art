// S5 metadata demo: (i) source face ids, (ii) UVs, (iii) intersection edges, on the in-house robust path and on manifold.
// Prints a JSON report. node meta.mjs
import { CASES } from './cases.mjs';
import { initManifold, toManifoldMeshes, fromManifoldMesh, tagFaces, crossInputEdges, manifoldReport, volume, triCount } from './lib.mjs';
import { robustBoolean } from '../../../../src/meshbool.js';
import { soupOf, meshFromTris } from '../../../../src/meshkit.js';

const W = await initManifold();
const { Manifold } = W;
const report = {};

/** plane (unit normal, offset) of the first triangle of every tagged face of a mesh: tag -> {n, w} (faces here are planar) */
function planesByTag(mesh) {
  const S = soupOf(mesh), out = new Map();
  for (let t = 0; t < S.nt; t++) {
    const tag = S.F[t].tag;
    if (out.has(tag)) continue;
    const a = [0, 1, 2].map((k) => S.P[S.T[t * 3] * 3 + k]), b = [0, 1, 2].map((k) => S.P[S.T[t * 3 + 1] * 3 + k]), c = [0, 1, 2].map((k) => S.P[S.T[t * 3 + 2] * 3 + k]);
    const u = b.map((v, k) => v - a[k]), v = c.map((x, k) => x - a[k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n);
    const nn = n.map((x) => x / l);
    out.set(tag, { n: nn, w: nn[0] * a[0] + nn[1] * a[1] + nn[2] * a[2] });
  }
  return out;
}
/** how many output triangles lie in the plane of the source face their tag names (and face the same / the opposite way) */
function faceTagCheck(out, planes) {
  const S = soupOf(out);
  let ok = 0, bad = 0, same = 0, opp = 0, untagged = 0;
  for (let t = 0; t < S.nt; t++) {
    const tag = S.F[t].tag;
    const pl = planes.get(tag);
    if (!pl) { untagged++; continue; }
    let d = 0;
    for (let k = 0; k < 3; k++) { const p = S.T[t * 3 + k]; d = Math.max(d, Math.abs(pl.n[0] * S.P[p * 3] + pl.n[1] * S.P[p * 3 + 1] + pl.n[2] * S.P[p * 3 + 2] - pl.w)); }
    const a = [0, 1, 2].map((k) => S.P[S.T[t * 3] * 3 + k]), b = [0, 1, 2].map((k) => S.P[S.T[t * 3 + 1] * 3 + k]), c = [0, 1, 2].map((k) => S.P[S.T[t * 3 + 2] * 3 + k]);
    const u = b.map((v, k) => v - a[k]), v = c.map((x, k) => x - a[k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const dd = n[0] * pl.n[0] + n[1] * pl.n[1] + n[2] * pl.n[2];
    if (d < 2e-3) ok++; else bad++;
    if (dd > 0) same++; else opp++;
  }
  return { triangles: S.nt, inSourcePlane: ok, notInPlane: bad, facingSameAsSource: same, facingOppositeToSource: opp, untagged };
}

function viaManifold(A, B, op, opts = { props: true, faceIds: true }) {
  const conv = toManifoldMeshes([A, B], opts);
  const mans = conv.meshes.map((m) => Manifold.ofMesh(m));
  const R = op === 'union' ? mans[0].add(mans[1]) : op === 'subtract' ? mans[0].subtract(mans[1]) : mans[0].intersect(mans[1]);
  const mm = R.getMesh();
  const mesh = fromManifoldMesh(mm, conv.table, ['A', 'B'], opts);
  return { mesh, mm, R, mans, conv };
}

// ---- (i) face ids + (iii) intersection edges on cylinder-through-box
{
  const { A, B } = CASES['cyl-box']();
  tagFaces(A, 'A'); tagFaces(B, 'B');
  const planes = new Map([...planesByTag(A), ...planesByTag(B)]);
  const rob = robustBoolean('subtract', A, B).mesh;
  const man = viaManifold(A, B, 'subtract');
  const edgeCheck = (edges) => {
    let onPlane = 0, onCyl = 0, len = 0, maxR = 0;
    for (const [p, q] of edges) {
      const ok = (x) => Math.abs(Math.abs(x[1]) - 50) < 2e-3;
      if (ok(p) && ok(q) && Math.abs(p[1] - q[1]) < 2e-3) onPlane++;
      const rr = (x) => Math.hypot(x[0], x[2]);
      if (rr(p) <= 20.002 && rr(p) >= 19.9 && rr(q) <= 20.002 && rr(q) >= 19.9) onCyl++;
      len += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      maxR = Math.max(maxR, rr(p), rr(q));
    }
    return { edges: edges.length, onTopOrBottomPlane: onPlane, insideCylinderChordBand: onCyl, totalLength: +len.toFixed(4), maxRadius: +maxR.toFixed(5) };
  };
  report.cylBoxSubtract = {
    robust: { tris: triCount(rob), faceTags: faceTagCheck(rob, planes), intersectionEdges: edgeCheck(crossInputEdges(rob)) },
    manifold: { tris: triCount(man.mesh), faceTags: faceTagCheck(man.mesh, planes), intersectionEdges: edgeCheck(crossInputEdges(man.mesh)), faceIDsDistinctInOutput: new Set(man.mm.faceID).size, runs: Array.from(man.mm.runOriginalID), runFlagsBackside: Array.from(man.mm.runFlags || []) },
    expectedLoopLength: +(2 * 32 * 2 * 20 * Math.sin(Math.PI / 32)).toFixed(4),
  };
  man.R.delete(); man.mans.forEach((m) => m.delete());
}

// ---- (iii) false positives: coplanar overlap (flush faces) union
{
  const { A, B } = CASES['flush-faces']();
  tagFaces(A, 'A'); tagFaces(B, 'B');
  const rob = robustBoolean('union', A, B).mesh;
  const man = viaManifold(A, B, 'union');
  report.flushFacesUnion = { robustCrossInputEdges: crossInputEdges(rob).length, manifoldCrossInputEdges: crossInputEdges(man.mesh).length, robustTris: triCount(rob), manifoldTris: triCount(man.mesh) };
  man.R.delete(); man.mans.forEach((m) => m.delete());
}

// ---- (ii) UVs: box faces carry the affine world UV u = p[u]/32, v = -p[v]/32; cut vertices must keep it exactly
{
  const { A, B } = CASES['cyl-box']();
  tagFaces(A, 'A'); tagFaces(B, 'B');
  const faceAxis = new Map();
  { // source box face tag -> (axis of its normal, uv axes)
    const S = soupOf(A);
    const pairs = [[1, 2], [2, 0], [0, 1]]; // box faces: ax 0 -> (u=y? ...) taken from meshfixtures: [1,2],[2,1],[2,0],[0,2],[0,1],[1,0]
    void pairs;
    for (let t = 0; t < S.nt; t++) {
      const tag = S.F[t].tag;
      if (faceAxis.has(tag)) continue;
      const k = (c) => S.UV[t * 6 + c];
      // recover the uv mapping from the first triangle: u = p[a]/32, v = -p[b]/32 for the two axes that vary
      const P = [0, 1, 2].map((q) => [0, 1, 2].map((c) => S.P[S.T[t * 3 + q] * 3 + c]));
      faceAxis.set(tag, { P, uv: [0, 1, 2].map((q) => [k(q * 2), k(q * 2 + 1)]) });
    }
  }
  const uvOf = (tag, p) => { // affine map through the 3 source corners of the face's first triangle
    const s = faceAxis.get(tag), [a, b, c] = s.P, [ua, ub, uc] = s.uv;
    const e1 = b.map((v, i) => v - a[i]), e2 = c.map((v, i) => v - a[i]), d = p.map((v, i) => v - a[i]);
    const g11 = e1[0] * e1[0] + e1[1] * e1[1] + e1[2] * e1[2], g12 = e1[0] * e2[0] + e1[1] * e2[1] + e1[2] * e2[2], g22 = e2[0] * e2[0] + e2[1] * e2[1] + e2[2] * e2[2];
    const r1 = d[0] * e1[0] + d[1] * e1[1] + d[2] * e1[2], r2 = d[0] * e2[0] + d[1] * e2[1] + d[2] * e2[2], det = g11 * g22 - g12 * g12;
    const s1 = (r1 * g22 - r2 * g12) / det, s2 = (r2 * g11 - r1 * g12) / det;
    return [ua[0] + s1 * (ub[0] - ua[0]) + s2 * (uc[0] - ua[0]), ua[1] + s1 * (ub[1] - ua[1]) + s2 * (uc[1] - ua[1])];
  };
  const maxUvErr = (mesh) => {
    let maxE = 0, n = 0, cutVerts = 0;
    const S = soupOf(mesh);
    for (let t = 0; t < S.nt; t++) {
      const tag = S.F[t].tag;
      if (!tag.startsWith('A:') || !faceAxis.has(tag)) continue;
      for (let k = 0; k < 3; k++) {
        const p = [0, 1, 2].map((c) => S.P[S.T[t * 3 + k] * 3 + c]);
        const e = uvOf(tag, p), g = [S.UV[t * 6 + k * 2], S.UV[t * 6 + k * 2 + 1]];
        const err = Math.hypot(e[0] - g[0], e[1] - g[1]);
        maxE = Math.max(maxE, err); n++;
        if (Math.abs(Math.hypot(p[0], p[2]) - 20) < 0.2 && Math.abs(Math.abs(p[1]) - 50) < 1e-3) cutVerts++;
      }
    }
    return { cornersChecked: n, cornersOnCutCurve: cutVerts, maxUvErr: maxE };
  };
  const rob = robustBoolean('subtract', A, B).mesh;
  const man = viaManifold(A, B, 'subtract');
  const manPos = viaManifold(A, B, 'subtract', { props: false, faceIds: true });
  report.uvBoxFaces = { robust: maxUvErr(rob), manifold: maxUvErr(man.mesh), manifoldNoProps_uvZero: manPos.mesh.groups.size > 0 };
  man.R.delete(); man.mans.forEach((m) => m.delete()); manPos.R.delete(); manPos.mans.forEach((m) => m.delete());
}

// ---- (ii) UV seam on a sphere: duplicated vertices with different UV keep their seam through a boolean
{
  const { A, B } = CASES['sphere-box']();
  tagFaces(A, 'A'); tagFaces(B, 'B');
  const seamCount = (mesh) => {
    const m = new Map();
    for (const g of mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 3) {
      const k = `${Math.round(g.pos[i] * 1e3)},${Math.round(g.pos[i + 1] * 1e3)},${Math.round(g.pos[i + 2] * 1e3)}`;
      const u = g.uv[(i / 3) * 2], v = g.uv[(i / 3) * 2 + 1];
      let s = m.get(k); if (!s) m.set(k, s = new Set()); s.add(`${u.toFixed(4)},${v.toFixed(4)}`);
    }
    let multi = 0; for (const s of m.values()) if (s.size > 1) multi++;
    return multi;
  };
  const rob = robustBoolean('union', A, B).mesh;
  const man = viaManifold(A, B, 'union');
  report.uvSeam = { robustPositionsWithSeveralUVs: seamCount(rob), manifoldPositionsWithSeveralUVs: seamCount(man.mesh), manifoldNumProp: man.mm.numProp, mergeVectorLength: man.mm.mergeFromVert.length };
  man.R.delete(); man.mans.forEach((m) => m.delete());
}

// ---- smoothing on a boxy boolean result (cyl-box subtract)
{
  const { A, B } = CASES['cyl-box']();
  const dihedral = (mm) => {
    // max dihedral (deg between adjacent face normals) over edges, merging vertices by position
    const np = mm.numProp, vp = mm.vertProperties, tv = mm.triVerts, key = new Map();
    const pid = (v) => { const k = `${Math.round(vp[v * np] * 1e4)},${Math.round(vp[v * np + 1] * 1e4)},${Math.round(vp[v * np + 2] * 1e4)}`; let i = key.get(k); if (i === undefined) key.set(k, i = key.size); return i; };
    const E = new Map(), nrm = [];
    for (let t = 0; t < mm.numTri; t++) {
      const p = [0, 1, 2].map((k) => tv[t * 3 + k]), P = p.map((v) => [vp[v * np], vp[v * np + 1], vp[v * np + 2]]);
      const u = P[1].map((x, i) => x - P[0][i]), w = P[2].map((x, i) => x - P[0][i]);
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n) || 1;
      nrm.push(n.map((x) => x / l));
      const ids = p.map(pid);
      for (let k = 0; k < 3; k++) { const a = ids[k], b = ids[(k + 1) % 3], kk = a < b ? `${a}_${b}` : `${b}_${a}`; (E.get(kk) || E.set(kk, []).get(kk)).push(t); }
    }
    let max = 0, over30 = 0, over60 = 0, n = 0;
    for (const l of E.values()) if (l.length === 2) { const d = Math.acos(Math.max(-1, Math.min(1, nrm[l[0]][0] * nrm[l[1]][0] + nrm[l[0]][1] * nrm[l[1]][1] + nrm[l[0]][2] * nrm[l[1]][2]))) * 180 / Math.PI; n++; if (d > max) max = d; if (d > 30) over30++; if (d > 60) over60++; }
    return { maxDihedralDeg: +max.toFixed(1), edgesOver30: over30, edgesOver60: over60, edges: n };
  };
  const man = viaManifold(A, B, 'subtract', { props: false, faceIds: false });
  const base = man.R;
  const row = (label, M, t) => { const mm = M.getMesh(); return { label, tris: M.numTri(), volume: +M.volume().toFixed(1), area: +M.surfaceArea().toFixed(1), ms: Math.round(t), ...dihedral(mm), status: String(M.status()?.value ?? M.status()) }; };
  const rows = [row('boolean result', base, 0)];
  for (const [label, f] of [
    ['smoothOut() default (52.5, 0) + refine(4)', (m) => m.smoothOut().refine(4)],
    ['smoothOut(30, 0.5) + refine(4)', (m) => m.smoothOut(30, 0.5).refine(4)],
    ['smoothOut(30, 0.5) + refine(8)', (m) => m.smoothOut(30, 0.5).refine(8)],
    ['smoothOut(30, 1) + refine(4)', (m) => m.smoothOut(30, 1).refine(4)],
    ['smoothOut(80, 0.3) + refine(6)', (m) => m.smoothOut(80, 0.3).refine(6)],
    ['smoothOut(30, 0.5) + refineToTolerance(0.05)', (m) => m.smoothOut(30, 0.5).refineToTolerance(0.05)],
    ['smoothOut(30, 0.5) + refineToLength(4)', (m) => m.smoothOut(30, 0.5).refineToLength(4)],
  ]) { const t = performance.now(); const M = f(base); M.numTri(); rows.push(row(label, M, performance.now() - t)); M.delete(); }
  report.smoothing = { input: 'box 100 px with a 32-gon cylinder r=20 through it (subtract)', rows };
  // plain box: where does the fillet go? bounding-box and volume change under smoothOut(30,0.5)+refine(8)
  const cube = Manifold.cube([100, 100, 100], true);
  const sm = cube.smoothOut(30, 0.5).refine(8);
  const bb = sm.boundingBox();
  report.smoothingPlainCube = { tris: sm.numTri(), volume: +sm.volume().toFixed(1), cubeVolume: 1e6, bboxMax: bb.max.map((x) => +x.toFixed(3)), ...dihedral(sm.getMesh()) };
  const sm2 = cube.smoothOut(30, 0.2).refine(8);
  report.smoothingPlainCubeSmoothness02 = { tris: sm2.numTri(), volume: +sm2.volume().toFixed(1), ...dihedral(sm2.getMesh()) };
  man.R.delete(); man.mans.forEach((m) => m.delete());
}

console.log(JSON.stringify(report, null, 1));
