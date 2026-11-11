// S6: run ONE stage of the 3D pipeline on one model in a fresh process and print one JSON line.
// usage: node --expose-gc child.mjs <family> <units> <stage>
// Memory: heap/rss are read after a forced gc before the stage; maxRSS is the process peak (includes the build).
import { buildModel, finalize, weld, Mesh } from '../../../../src/model3d.js';
import { writeGLB } from '../../../../src/glb.js';
import { robustBoolean } from '../../../../src/meshbool.js';
import { booleanMesh } from '../../../../src/csg.js';
import { bakeAO, bvhOf } from '../../../../src/bake.js';
import { simplifyMesh } from '../../../../src/lod.js';
import { decimateMesh } from '../../../../src/simplify.js';
import { computeTangents } from '../../../../src/tangents.js';
import { renderViews } from '../../../../src/raster3d.js';
import { encodePNG } from '../../../../src/png.js';
import { facetsOf, layoutOf, texelMap, normUnwrap, UNWRAP_LIMITS } from '../../../../src/uvunwrap.js';
import { bakeBase, bakeMasks } from '../../../../src/uvbake.js';
import { normCohesion } from '../../../../src/uvunwrap.js';
import { makeDef, makeCtx } from './models.mjs';

const [family, unitsArg, stage] = process.argv.slice(2);
const units = Number(unitsArg);
const MB = 1024 * 1024;
const gc = () => { if (global.gc) { global.gc(); global.gc(); } };
const now = () => performance.now();
const verts = (mesh) => { let n = 0; for (const g of mesh.groups.values()) n += g.pos.length / 3; return n; };
const groupsOf = (mesh) => [...mesh.groups.values()].filter((g) => g.idx.length);

const { def, getModel } = makeDef(family, units);
const out = { family, units, stage, node: process.version };

function setup(nested = false) {
  const c = makeCtx(getModel);
  if (nested) c.nested = true;
  return { c, b: buildModel(def, c) };
}
const mem = () => { const m = process.memoryUsage(); return { heap: +(m.heapUsed / MB).toFixed(1), ext: +((m.external + m.arrayBuffers) / MB).toFixed(1), rss: +(m.rss / MB).toFixed(1) }; };

/** time fn() after gc; records ms, memory before/after and the process peak. */
function timed(label, fn) {
  gc();
  const m0 = mem();
  const t0 = now();
  try { return fn(); } finally {
    (out.steps ||= {})[label] = +(now() - t0).toFixed(1);
    out.mem0 = m0; out.mem1 = mem();
  }
}

try {
  if (stage === 'build') {
    // full buildModel (parts + world UV + CTM + overlays), as create / update / preview / export run it
    gc();
    const m0 = mem();
    const t0 = now();
    const { b } = setup();
    out.ms = +(now() - t0).toFixed(1);
    gc();
    const m1 = mem();
    out.triangles = b.mesh.triangles; out.vertices = verts(b.mesh); out.groups = b.mesh.groups.size; out.parts = b.parts.length;
    out.faces = [...b.mesh.groups.values()].reduce((s, g) => s + (g.faces ? g.faces.length : 0), 0);
    out.retained_mb = +(m1.heap - m0.heap).toFixed(1);
    out.mem0 = m0; out.mem1 = m1;
  } else if (stage === 'build_raw') {
    gc();
    const t0 = now();
    const { b } = setup(true); // nested: parts only, no finalize
    out.ms = +(now() - t0).toFixed(1); out.triangles = b.mesh.triangles;
  } else if (stage === 'finalize') {
    const { c, b } = setup(true);
    const ms = timed('finalize', () => finalize(b.mesh, c, [16, 0, 16]));
    out.ms = out.steps.finalize; out.triangles = b.mesh.triangles;
  } else if (stage === 'clone') {
    const { b } = setup();
    timed('clone', () => b.mesh.clone());
    out.ms = out.steps.clone; out.triangles = b.mesh.triangles;
  } else if (stage === 'weld') {
    const { b } = setup();
    let vOut = 0;
    timed('weld', () => { for (const g of b.mesh.groups.values()) if (g.idx.length) vOut += weld(g).pos.length / 3; });
    out.ms = out.steps.weld; out.triangles = b.mesh.triangles; out.vertices_in = verts(b.mesh); out.vertices_out = vOut;
  } else if (stage === 'glb') {
    const { b } = setup();
    const r = timed('writeGLB', () => writeGLB({ meshes: [{ name: def.name, groups: b.mesh.groups.values() }], nodes: [{ name: def.name, mesh: 0 }] }, { scale: 32, name: def.name }));
    out.ms = out.steps.writeGLB; out.triangles = b.mesh.triangles; out.glb_mb = +(r.glb.length / MB).toFixed(2); out.glb_vertices = r.stats.vertices; out.materials = r.stats.materials; out.textures = r.stats.textures;
    if (process.env.S6_GLB_OUT) { (await import('node:fs')).writeFileSync(process.env.S6_GLB_OUT, r.glb); }
  } else if (stage === 'tangents') {
    const { b } = setup();
    const prims = []; for (const g of b.mesh.groups.values()) if (g.idx.length) prims.push(weld(g));
    let split = 0;
    timed('computeTangents', () => { for (const p of prims) split += computeTangents(p, { uv1: 2, ao: 1, dmg: 4, uvd: 2 }).split; });
    out.ms = out.steps.computeTangents; out.triangles = b.mesh.triangles; out.split = split;
  } else if (stage === 'bvh') {
    const { b } = setup();
    const bvh = timed('bvh', () => bvhOf([b.mesh]));
    out.ms = out.steps.bvh; out.triangles = b.mesh.triangles; out.bvh_nodes = bvh.nodes;
  } else if (stage === 'ao_vertex' || stage === 'ao_texture') {
    const { b } = setup();
    const mode = stage === 'ao_vertex' ? 'vertex' : 'texture';
    const r = timed('bakeAO', () => bakeAO([{ meshes: [b.mesh] }], { mode }));
    out.ms = out.steps.bakeAO; out.triangles = b.mesh.triangles; out.ao = r.stats;
    if (r.map) out.ao_texels = r.map.texels;
  } else if (stage === 'lod50' || stage === 'lod20') {
    const { b } = setup();
    const ratio = stage === 'lod50' ? 0.5 : 0.2;
    const r = timed('simplifyMesh', () => simplifyMesh(b.mesh, { ratio, level: 1 }));
    out.ms = out.steps.simplifyMesh; out.triangles = b.mesh.triangles; out.lod_triangles = r.triangles; out.lod_error_px = r.error;
  } else if (stage === 'decimate50') {
    const { b } = setup();
    const r = timed('decimateMesh', () => decimateMesh(b.mesh, { ratio: 0.5 }));
    out.ms = out.steps.decimateMesh; out.triangles = b.mesh.triangles; out.lod_triangles = r.mesh ? r.mesh.triangles : r.triangles;
  } else if (stage === 'preview512' || stage === 'preview1024' || stage === 'preview512x5') {
    const { b } = setup();
    const size = stage === 'preview1024' ? 1024 : 512;
    const views = stage === 'preview512x5' ? undefined : ['game'];
    const groups = groupsOf(b.mesh);
    const img = timed('renderViews', () => renderViews(groups, { views, size }));
    const png = timed('encodePNG', () => encodePNG(img.width, img.height, img.data));
    out.ms = +(out.steps.renderViews + out.steps.encodePNG).toFixed(1); out.triangles = b.mesh.triangles; out.png_kb = +(png.length / 1024).toFixed(0); out.img = [img.width, img.height];
  } else if (stage === 'unwrap' || stage === 'unwrap_lifted') {
    const { b } = setup();
    const lifted = stage === 'unwrap_lifted';
    const o0 = normUnwrap({});
    const anchor = [16 + (b.shift?.[0] ?? 0), 0 + (b.shift?.[1] ?? 0), 16 + (b.shift?.[2] ?? 0)];
    out.triangles = b.mesh.triangles;
    // shipped guards first: automatic unwrap stops at 6000 triangles (uvops.js AUTO_UNWRAP), layout throws over UNWRAP_LIMITS.facets
    if (lifted) { UNWRAP_LIMITS.facets = 1e9; UNWRAP_LIMITS.islands = 1e9; }
    let area = 0;
    for (const g of b.mesh.groups.values()) { if (!g.faces || g.overlay) continue; const P = g.pos; for (let i = 0; i < g.idx.length; i += 3) { const a = g.idx[i] * 3, bb = g.idx[i + 1] * 3, cc = g.idx[i + 2] * 3; const ux = P[bb] - P[a], uy = P[bb + 1] - P[a + 1], uz = P[bb + 2] - P[a + 2], vx = P[cc] - P[a], vy = P[cc + 1] - P[a + 1], vz = P[cc + 2] - P[a + 2]; area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2; } }
    out.area_px2 = Math.round(area);
    // texel big enough that the atlas fits 2048 x 2048 at about 35 % fill (the shipped default texel 1 px refuses big models: sizeCheck)
    const texel = lifted ? Math.max(1, +Math.sqrt(area / (2048 * 2048 * 0.35)).toFixed(3)) : 1;
    const o = { ...o0, texel, max_size: 2048 };
    out.texel = texel;
    let topo;
    try { topo = timed('facetsOf', () => facetsOf(b.mesh, anchor)); } catch (e) { out.refused = String(e.message).slice(0, 200); out.refused_at = 'facetsOf'; }
    if (topo) {
      out.facets = topo.facets.length; out.edges = topo.edges.size;
      let L, attempts = 0, failedMs = 0;
      for (; attempts < 10 && !L; attempts++) {
        try { L = timed('layoutOf', () => layoutOf(b.mesh, o, { anchor, topo: { facets: topo.facets, edges: topo.edges } })); delete out.refused; }
        catch (e) {
          out.refused = String(e.message).slice(0, 160); out.refused_at = 'layoutOf'; failedMs += out.steps.layoutOf;
          if (e instanceof RangeError) { out.refused_stack = String(e.stack).split('\n').slice(1, 5).join(' | ').replaceAll(/\(file:.*?\/src\//g, '(src/'); break; }
          if (!lifted || !/do not fit/.test(e.message)) break;
          o.texel = +(o.texel * 1.3).toFixed(3); // the shelf packer fills only 29-49 %: grow the texel until the atlas fits
        }
      }
      out.layout_attempts = attempts; out.texel = o.texel; out.layout_failed_ms = +failedMs.toFixed(0);
      if (L) {
        out.charts = L.charts.length; out.atlas = [L.W, L.H]; out.fill = L.fill;
        const M = timed('texelMap', () => texelMap(L));
        const r = timed('bakeBase', () => bakeBase(L, M, o.bake));
        const coh = normCohesion({ courses: false });
        timed('bakeMasks', () => bakeMasks(L, M, b.mesh, { cohesion: coh, perNode: false }));
      }
    }
    out.ms = +Object.values(out.steps || {}).reduce((s, v) => s + v, 0).toFixed(1);
  } else if (stage === 'boolean' || stage === 'boolean_bsp' || stage === 'boolean_dense') {
    // two large shells: A = hulls in a row, B = the same row turned 90 degrees and shifted so about half of A is cut
    const nA = Math.ceil(units / 2), nB = Math.floor(units / 2);
    const A = new Mesh(), Bm = new Mesh();
    const dense = stage === 'boolean_dense';
    const hb = (n, off, rot) => { const d = { name: 'h', parts: [] }; for (let i = 0; i < n; i++) d.parts.push({ type: 'hull', length: 800, width: 224, height: 164, rings: 160, segments: 96, at: [off[0] + i * 300, 0, off[2]], texture: '#7d838d', ...(rot ? { rotate: rot } : {}) }); return buildModel(d, { ...makeCtx(getModel), nested: true }).mesh; };
    A.add(hb(nA, [0, 0, 0]));
    if (dense) { Bm.add(hb(nB, [0, 10, 0], [0, 40, 0])); } else {
    Bm.add(hb(nB, [150, 60, 0]).transform([0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0])); // turned 90 degrees about y, then moved
    Bm.transform([1, 0, 0, 150, 0, 1, 0, 60, 0, 0, 1, 200]); }
    out.input_triangles = A.triangles + Bm.triangles; out.triangles = out.input_triangles;
    if (stage !== 'boolean_bsp') {
      const r = timed('robustBoolean', () => robustBoolean('subtract', A, Bm));
      out.ms = out.steps.robustBoolean; out.out_triangles = r.mesh.triangles; out.bool = { candidate_pairs: r.stats.candidate_pairs, split_triangles: r.stats.split_triangles, open_solids: r.stats.open_solids, ms: r.stats.ms };
    } else {
      const r = timed('booleanMesh_bsp', () => booleanMesh('subtract', A, Bm, { method: 'bsp' }));
      out.ms = out.steps.booleanMesh_bsp; out.out_triangles = r.triangles;
    }
  } else throw new Error('unknown stage ' + stage);
  out.ok = true;
} catch (e) {
  out.ok = false; out.error = String(e && e.message ? e.message : e).slice(0, 300);
}
out.max_rss_mb = +(process.resourceUsage().maxRSS / 1024).toFixed(0);
console.log('S6JSON ' + JSON.stringify(out));
