// One benchmark cell: node bench.mjs <case> <op> <engine>    (op: union|subtract|intersect|unionall|none)
// engine: robust | bsp | manifold (UV props + faceID + runs) | manifold-pos (positions only) | none (fixture build only, for baseline RSS)
// Prints one JSON line. Median of up to 3 reps (stops adding reps after ~150 s cumulative).
import { CASES } from './cases.mjs';
import { initManifold, toManifoldMeshes, fromManifoldMesh, hashMesh, hashManifoldMesh, volume, triCount, manifoldReport, tagFaces, median } from './lib.mjs';
import { robustBoolean, unionAll } from '../../../../src/meshbool.js';
import { booleanMesh } from '../../../../src/csg.js';
import { soupOf, edgeMap, meshFromTris, soupTri } from '../../../../src/meshkit.js';

const [caseId, op, engine] = process.argv.slice(2);
const out = { case: caseId, op, engine };
const emit = () => { out.maxRssMB = Math.round(process.resourceUsage().maxRSS / 1024); console.log('RESULT ' + JSON.stringify(out)); process.exit(0); };

const t00 = performance.now();
const fx = CASES[caseId]();
out.fixtureMs = Math.round(performance.now() - t00);
if (fx.A) { tagFaces(fx.A, 'A'); tagFaces(fx.B, 'B'); out.inTris = triCount(fx.A) + triCount(fx.B); out.inTrisA = triCount(fx.A); out.inTrisB = triCount(fx.B); }
else out.inTris = triCount(fx.soup);
if (engine === 'none') emit();

// shells (edge-connected), as unionAll defines them
function shellsOf(mesh) {
  const S = soupOf(mesh);
  const E = edgeMap(S.T, S.np);
  const par = Int32Array.from({ length: S.nt }, (_, i) => i);
  const find = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (const l of E.values()) if (l.length === 2) { const a = find(l[0]), b = find(l[1]); if (a !== b) par[Math.max(a, b)] = Math.min(a, b); }
  const id = new Map(), lists = [];
  for (let t = 0; t < S.nt; t++) { const r = find(t); if (!id.has(r)) { id.set(r, lists.length); lists.push([]); } lists[id.get(r)].push(soupTri(S, t)); }
  return lists.map((l) => meshFromTris(l, S.groups));
}

const reps = [];
let last = null;
try {
  let W = null;
  if (engine.startsWith('manifold')) { W = await initManifold(); out.wasmInitMs = Math.round(W.initMs.import + W.initMs.instantiate); }
  const cum0 = performance.now();
  for (let r = 0; r < 3; r++) {
    const rec = {};
    let res;
    if (engine === 'robust') {
      const t = performance.now();
      res = fx.A ? robustBoolean(op, fx.A, fx.B) : unionAll(fx.soup);
      rec.total = performance.now() - t;
      last = { mesh: res.mesh, stats: res.stats };
      rec.hash = hashMesh(res.mesh);
    } else if (engine === 'bsp') {
      const t = performance.now();
      const mesh = booleanMesh(op, fx.A, fx.B, { method: 'bsp' });
      rec.total = performance.now() - t;
      last = { mesh };
      rec.hash = hashMesh(mesh);
    } else {
      const opts = engine === 'manifold' ? { props: true, faceIds: true } : { props: false, faceIds: false };
      const { Manifold } = W;
      let inputs;
      const tIn0 = performance.now();
      if (fx.A) inputs = [fx.A, fx.B]; else inputs = shellsOf(fx.soup);
      const tShells = performance.now() - tIn0;
      const conv = toManifoldMeshes(inputs, opts);
      const tOf0 = performance.now();
      const mans = conv.meshes.map((m) => Manifold.ofMesh(m));
      rec.ofMesh = performance.now() - tOf0;
      rec.convIn = tShells + conv.ms + rec.ofMesh;
      rec.convInBuild = tShells + conv.ms;
      const tOp0 = performance.now();
      let R;
      if (fx.A) R = op === 'union' ? mans[0].add(mans[1]) : op === 'subtract' ? mans[0].subtract(mans[1]) : mans[0].intersect(mans[1]);
      else R = Manifold.union(mans);
      const nTri = R.numTri(); // forces evaluation
      rec.opMs = performance.now() - tOp0;
      const status = R.status();
      const tG0 = performance.now();
      const mm = R.getMesh();
      rec.getMesh = performance.now() - tG0;
      const tC0 = performance.now();
      const labels = fx.A ? ['A', 'B'] : inputs.map((_, i) => 'S' + i);
      const mesh = fromManifoldMesh(mm, conv.table, labels, opts);
      rec.toMesh = performance.now() - tC0;
      rec.convOut = rec.getMesh + rec.toMesh;
      rec.total = rec.convIn + rec.opMs + rec.convOut;
      rec.hash = hashManifoldMesh(mm, Math.min(...conv.table.runs.keys()));
      last = { mesh, status: String(status?.value ?? status), nTri, mVol: R.volume(), tol: R.tolerance(), numProp: mm.numProp };
      R.delete(); mans.forEach((m) => m.delete());
    }
    reps.push(rec);
    if (performance.now() - cum0 > 150000) break;
  }
  out.reps = reps.length;
  out.ms = Math.round(median(reps.map((r) => r.total)));
  out.msAll = reps.map((r) => Math.round(r.total));
  for (const k of ['convIn', 'convInBuild', 'ofMesh', 'opMs', 'getMesh', 'toMesh', 'convOut']) if (reps[0][k] !== undefined) out[k] = Math.round(median(reps.map((r) => r[k])));
  out.deterministic = reps.every((r) => r.hash === reps[0].hash);
  out.hash = reps[0].hash;
  out.outTris = triCount(last.mesh);
  const rep = manifoldReport(last.mesh);
  out.report = { closed: rep.closed, open: rep.open, nonManifold: rep.nonManifold, flipped: rep.flipped, nmv: rep.nonManifoldVertices, components: rep.components };
  out.volume = volume(last.mesh);
  if (last.mVol !== undefined) { out.manifoldVolume = last.mVol; out.manifoldStatus = last.status; out.manifoldTol = last.tol; out.numProp = last.numProp; }
  if (last.stats) out.openSolids = last.stats.open_solids;
} catch (e) {
  out.error = String(e?.message || e).slice(0, 300);
  out.reps = reps.length;
}
emit();
