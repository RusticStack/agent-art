// art_model mesh-processing actions: boolean, remesh, decimate, cluster_lod, visibility. Results of
// boolean / remesh / decimate are saved as new models with one "baked" part (the processed mesh,
// stored beside the model as <name>.mesh.bin with its textures), so they preview, export, LOD and
// rebuild like any other model. Units in the API are model units (metres at 32 px = 1 m).
import { filterDef } from './model/partfilter.js';
import fs from 'node:fs';
import path from 'node:path';
import { Mesh } from './model3d.js';
import { isSmooth, unitsPerMetre } from './model/style.js';
import { booleanMesh } from './csg.js';
import { robustBoolean, unionAll } from './meshbool.js';
import { voxelRemesh, quadRemesh, cleanupRemesh } from './remesh.js';
import { decimateMesh } from './simplify.js';
import { buildClusterDAG, discreteLods, splitParts, clustersMesh, writeClod, uniformCut } from './clusterlod.js';
import { parseClod, selectClusters, lookAtPlanes } from './clodselect.js';
import { occluderBoxes, cellsAndPortals, boxTris, cellIndexOf } from './visibility.js';
import { manifoldReport, hausdorff, meshFromTris } from './meshkit.js';
import { writeGLB } from './glb.js';
import { exportV2, finishV2 } from './matops.js';
import { encodePNG, decodePNG } from './png.js';
import { compareView, projectMesh, row as cmpRow, drawingSplit, subMesh } from './model/compare.js';
import { expandDef } from './kitparts.js';
import { meshTris3, featureSegs, orthoEdgeScore, edgeHint, perspectiveFit, dilate } from './model/compare2.js';
import { loadBlueprint, VIEW_NAMES as CMP_VIEWS } from './model/bpread.js';
import { expandStamps } from './model/stamps.js';
import { segmentObject } from './model/bptrace.js';
import { comparePlace } from './place/ops.js';
import { compareSheet } from './model/dsheet.js';
import { underlays } from './blueprintops.js';
import { compareArch, ARCH_VIEWS } from './arch/drawcheck.js';
import { packImages } from './sheet.js';
import { loadImage, overlayImage } from './formops.js';
import { fitPairs, camOf } from './model/formcam.js';
import { renderMeshViz, idTex } from './meshviz.js';
import { switchDistance } from './lod.js';
import { normCull } from './proxies.js';

const NAME_RE = /^[A-Za-z0-9_\-.]{1,64}$/;
const r4 = (v) => +(+v).toFixed(4);
const num = (v, name, { min = -Infinity, def } = {}) => {
  if (v === undefined || v === null) return def;
  const x = Number(v);
  if (!Number.isFinite(x) || x < min) throw new Error(`${name} must be a number${min > -Infinity ? ` >= ${min}` : ''} (got ${JSON.stringify(v)})`);
  return x;
};

// ---------- baked meshes ----------
const TYPED = { Uint8ClampedArray, Uint8Array, Float32Array, Uint16Array, Uint32Array, Int32Array, Float64Array };
/** Serialize a mesh (base + overlay groups, textures included) -> Buffer. */
export function packMesh(mesh) {
  const bins = [];
  const enc = (v) => {
    if (v === null || v === undefined || typeof v === 'function') return undefined;
    if (ArrayBuffer.isView(v)) { bins.push(Buffer.from(v.buffer, v.byteOffset, v.byteLength)); return { $bin: bins.length - 1, type: v.constructor.name }; }
    if (Array.isArray(v)) return v.map(enc);
    if (typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) { if (k === 'heightOf' || k === 'ctm') continue; const e = enc(x); if (e !== undefined) o[k] = e; } return o; }
    return v;
  };
  const groups = [...mesh.groups.values()].map((g) => {
    const o = { tex: enc(g.tex), overlay: !!g.overlay, pos: enc(Float32Array.from(g.pos)), nrm: enc(Float32Array.from(g.nrm)), uv: enc(Float32Array.from(g.uv)), idx: enc(Uint32Array.from(g.idx)) };
    if (g.overlay) { o.uv0 = enc(Float32Array.from(g.uv0)); o.alpha = enc(Float32Array.from(g.alpha)); }
    if (g.col) o.col = enc(Float32Array.from(g.col));
    if (g.skin) o.skin = { j: enc(Uint16Array.from(g.skin.j)), w: enc(Float32Array.from(g.skin.w)) };
    if (g.faces) {
      // ov (overlay specs) is dropped: the overlay shells are already baked into overlay groups
      const props = [], pk = new Map(), F = new Uint32Array(g.faces.length * 6), FN = new Float32Array(g.faces.length * 3);
      g.faces.forEach((f, i) => {
        const { v, vc, i: ii, ic, n, mode, ov, ...rest } = f;
        FN.set(n, i * 3);
        const key = JSON.stringify(rest);
        if (!pk.has(key)) { pk.set(key, props.length); props.push(rest); }
        F.set([v, vc, ii, ic, 0, pk.get(key)], i * 6); // mode 0: UVs are final (no world re-tiling)
      });
      o.faces = enc(F); o.fn = enc(FN); o.props = props;
    }
    return o;
  });
  const json = Buffer.from(JSON.stringify({ version: 1, groups, bins: bins.map((b) => b.length) }));
  const head = Buffer.alloc(8); head.writeUInt32LE(0x4853454d, 0); head.writeUInt32LE(json.length, 4); // "MESH"
  return Buffer.concat([head, json, ...bins]);
}
/** Buffer -> Mesh. */
export function unpackMesh(buf) {
  if (buf.readUInt32LE(0) !== 0x4853454d) throw new Error('not a baked mesh file');
  const jl = buf.readUInt32LE(4), J = JSON.parse(buf.subarray(8, 8 + jl).toString());
  const bins = [];
  let off = 8 + jl;
  for (const n of J.bins) { bins.push(buf.subarray(off, off + n)); off += n; }
  const dec = (v) => {
    if (Array.isArray(v)) return v.map(dec);
    if (v && typeof v === 'object') {
      if (v.$bin !== undefined) { const b = bins[v.$bin], T = TYPED[v.type]; const copy = new Uint8Array(b.length); copy.set(b); return new T(copy.buffer, 0, b.length / T.BYTES_PER_ELEMENT); }
      const o = {}; for (const [k, x] of Object.entries(v)) o[k] = dec(x); return o;
    }
    return v;
  };
  const m = new Mesh();
  for (const G of J.groups) {
    const tex = dec(G.tex);
    const g = m.group(tex, G.overlay);
    g.pos = Array.from(dec(G.pos)); g.nrm = Array.from(dec(G.nrm)); g.uv = Array.from(dec(G.uv)); g.idx = Array.from(dec(G.idx));
    if (G.overlay) { g.uv0 = Array.from(dec(G.uv0)); g.alpha = Array.from(dec(G.alpha)); }
    if (G.col) g.col = Array.from(dec(G.col));
    if (G.skin) g.skin = { j: Array.from(dec(G.skin.j)), w: Array.from(dec(G.skin.w)) };
    if (G.faces) {
      const F = dec(G.faces), FN = dec(G.fn);
      g.faces = [];
      for (let i = 0, k = 0; i < F.length; i += 6, k += 3) {
        const [v, vc, ii, ic, mode, pi] = F.subarray(i, i + 6);
        g.faces.push({ v, vc, i: ii, ic, n: [FN[k], FN[k + 1], FN[k + 2]], mode, ...G.props[pi] });
      }
    }
  }
  return m;
}
const bakedCache = new Map();
/** Baked mesh of model `name` in the workspace models folder (cached by mtime). */
export function loadBaked(dir, name) {
  if (!NAME_RE.test(name || '')) throw new Error(`baked part: mesh must be a model name (got ${JSON.stringify(name)})`);
  const file = path.join(dir, `${name}.mesh.bin`);
  if (!fs.existsSync(file)) throw new Error(`baked part: no baked mesh "${name}" (made by art_model boolean / remesh / decimate)`);
  const st = fs.statSync(file), c = bakedCache.get(file);
  if (c && c.mtime === st.mtimeMs && c.size === st.size) return c.mesh;
  const mesh = unpackMesh(fs.readFileSync(file));
  bakedCache.set(file, { mtime: st.mtimeMs, size: st.size, mesh });
  return mesh;
}

// ---------- shared ----------
const manifoldBrief = (m) => { const r = manifoldReport(m); return { closed: r.closed, open_edges: r.open, non_manifold_edges: r.nonManifold, non_manifold_vertices: r.nonManifoldVertices, flipped_edges: r.flipped, shells: r.components }; };
const preview = (mesh, a, wire) => {
  if (!a.preview) return {};
  const img = renderMeshViz(mesh, { view: a.view && typeof a.view === 'string' ? a.view : 'iso', size: a.size ?? 320, wire });
  return { image: encodePNG(img.width, img.height, img.data) };
};

/**
 * The actions. api = modelops internals: {getModel, build, saveModel, modelDir}.
 */
export function meshOpsFor(api) {
  const { getModel, build, saveModel, modelDir, hasModel } = api;
  const scaleOf = (def) => Number(def.scale ?? 32);
  const sourceMesh = (engine, def) => build(engine, def).mesh;
  const outName = (engine, a, def, suffix) => {
    const n = a.out ?? `${def.name}_${suffix}`;
    if (typeof n !== 'string' || !NAME_RE.test(n)) throw new Error('out must be a model name: 1-64 letters, digits, _ - .');
    if (n === def.name && !a.overwrite) throw new Error(`out "${n}" is the source model; pick another name (or overwrite:true to replace it with the baked result)`);
    // an existing model is never replaced silently; the default name may be re-derived from the same source
    if (n !== def.name && hasModel(engine, n) && !a.overwrite && !(a.out === undefined && getModel(engine, n).baked?.from === def.name)) throw new Error(`Model "${n}" exists (overwrite:true replaces it with the baked result; or pick another out name)`);
    return n;
  };
  const saveBaked = (engine, def, out, mesh, info, source) => {
    const dir = modelDir(engine);
    fs.writeFileSync(path.join(dir, `${out}.mesh.bin.tmp`), packMesh(mesh));
    fs.renameSync(path.join(dir, `${out}.mesh.bin.tmp`), path.join(dir, `${out}.mesh.bin`));
    // the result keeps the source's style, class and texel density (a smooth model stays smooth: metres, LINEAR)
    // (and its normal pass settings: P1.1 normals / crease)
    const st = Object.fromEntries(['style', 'class', 'texel_density', 'normals', 'crease'].filter((k) => def[k] !== undefined).map((k) => [k, def[k]]));
    const nd = { name: out, ...st, parts: [{ type: 'baked', mesh: out }], ...(def.scale !== undefined ? { scale: def.scale } : {}), ...(def.grid !== undefined ? { grid: def.grid } : {}), ...(def.project ? { project: def.project } : {}), baked: { from: def.name, ...info, at: Date.now() }, created: Date.now() };
    saveModel(engine, nd, source, `${info.action} ${def.name} -> ${out}`);
    return nd;
  };
  const exportPath = (engine, def, a, ext = '.glb') => {
    let file = engine.resolvePath(a.path || `${def.name}${ext}`, engine.exportDir);
    if (/[\\/]$/.test(a.path || '') || (fs.existsSync(file) && fs.statSync(file).isDirectory())) file = path.join(file, `${def.name}${ext}`);
    if (!file.toLowerCase().endsWith(ext)) {
      // "v.json" for ".vis.json" -> "v.vis.json" (not "v.json.vis.json")
      const tail = path.extname(ext);
      if (tail !== ext && file.toLowerCase().endsWith(tail)) file = file.slice(0, -tail.length);
      file += ext;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    return file;
  };
  const cellsOf = (def, built, a, scale) => {
    if (Array.isArray(a.cells)) return a.cells.map((c, i) => {
      if (!c || typeof c.name !== 'string' || !Array.isArray(c.min) || !Array.isArray(c.max)) throw new Error(`cells[${i}] must be {name, min:[x,y,z], max:[x,y,z]} (units)`);
      return { name: c.name, min: c.min.map((v) => Number(v) * scale), max: c.max.map((v) => Number(v) * scale) };
    });
    if (def.cull) return normCull(def.cull, built.grid).rooms;
    // parts tagged room:"<name>": the union of their bounds
    const rooms = new Map();
    def.parts.forEach((p, i) => {
      if (!p || typeof p.room !== 'string' || !built.partBounds[i]) return;
      const b = built.partBounds[i], r = rooms.get(p.room);
      rooms.set(p.room, r ? { name: p.room, min: r.min.map((v, k) => Math.min(v, b.min[k])), max: r.max.map((v, k) => Math.max(v, b.max[k])) } : { name: p.room, min: b.min.slice(), max: b.max.slice() });
    });
    return [...rooms.values()];
  };
  const visibilityOf = (engine, def, built, mesh, a, scale) => {
    const v = a.visibility === true || a.visibility === undefined ? {} : a.visibility;
    const cells = cellsOf(def, built, { ...a, ...v }, scale);
    const U = (p) => p.map((x) => r4(x / scale));
    const out = { units: 'model units (px / px_per_unit)' };
    if (cells.length) {
      const cp = cellsAndPortals(mesh, cells, { step: num(v.step ?? a.step, 'step', { min: 0.01, def: 0.25 }) * scale, probe: num(v.probe, 'probe', { min: 0.01, def: 0.4 }) * scale, depth: v.depth ?? a.depth, pvs: v.pvs !== false });
      out.cells = cp.cells.map((c) => ({ name: c.name, min: U(c.min), max: U(c.max) }));
      out.portals = cp.portals.map((p) => ({ id: p.id, cells: p.cells, min: U(p.min), max: U(p.max), center: U(p.center), normal: p.normal, samples: p.samples }));
      out.pvs = cp.pvs;
      out.stats = cp.stats;
    }
    if (v.occluder !== false) {
      const oc = occluderBoxes(mesh, { ...(v.occluder?.voxel ? { voxel: Number(v.occluder.voxel) * scale } : {}), resolution: v.occluder?.resolution ?? 48, maxBoxes: v.occluder?.max_boxes ?? 32 });
      out.occluders = { type: 'boxes', conservative: true, boxes: oc.boxes.map((b) => ({ min: U(b.min), max: U(b.max) })), voxel: r4(oc.stats.voxel_px / scale), solid_voxels: oc.stats.solid_voxels };
    }
    out.note = 'Runtime: find the camera cell (point in box), draw it + pvs[cell] (or walk portals through the frustum); occluder boxes are inside the surface (safe for occlusion queries / software occlusion).';
    return { vis: out, cells };
  };

  return {
    /**
     * boolean {name, op?:"union"|"subtract"|"intersect", with?:<model>, out?, method?:"auto"|"robust"|"bsp"}:
     * without `with`, union of every closed shell of the model into one (hidden interior faces removed).
     */
    model_boolean(a, source) {
      const def = getModel(this, a.name), t0 = performance.now();
      const op = a.op ?? 'union';
      if (!['union', 'subtract', 'intersect'].includes(op)) throw new Error('op must be union, subtract or intersect');
      const A = sourceMesh(this, def);
      let res;
      if (a.with) {
        const wdef = getModel(this, a.with);
        if ((isSmooth(def) || isSmooth(wdef)) && unitsPerMetre(def) !== unitsPerMetre(wdef)) throw new Error(`boolean: "${def.name}" and "${a.with}" use different units (${unitsPerMetre(def)} vs ${unitsPerMetre(wdef)} per metre): a smooth model meets a pixel model at scale 32 only (set the pixel model's scale to 32, or rebuild it in smooth)`);
        const B = sourceMesh(this, wdef);
        const method = a.method ?? 'robust';
        res = method === 'bsp' ? { mesh: booleanMesh(op, A, B, { method: 'bsp' }), stats: { method: 'bsp' } } : robustBoolean(op, A, B);
      } else {
        if (op !== 'union') throw new Error(`${op} needs with:"<model>" (the cutter / other operand); without it boolean unions the model's shells`);
        res = unionAll(A);
      }
      const out = outName(this, a, def, op);
      const before = A.triangles, mf = manifoldBrief(res.mesh);
      saveBaked(this, def, out, res.mesh, { action: 'boolean', op, with: a.with }, source);
      return { model: out, op, triangles_in: before, triangles: res.mesh.triangles, manifold: mf, stats: res.stats, ms: Math.round(performance.now() - t0), ...preview(res.mesh, a, false), next: `art_model preview {name:"${out}"} | cluster_lod {name:"${out}"} | export {name:"${out}"}` };
    },
    /**
     * remesh {name, method:"voxel"|"quad"|"cleanup", out?, voxel? (units) | resolution?, sharp?, faces?, symmetry?, feature_angle?}
     */
    model_remesh(a, source) {
      const def = getModel(this, a.name), scale = scaleOf(def), t0 = performance.now();
      const method = a.method ?? 'voxel';
      const src = sourceMesh(this, def);
      let r;
      if (method === 'voxel') r = voxelRemesh(src, { ...(a.voxel !== undefined ? { voxel: num(a.voxel, 'voxel', { min: 1e-6 }) * scale } : {}), ...(a.resolution !== undefined ? { resolution: num(a.resolution, 'resolution', { min: 1 }) } : {}), sharp: a.sharp, simplify: a.simplify, ...(a.max_error !== undefined ? { max_error: num(a.max_error, 'max_error', { min: 0 }) * scale } : {}), feature_angle: a.feature_angle });
      else if (method === 'quad') r = quadRemesh(src, { faces: a.faces, feature_angle: a.feature_angle, symmetry: a.symmetry, iterations: a.iterations });
      else if (method === 'cleanup') r = cleanupRemesh(src, { weld: a.weld !== undefined ? num(a.weld, 'weld', { min: 0 }) * scale : undefined, holes: a.holes });
      else throw new Error('method must be voxel (watertight shell from any soup), quad (quad-dominant retopology) or cleanup (weld, degenerates, winding, small holes)');
      const out = outName(this, a, def, method);
      const h = hausdorff(src, r.mesh, { perTri: 4 });
      saveBaked(this, def, out, r.mesh, { action: 'remesh', method }, source);
      return {
        model: out, method, triangles_in: src.triangles, triangles: r.mesh.triangles, manifold: manifoldBrief(r.mesh),
        hausdorff_units: { result_to_source: r4(h.ba / scale), source_to_result: r4(h.ab / scale), note: 'source_to_result includes hidden interior faces of the source (they are gone from a voxel shell)' },
        stats: r.stats, ms: Math.round(performance.now() - t0), ...preview(r.mesh, a, method === 'quad' ? 'faces' : 'tris'),
      };
    },
    /** decimate {name, out?, ratio? | triangles? | max_error? (units, guaranteed), feature_angle? (45), seams?} */
    model_decimate(a, source) {
      const def = getModel(this, a.name), scale = scaleOf(def), t0 = performance.now();
      const src = sourceMesh(this, def);
      const maxError = a.max_error !== undefined ? num(a.max_error, 'max_error', { min: 0 }) * scale : Infinity;
      if (a.ratio === undefined && a.triangles === undefined && maxError === Infinity) throw new Error('decimate needs ratio (0..1), triangles (target count) or max_error (units: the largest allowed distance from the source)');
      const r = decimateMesh(src, { ratio: a.ratio !== undefined ? num(a.ratio, 'ratio', { min: 0 }) : undefined, triangles: a.triangles !== undefined ? num(a.triangles, 'triangles', { min: 1 }) : undefined, maxError, featureAngle: num(a.feature_angle, 'feature_angle', { min: 0, def: 45 }), seams: a.seams !== false, attrWeight: a.attr_weight });
      const h = hausdorff(src, r.mesh);
      const out = outName(this, a, def, 'dec');
      saveBaked(this, def, out, r.mesh, { action: 'decimate', ratio: a.ratio, triangles: a.triangles, max_error: a.max_error }, source);
      return {
        model: out, triangles_in: r.source, triangles: r.triangles, ratio: r4(r.triangles / Math.max(1, r.source)),
        error_units: { bound: maxError === Infinity ? null : r4(maxError / scale), tracked: r4(r.error / scale), hausdorff: r4(h.max / scale), source_to_result: r4(h.ab / scale), result_to_source: r4(h.ba / scale) },
        constraints: r.constraints, manifold: manifoldBrief(r.mesh), ms: Math.round(performance.now() - t0), ...preview(r.mesh, a, 'tris'),
      };
    },
    /**
     * cluster_lod {name, path?, cluster_size?:128, group_size?:4, levels?:4, max_part_tris?:20000,
     * lod_screen?:{height, fov, px}, visibility?, distances?:[m, m, m] (preview)}
     */
    model_cluster_lod(a) {
      const def = getModel(this, a.name), scale = scaleOf(def), t0 = performance.now();
      const built = build(this, def), mesh = built.mesh;
      const ls = a.lod_screen ?? {};
      if (typeof ls !== 'object' || Array.isArray(ls)) throw new Error('lod_screen must be {height?, fov?, px?}');
      const screen = { height: num(ls.height, 'lod_screen.height', { min: 1, def: 720 }), fov: num(ls.fov, 'lod_screen.fov', { min: 1, def: 70 }), px: num(ls.px, 'lod_screen.px', { min: 0.01, def: 1 }) };
      if (screen.fov >= 179) throw new Error(`lod_screen.fov must be 1..179 degrees (got ${JSON.stringify(ls.fov)})`);
      const levels = Math.min(8, Math.round(num(a.levels, 'levels', { min: 1, def: 4 })));
      const maxPart = Math.max(100, Math.round(num(a.max_part_tris, 'max_part_tris', { min: 1, def: 20000 })));
      if (a.lightmap || a.thickness || a.bake_ao) throw new Error('cluster_lod does not bake lightmap / thickness / bake_ao; bake them with art_model export (profile, packing, tangents and vertex_colors work here)');
      const dag = buildClusterDAG(mesh, { clusterSize: num(a.cluster_size, 'cluster_size', { min: 1, def: 128 }), groupSize: num(a.group_size, 'group_size', { min: 1, def: 4 }), seams: a.seams });
      const lods = discreteLods(dag, { levels });
      const file = exportPath(this, { name: `${def.name}_lod` }, a); // default <name>_lod.glb: model export keeps <name>.glb
      const base = file.replace(/\.glb$/i, ''), clodFile = `${base}.clod`;
      // discrete LOD nodes: <name>_lods > <name>_LOD<i> > <name>_LOD<i>_p<k> (<= max_part_tris each)
      const meshes = [], nodes = [{ name: `${def.name}_lods`, children: [], extras: { lod_group: true } }];
      const lodLevels = lods.map((L) => {
        const parts = splitParts(dag, L.clusters, maxPart);
        const ln = { name: `${def.name}_LOD${L.level}`, children: [], extras: {} };
        nodes.push(ln); nodes[0].children.push(nodes.length - 1);
        const li = nodes.length - 1;
        const dist = L.level === 0 ? 0 : switchDistance(L.tau / scale, screen);
        parts.forEach((pc, k) => {
          const m = clustersMesh(dag, pc);
          meshes.push({ name: `${def.name}_LOD${L.level}_p${k}`, groups: [...m.groups.values()] });
          nodes.push({ name: `${def.name}_LOD${L.level}_p${k}`, mesh: meshes.length - 1, extras: { lod: L.level, part: k, triangles: m.triangles, clusters: pc.length }, ...(L.level ? { lodHidden: true } : {}) });
          nodes[li].children.push(nodes.length - 1);
        });
        ln.extras = { lod: L.level, distance: r4(dist), error: L.level ? r4(L.tau / scale) : 0, triangles: L.triangles, parts: parts.length };
        return { level: L.level, triangles: L.triangles, error: L.level ? r4(L.tau / scale) : 0, distance: r4(dist), parts: parts.map((pc) => pc.reduce((s, c) => s + c.tris.length, 0)) };
      });
      nodes[0].extras.levels = lodLevels.map((l) => ({ level: l.level, distance: l.distance, triangles: l.triangles }));
      // visibility (cells / portals / pvs / occluders) in the same sidecar
      let vis = null;
      if (a.visibility) {
        const v = visibilityOf(this, def, built, mesh, a, scale);
        vis = v.vis;
        if (v.cells.length) vis.cluster_cell = dag.clusters.map((c) => cellIndexOf(v.cells, c.bounds));
      }
      const clod = writeClod(dag, { scale, extra: { screen, lods: lodLevels, glb: path.basename(file), ...(vis ? { visibility: vis } : {}) } });
      // materials v2 (glass / neon / paint extensions, packing, tangents, vertex colours): same stage as model export
      const v2a = {}; for (const k of ['profile', 'packing', 'tangents', 'vertex_colors', 'uv2', 'uv3']) if (a[k] !== undefined) v2a[k] = a[k];
      const v2 = exportV2(def, built, v2a, { meshes, nodes, ext: null, scale, file, info: null });
      const { glb, stats } = writeGLB({ meshes: v2 ? v2.meshes : meshes, nodes }, { scale, name: def.name, ...(isSmooth(def) ? { sampling: 'smooth' } : {}), extras: { cluster_lod: { file: path.basename(clodFile), format: 'agent-art cluster LOD v1 (docs/meshproc/README.md)', clusters: dag.clusters.length, levels: dag.stats.levels } }, ...(v2 ? { ...v2.glbOpts, v2: v2.v2 } : {}) });
      if (v2) finishV2(v2, glb, stats);
      fs.writeFileSync(file, glb);
      if (v2) for (const [f, buf] of v2.side) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); }
      fs.writeFileSync(clodFile, clod);
      const meta = {
        name: def.name, file: path.basename(file), clod: path.basename(clodFile), generator: 'agent-art', px_per_unit: scale,
        cluster_lod: { ...dag.stats, root_error: r4(dag.stats.root_error_px / scale), bytes: clod.length },
        lods: { levels: lodLevels, screen, max_part_tris: maxPart, note: 'Discrete LODs cut from the cluster DAG (uniform error). Roblox: one MeshPart per <name>_LOD<i>_p<k> node (<= max_part_tris). three.js: THREE.LOD with each <name>_LOD<i> at extras.distance, or stream the .clod with clodselect.js.' },
        ...(vis ? { visibility: { cells: vis.cells?.length ?? 0, portals: vis.portals?.length ?? 0, occluders: vis.occluders?.boxes.length ?? 0 } } : {}),
        ...(v2 ? v2.meta : {}),
      };
      fs.writeFileSync(`${base}.meta.json`, JSON.stringify(meta, null, 2));
      const res = { file, clod: clodFile, meta: `${base}.meta.json`, bytes: { glb: glb.length, clod: clod.length }, clusters: dag.stats, lods: lodLevels, glb_triangles: stats.triangles, ...(vis ? { visibility: meta.visibility } : {}), ...(v2 ? v2.result : {}), ms: Math.round(performance.now() - t0) };
      // preview: clusters colour-coded at three camera distances (+ culling stats)
      if (a.preview || a.distances) {
        const h = parseClod(clod);
        const b = mesh.bounds(), ctr = b.min.map((v, k) => (v + b.max[k]) / 2 / scale), R = Math.hypot(...b.max.map((v, k) => v - b.min[k])) / 2 / scale;
        const ds = (a.distances || [R * 1.2, R * 6, R * 30]).map(Number);
        const dir = [0.62, 0.36, 0.7], dl = Math.hypot(...dir);
        const panels = [], sel = [];
        for (const d of ds) {
          const pos = ctr.map((v, k) => v + (dir[k] / dl) * d);
          const cam = { position: pos, fov: screen.fov, height: screen.height, planes: lookAtPlanes({ position: pos, target: ctr, fov: screen.fov, aspect: 16 / 9, near: 0.05, far: d + R * 4 }) };
          const s = selectClusters(h, cam, { pixelError: screen.px });
          const m = clustersMesh(dag, s.clusters.map((i) => dag.clusters[i]), { colorTex: idTex });
          const fit = []; for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) fit.push([x, y, z]);
          const img = renderMeshViz(m, { view: 'iso', size: a.size ?? 256, wire: false, fit });
          panels.push({ img, label: `${r4(d)}u ${s.triangles}t` });
          sel.push({ distance: r4(d), triangles: s.triangles, ...s.stats });
        }
        const sheet = packImages(panels, { labels: true, checker: false, columns: panels.length });
        res.image = encodePNG(sheet.width, sheet.height, sheet.data);
        res.selection = sel;
      }
      return res;
    },
    /** visibility {name, path?, cells?:[{name, min, max}] (units), step?, depth?, occluder?:{voxel?, max_boxes?} | false} */
    /**
     * compare {name, blueprint? (object | .json path; default the model's own), image? (PNG path, or {side|top|front:
     * path}), views?, size?, path? (overlay PNG)}: the model's orthographic silhouette per view against the drawing
     * (or the auto-fitted image): IoU, the regions that differ in metres, an overlay image.
     */
    model_compare(a) {
      // Y2: compare {refs:"all"|[ids]} = every reference beside the model from its view (src/refops.js)
      if (a.refs !== undefined && a.refs !== null && a.refs !== false) return this.run('model_refs', { name: a.name, compare: a.refs, size: a.size, path: a.path, hide: a.hide, only: a.only, bg: a.bg, tol: a.tol, inner: a.inner, level: a.level, history: a.history });
      const def0 = getModel(this, a.name), fd = filterDef(def0, { hide: a.hide, only: a.only }, 'compare'), def = fd ? fd.def : def0, built = a.pose !== undefined && api.posed ? api.posed(this, def, a.pose) : build(this, def), k = unitsPerMetre(def); // O2: pose = compare a skinned figure in a stored pose
      const shift = built.shift || [0, 0, 0];
      const refBp = a.blueprint ?? def.blueprint ?? (def.parts || []).find((p) => p && p.blueprint !== undefined)?.blueprint;
      const images = a.image === undefined ? null : typeof a.image === 'string' ? { [(Array.isArray(a.views) && a.views[0]) || 'side']: a.image } : a.image;
      const T3 = a.edges === false ? null : meshTris3(built.mesh, k, shift), S3 = T3 ? featureSegs(T3, Number(a.edge_angle ?? 30)) : null;
      if (a.perspective) { const T = T3 ?? meshTris3(built.mesh, k, shift); return comparePerspective(this, def, a, T, S3 ?? featureSegs(T), exportPath, shift, k); }
      if (!images && refBp === undefined) throw new Error('compare needs blueprint (the object or its .json path; a model with build_hull parts uses theirs) or image (a PNG path, with views:["side"|"top"|"front"])');
      const bp = images ? null : loadBlueprint(refBp);
      // T1: built rooms and buildings against their drawing (plan + every wall; src/arch/drawcheck.js)
      if (bp && Array.isArray(a.views) && a.views.some((v) => ARCH_VIEWS.includes(v))) return compareArch(this, def, built, k, bp, a, exportPath);
      // P1: a place plan is compared as a height map from above (src/place/ops.js)
      if (bp && bp.plan && (Array.isArray(a.views) ? a.views.includes('plan') : !bp.views)) return comparePlace(this, def, built, k, bp, a, exportPath);
      // DS1: views:["sheet:<id>"] = the model from a design-sheet view's camera against its painted concept (and image underlay)
      if (bp && Array.isArray(a.views) && a.views.some((v) => typeof v === 'string' && v.startsWith('sheet:'))) {
        const ids = a.views.filter((v) => typeof v === 'string' && v.startsWith('sheet:')).map((v) => v.slice(6));
        const r = compareSheet(bp, T3 ?? meshTris3(built.mesh, k, shift), ids, { size: a.size, images: underlays(this, bp.sheet ?? {}) });
        const png = encodePNG(r.image.width, r.image.height, r.image.data);
        const file = exportPath(this, def, { path: a.path ?? `${def.name}.compare.png` }, '.png');
        fs.writeFileSync(file, png);
        const worst = r.views.reduce((m, x) => (x.iou + x.tone < m.iou + m.tone ? x : m));
        return { model: def.name, against: 'design sheet', views: r.views, overlay: file, legend: 'per view: painted concept | model from the same camera | overlay (grey both, blue painted only, red model only; edges white both, yellow model only, cyan paint only)', image: png, next: `${worst.view}: ${worst.hint}` };
      }
      const views = Array.isArray(a.views) && a.views.length ? a.views : images ? Object.keys(images) : CMP_VIEWS.filter((v) => bp.views && bp.views[v]);
      // X1: against a drawing, only the parts built from it count; the others are listed apart (not "model extra")
      const split = !images && a.all !== true ? drawingSplit(expandDef(def).parts) : null;
      const cmpMesh = split && split.other.length ? subMesh(built.mesh, split.keep) : built.mesh;
      const T3d = split && split.other.length && T3 ? meshTris3(cmpMesh, k, shift) : T3, S3d = T3d === T3 ? S3 : featureSegs(T3d, Number(a.edge_angle ?? 30));
      const size = Math.max(64, Math.min(1024, Math.round(Number(a.size ?? 480)) || 480));
      const res = [];
      let bpx = null;
      for (const v of views) {
        if (!CMP_VIEWS.includes(v)) throw new Error(`compare views are side, top and front; got ${JSON.stringify(v)}`);
        let ref;
        if (images) {
          const file = images[v];
          if (typeof file !== 'string') throw new Error(`compare image: no image for the ${v} view (image:{${v}:"<png path>"})`);
          const fp = this.resolvePath ? this.resolvePath(file, this.exportDir) : path.resolve(file);
          ref = { image: loadImage(this, fp) }; // FM1: PNG or baseline JPEG
        } else ref = { bp: bpx ?? (bpx = expandStamps(bp).bp) }; // X1: stamps are paths too (they used to fail as "side undefined")
        if (images && a.fit === 'box') ref.fit = 'box';
        const r = compareView(v, projectMesh(cmpMesh, v, k, shift), ref, { size });
        // V3d: inner-edge agreement (model creases vs the drawn lines / the photo's strong edges), painted on the overlay
        if (r.img && T3d) {
          const e = orthoEdgeScore(v, T3d, S3d, r._frame, r._A, r._B, ref);
          r.edges = { f1: e.f1, precision: e.precision, recall: e.recall, model_px: e.model_px, ref_px: e.ref_px, hint: edgeHint(e) };
          paintEdges(r.img, e.ME, e.RE, r._frame.W, r._frame.H);
        }
        res.push(r);
      }
      const done = res.filter((r) => r.img);
      if (!done.length) throw new Error(`compare: nothing to compare (${res.map((r) => r.skipped).join('; ')})`);
      const sheet = cmpRow(done.map((r) => r.img));
      const png = encodePNG(sheet.width, sheet.height, sheet.data);
      const file = exportPath(this, def, { path: a.path ?? `${def.name}.compare.png` }, '.png');
      fs.writeFileSync(file, png);
      const worst = done.reduce((m, r) => (r.iou < m.iou ? r : m));
      return {
        model: def.name, against: images ? 'image' : 'blueprint',
        views: res.map(({ img, _frame, _A, _B, ...r }) => r),
        ...(split && split.other.length ? { not_in_drawing: { parts: split.other.length, ids: split.other.slice(0, 8), note: 'parts the drawing does not describe (room and place parts, hand-made parts) are left out of the IoU; all:true compares everything; rooms: compare {views:["rooms"]}' } } : {}),
        overlay: file, legend: 'grey = both, red = model only (extra), blue = drawing only (missing); a 1 m grid when it fits; inner edges: white = both, yellow = model only, cyan = reference only',
        image: png,
        next: worst.iou >= 0.95 ? 'every view matches (IoU >= 0.95): judge the detail by eye (preview)' : `fix the ${worst.view} view first (IoU ${worst.iou}): the regions list says where the model is extra or missing`,
      };
    },
    model_visibility(a) {
      const def = getModel(this, a.name), scale = scaleOf(def), t0 = performance.now();
      const built = build(this, def);
      const { vis, cells } = visibilityOf(this, def, built, built.mesh, { ...a, visibility: { occluder: a.occluder, pvs: a.pvs, depth: a.depth, step: a.step } }, scale);
      if (!cells.length) vis.cells_note = 'no cells: pass cells:[{name, min, max}] (units), set the model cull:{rooms}, or tag parts room:"<name>"';
      const file = exportPath(this, def, a, '.vis.json');
      fs.writeFileSync(file, JSON.stringify(vis, null, 2));
      return { file, cells: vis.cells?.length ?? 0, portals: vis.portals ?? [], pvs: vis.pvs ?? {}, occluders: vis.occluders?.boxes.length ?? 0, ms: Math.round(performance.now() - t0) };
    },
  };
}

/** Occluder boxes as a mesh (for previews). */
export const occluderMesh = (boxes, tex) => meshFromTris(boxTris(boxes).map((p) => ({ p, g: 0, f: { mat: 'occluder' } })), [{ tex }]);
export { uniformCut };

/** V3d: paint inner edges on a compare overlay: white = both, yellow = model only, cyan = reference only. */
function paintEdges(img, ME, RE, W, H) {
  const dA = dilate(ME, W, H, 2), dB = dilate(RE, W, H, 2);
  for (let q = 0; q < W * H; q++) {
    if (ME[q]) img.data.set(dB[q] ? [255, 255, 255, 255] : [250, 210, 60, 255], q * 4);
    else if (RE[q] && !dA[q]) img.data.set([60, 230, 230, 255], q * 4);
  }
}
/**
 * V3d: compare {name, image:"photo.png", perspective:true, fov?, yaw?, pitch?, size?, path?}: fit a perspective camera so
 * the model's silhouette overlays the photo; IoU, inner-edge agreement, regions that differ (fractions of the image).
 */
/**
 * X1: the object's pixels of a photo, from the from_image options: box:[x0,y0,x1,y1] / seed:[x,y] / tolerance / edge
 * (the backdrop modelled as a smooth colour field, src/model/bptrace.js), or backdrop:"#rrggbb" (+ tolerance), or
 * select:"dark"|"light" (+ threshold, luma 0..255). -> {img: the photo with alpha 0 off the object, info} | null (no option given)
 */
function isolateObject(img, a) {
  const { width: W, height: H, data } = img, M = new Uint8Array(W * H);
  let method;
  if (a.box !== undefined || a.seed !== undefined || a.edge !== undefined || (a.tolerance !== undefined && a.backdrop === undefined)) {
    M.set(segmentObject(img, { box: a.box, seed: a.seed, tolerance: a.tolerance ?? 30, edge: a.edge ?? 60 }).mask); method = 'box / seed (backdrop colour field)';
  } else if (a.backdrop !== undefined) {
    if (typeof a.backdrop !== 'string' || !/^#[0-9a-f]{6}$/i.test(a.backdrop)) throw new Error('compare backdrop must be "#rrggbb" (the photo\'s background colour); or give box / seed');
    const b = [1, 3, 5].map((i) => parseInt(a.backdrop.slice(i, i + 2), 16)), tol = Number(a.tolerance ?? 60);
    for (let q = 0; q < W * H; q++) M[q] = Math.abs(data[q * 4] - b[0]) + Math.abs(data[q * 4 + 1] - b[1]) + Math.abs(data[q * 4 + 2] - b[2]) > tol ? 1 : 0;
    method = `colour distance from ${a.backdrop} > ${tol}`;
  } else if (a.select === 'dark' || a.select === 'light') {
    const th = Number(a.threshold ?? 100);
    for (let q = 0; q < W * H; q++) { const L = 0.299 * data[q * 4] + 0.587 * data[q * 4 + 1] + 0.114 * data[q * 4 + 2]; M[q] = (a.select === 'dark' ? L < th : L > th) ? 1 : 0; }
    method = `${a.select} pixels (luma threshold ${th})`;
  } else return null;
  let n = 0;
  const out = { width: W, height: H, data: new Uint8ClampedArray(data) };
  for (let q = 0; q < W * H; q++) { out.data[q * 4 + 3] = M[q] ? 255 : 0; n += M[q]; }
  if (n < 16) throw new Error(`compare: the mask (${method}) holds no object; widen the box, move the seed or change tolerance`);
  return { img: out, info: { method, object_pct: +((100 * n) / (W * H)).toFixed(1) } };
}
function comparePerspective(engine, def, a, T3, S3, exportPath, shift = [0, 0, 0], k = 1) {
  if (typeof a.image !== 'string') throw new Error('compare perspective:true needs image:"<png path>" (or a .jpg: one perspective photo or render of the object)');
  const img0 = loadImage(engine, a.image);
  // X1: isolate the object in a photo (the from_image options); the fit then sees a transparent backdrop
  const iso = isolateObject(img0, a), img = iso ? iso.img : img0;
  // FM1: mask (an image: light = the object) and roi [x0, y0, x1, y1] (fractions) keep floors and backdrops out of the fit
  let mask = null;
  if (a.mask !== undefined) {
    const m = loadImage(engine, a.mask);
    if (m.width !== img.width || m.height !== img.height) throw new Error(`compare mask must have the image's size (${img.width} x ${img.height}); got ${m.width} x ${m.height}`);
    mask = new Uint8Array(m.width * m.height);
    for (let q = 0; q < mask.length; q++) mask[q] = m.data[q * 4] + m.data[q * 4 + 1] + m.data[q * 4 + 2] > 384 ? 1 : 0;
    if (iso) for (let q = 0; q < mask.length; q++) if (!img.data[q * 4 + 3]) mask[q] = 0;   // INT4: a mask and an isolation option both apply
  }
  if (a.roi !== undefined && !(Array.isArray(a.roi) && a.roi.length === 4 && a.roi.every((v) => Number(v) >= 0 && Number(v) <= 1))) throw new Error('compare roi must be [x0, y0, x1, y1] fractions of the image (0..1, from its top left)');
  let r;
  if (Array.isArray(a.pairs)) {
    // FM1: marked correspondences {image:[u,v] px, world:[x,y,z] m}: a direct camera solve (no silhouette needed)
    const fit = fitPairs(a.pairs.map((p, i) => { if (!Array.isArray(p?.image) || !Array.isArray(p?.world)) throw new Error(`compare pairs[${i}] must be {image:[u,v] pixels, world:[x,y,z] metres}`); return { image: p.image.map(Number), world: p.world.map(Number) }; }), img.width, img.height, null, { fov: a.fov });
    const cam = camOf(fit.camera), ov = overlayImage(img0, cam, T3, { masses: [], P: new Map() }, { labels: false, wire: false, size: 640, roi: a.roi });
    r = { camera: { ...fit.camera, distance_m: +Math.hypot(...fit.camera.pos.map((v, i) => v - fit.camera.look[i])).toFixed(3) }, confidence: fit.confidence, rms_px: fit.rms_px, errors_px: fit.errors_px, ...(fit.note ? { confidence_note: fit.note } : {}), img: ov.img, edges: ov.diff, regions: [], iou: null, ms: 0 };
  } else {
    r = perspectiveFit(T3, S3, img, { fov: a.fov, yaw: a.yaw, pitch: a.pitch, size: a.size, edge_weight: a.edge_weight, overlay: a.overlay, roi: a.roi, mask, hint_tol: a.hint_tol });
    if (r.skipped) throw new Error(`compare perspective: ${r.skipped}`);
  }
  const png = encodePNG(r.img.width, r.img.height, r.img.data);
  const file = exportPath(engine, def, { path: a.path ?? `${def.name}.compare.png` }, '.png');
  fs.writeFileSync(file, png);
  // a placed camera preview reproduces exactly: model coordinates (the build's origin shift added), vertical fov, offset, up
  const sh = shift.map((v) => v / k), c = r.camera;
  const zd = c.pos.map((v, i) => v - c.look[i]), zl = Math.hypot(...zd) || 1;
  const view = { pos: c.pos.map((v, i) => +(v + sh[i]).toFixed(4)), look: c.look.map((v, i) => +(v + sh[i]).toFixed(4)), up: c.up, fov: c.fov, offset: c.offset,
    // the earlier angle form stays readable (yaw / pitch about the look point; a placed camera reads pos / look)
    yaw: +(((Math.atan2(zd[0], zd[2]) * 180) / Math.PI + 360) % 360).toFixed(2), pitch: +((Math.asin(zd[1] / zl) * 180) / Math.PI).toFixed(2), perspective: true };
  const sc = Math.min(1, 1024 / Math.max(img.width, img.height)), size = [Math.round(img.width * sc), Math.round(img.height * sc)];
  const low = r.confidence === 'low';
  return {
    model: def.name, against: Array.isArray(a.pairs) ? 'image (camera from marked pairs)' : 'image (perspective camera fit)', confidence: r.confidence, ...(r.confidence_note ? { confidence_note: r.confidence_note } : {}),
    camera: c, ...(r.rms_px !== undefined ? { rms_px: r.rms_px, errors_px: r.errors_px } : {}), ...(r.iou !== null ? { iou: r.iou } : {}), edges: r.edges, regions: r.regions,
    overlay: file, legend: 'photo dimmed; red = model only, blue = photo only; inner edges: white = both, yellow = model only, cyan = photo only; regions x / y = fractions of the image from its top left',
    preview_view: view, preview_size: size, ms: r.ms, image: png, ...(r.overlay_px ? { overlay_px: r.overlay_px } : {}), ...(iso ? { mask: iso.info } : {}),
    next: low ? `low confidence (${r.confidence_note || 'see the overlay'}): do not trust this camera; mark 6+ pairs {image:[u,v], world:[x,y,z]} (compare pairs) or pass yaw / pitch / fov / roi` : r.iou !== null && r.iou < 0.9 ? `IoU ${r.iou}: fix the largest region first; render this exact camera with preview {views:[preview_view], size:${JSON.stringify(size)}}` : `render this exact camera with preview {name, views:[preview_view], size:${JSON.stringify(size)}}; ${r.edges && r.edges.hint ? r.edges.hint : ''}`,
  };
}