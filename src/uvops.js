// art_model unwrap: one cohesive UV atlas canvas (<model>_uv) for the whole model. Layout (uvunwrap),
// bakes (uvbake), cohesion check (uvcheck), canvas I/O with paint preservation, projection painting
// from an orthographic view, and the build() hook that swaps the unwrapped faces onto the atlas.
import { Doc, Layer } from './doc.js';
import { normUnwrap, storedUnwrap, layoutOf, texelMap, regroup, facetsOf, buildCharts, fitFixes, UNWRAP_LIMITS, geoKey, dilate, fnv } from './uvunwrap.js';
import { bakeBase, bakeMasks, bakeCourses, cohesionPalette, composeCohesion, guideImage } from './uvbake.js';
import { cohesionCheck, partLabel, texturedParts } from './uvcheck.js';
import { renderViews, makeCamera, renderCamera, resolveView } from './raster3d.js';
import { packImages } from './sheet.js';
import { encodePNG } from './png.js';
import { bvhOf } from './bake.js';
import { blendOver } from './color.js';
import { isSmooth, texelScale, unwrapLengths, UNITS_PER_METRE } from './model/style.js';
import { allPlants } from './plants/plants.js';

const LAYERS = ['base', 'cohesion', 'paint', 'emissive', 'metal', 'rough', 'height', 'masks', 'guide'];
const HIDDEN = new Set(['metal', 'rough', 'height', 'masks', 'guide']);
const groupsOf = (mesh) => [...mesh.groups.values()].filter((g) => g.idx.length);

/** Pattern-space anchor of a build: origin shift + uv_origin (the world-UV lattice origin). */
export function anchorOf(def, built) {
  // smooth: grid / uv_origin of the internal definition (internal units, 1/32 m), which the build carries
  if (isSmooth(def) && built.def) def = built.def;
  const grid = Number(def.grid ?? 32), uo = def.uv_origin ?? [grid / 2, 0, grid / 2];
  return [0, 1, 2].map((k) => Number(uo[k] ?? 0) + (built.shift?.[k] ?? 0));
}
/**
 * normUnwrap plus units: smooth models take texel as a factor of the model's texel_density
 * (1 = texel_density px per metre, 2 = half), so the atlas texel is 32 / texel_density model units.
 * Their world lengths are metres (max_island, cohesion ao.distance, contact.width, grime.height /
 * noise, overlays[].noise, courses h / len / joint), converted to internal units before the checks;
 * pad and edges.width are atlas texels, max_size atlas px.
 */
export function unwrapOpts(def, spec) {
  if (!isSmooth(def)) return normUnwrap(spec);
  let o;
  try { o = normUnwrap(unwrapToInternal(spec)); } catch (e) { throw new Error(metreMessage(e.message)); }
  o.texel_factor = o.texel; // as typed (messages)
  o.texel /= texelScale(def); // model units (1/32 m) per atlas texel
  return o;
}
/** A range error of a converted length (internal units) restated in metres; other messages unchanged. */
const METRE_NAMES = ['max_island', 'courses.h', 'courses.len', 'courses.joint', 'overlay noise'];
function metreMessage(msg) {
  const m = msg.match(/^unwrap: (.+?) must be (an integer )?(-?[\d.e+-]+)\.\.(-?[\d.e+-]+) \(got (.+)\)$/);
  if (!m || !METRE_NAMES.includes(m[1])) return msg;
  const k = UNITS_PER_METRE, got = Number(m[5]);
  return `unwrap: ${m[1]} must be ${+(Number(m[3]) / k).toFixed(5)}..${+(Number(m[4]) / k).toFixed(5)} m in style smooth (got ${Number.isFinite(got) ? `${+(got / k).toFixed(5)} m` : m[5]})`;
}
/** Smooth unwrap spec (metres) -> internal units: style.js unwrapLengths (the same table the style switch uses). */
const unwrapToInternal = (spec) => unwrapLengths(spec, UNITS_PER_METRE);
/** Part index set from a list of indices / names (unknown names throw). */
function partSet(def, list, what) {
  if (!list) return null;
  const s = new Set();
  for (const k of list) {
    if (Number.isInteger(k)) { s.add(k); continue; }
    const i = (def.parts || []).findIndex((p) => p && (p.name === k || p.id === k));
    if (i < 0) throw new Error(`unwrap ${what}: no part ${JSON.stringify(k)}`);
    s.add(i);
  }
  return s;
}
/** Which faces go into the atlas (and why the others stay on their own material). */
function includer(def, o) {
  const only = partSet(def, o.parts, 'parts'), ex = partSet(def, o.exclude, 'exclude');
  const why = (g, f) => {
    if (g.overlay) return 'overlay';
    if (g.tex.material) return g.tex.material.glass ? 'glass' : g.tex.material.blend ? 'opacity' : 'double_sided';
    if (g.tex.v2) return 'materials v2';
    if (g.tex.plant) return 'plant'; // plant parts keep their shared ramp materials (E4): never in the atlas
    if (g.tex.decal) return 'decal';
    if (g.tex.ctm || f.ctm) return 'ctm'; // connected textures change with the neighbouring pieces (runtime json)
    if ((only && !only.has(f.pi)) || (ex && ex.has(f.pi))) return 'excluded';
    return null;
  };
  const include = (g, f) => !why(g, f);
  include.why = why;
  return include;
}
/** Layout of a plain build, cached per model on the engine by geometry + options. */
function cachedLayout(engine, def, built, o) {
  const anchor = anchorOf(def, built), include = includer(def, o);
  const topo = facetsOf(built.mesh, anchor, include);
  if (!topo.facets.length) throw new Error('unwrap: no faces to unwrap (every part is excluded, glass / opacity, CTM or materials v2)');
  const geo = geoKey(topo, o) + anchor.join(',');
  engine._uv ??= new Map();
  const c = engine._uv.get(def.name);
  if (c && c.geo === geo) return { ...c.layout, facets: topo.facets, edges: topo.edges, include };
  const L = layoutOf(built.mesh, o, { anchor, include, topo });
  engine._uv.set(def.name, { geo, layout: L });
  return { ...L, include };
}
const canvasName = (def, o) => o.canvas ?? `${def.name}_uv`;
/** FNV-1a over pixel bytes (texture content). */
function bytesHash(d) {
  let h = 0x811c9dc5;
  for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}
/** Which part textures (and their pixels) the atlas was baked from: a swapped or repainted texture = stale atlas. */
const srcKey = (L) => {
  const seen = new Map();
  for (const F of L.facets) { const t = F.src.tex; if (!seen.has(t.key)) seen.set(t.key, t.data ? bytesHash(t.data) : ''); }
  return fnv(L.facets.map((F) => F.src.tex.key).join('|') + [...seen].map(([k, h]) => `${k}=${h}`).join(';'));
};

/**
 * The unwrap art_model create stores on a new model (unwrap:false opts out). The values are written
 * out, so a later change of the defaults never alters a saved model. Courses stay off: a brick
 * texture already draws its joints.
 */
export const defaultUnwrap = () => ({ cohesion: { ao: { strength: 1 }, contact: { strength: 1 }, edges: { strength: 1, wear: 0.65 }, grime: { strength: 0.5 }, courses: false } });
/** Automatic unwrap (create / update / preview) skips models over this many atlas triangles. */
export const AUTO_UNWRAP = { triangles: 6000 };
/** Cheap size test before any layout: triangles (automatic only) and surface texels vs max_size^2. -> reason or null */
function sizeCheck(def, mesh, o, auto, built = null) {
  const include = includer(def, o);
  let tris = 0, area = 0;
  for (const g of mesh.groups.values()) {
    if (!g.faces || g.overlay) continue;
    const P = g.pos;
    for (const f of g.faces) {
      if (!include(g, f)) continue;
      for (let i = f.i; i < f.i + f.ic; i += 3) {
        const a = g.idx[i] * 3, b = g.idx[i + 1] * 3, c = g.idx[i + 2] * 3;
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
        tris++;
      }
    }
  }
  if (auto && tris > AUTO_UNWRAP.triangles) return `${tris} triangles (automatic unwrap stops at ${AUTO_UNWRAP.triangles})`;
  const texels = Math.round(area / (o.texel * o.texel));
  // smooth: o.texel is internal units (1/32 m) per atlas texel: report the density in px per metre
  const at = isSmooth(def) ? `${+(UNITS_PER_METRE / o.texel).toFixed(1)} px per metre` : `texel ${o.texel} px`;
  if (texels > o.max_size * o.max_size) return `${texels} texels do not fit ${o.max_size}x${o.max_size} at ${at}. Fix: ${sizeFixes(def, mesh, o, built, tris).join(' | ')}`;
  return null;
}
/**
 * What to do about a model that does not fit the atlas, each fix checked by packing the real charts with it
 * (uvunwrap.js fitFixes). A mesh over the layout's facet limit is not laid out here: only unwrap:false is offered.
 */
function sizeFixes(def, mesh, o, built, tris) {
  if (tris <= UNWRAP_LIMITS.facets) {
    try {
      const topo = facetsOf(mesh, built ? anchorOf(def, built) : [0, 0, 0], includer(def, o));
      if (topo.facets.length) return fitFixes(buildCharts(topo, o).charts, { ...o, label: (pi) => partLabel(def, pi) });
    } catch { /* fall through to the one fix that needs no layout */ }
  }
  return ['unwrap:false (per-part textures, tiled at the model density)'];
}
/** Layout failures per model def (a def is replaced on every save): builds do not retry a failed layout. */
const failed = new WeakMap();

/** Merge an action's unwrap spec over the stored one (action keys never stored). */
function mergedSpec(def, a) {
  const stored = def.unwrap && typeof def.unwrap === 'object' ? def.unwrap : {};
  if (a === undefined || a === null || a === true) return { ...stored };
  if (typeof a !== 'object' || Array.isArray(a)) return a; // normUnwrap reports it
  return { ...stored, ...a };
}

/**
 * build() hook: swap the unwrapped faces onto the atlas canvas when it matches the geometry.
 * Missing or stale atlas: the model keeps its per-part textures and built.unwrap says why.
 */
export function applyUnwrap(engine, def, built, { isSkinned } = {}) {
  if (!def.unwrap || (isSkinned && isSkinned(def)) || def.morphs) return;
  let o;
  try { o = unwrapOpts(def, def.unwrap); } catch (e) { built.unwrap = { error: e.message }; return; }
  const name = canvasName(def, o), doc = engine.docs.get(name);
  if (!doc || !doc.meta?.uv) { built.unwrap = { missing: true, canvas: name }; return; }
  let L;
  const known = failed.get(def);
  if (known) { built.unwrap = { error: known, canvas: name }; return; }
  try {
    const big = sizeCheck(def, built.mesh, o, false, built);
    if (big) throw new Error(`unwrap: ${big}`);
    L = cachedLayout(engine, def, built, o);
  } catch (e) { failed.set(def, e.message); built.unwrap = { error: e.message, canvas: name }; return; }
  if (doc.meta.uv.hash !== L.hash || doc.width !== L.W || doc.height !== L.H) { built.unwrap = { stale: true, canvas: name }; return; }
  if (doc.meta.uv.src && doc.meta.uv.src !== srcKey(L)) { built.unwrap = { stale: true, canvas: name, textures: true }; return; }
  const tex = built.tex({ canvas: name });
  regroup(built.mesh, L, tex);
  built.unwrap = { canvas: name, size: [L.W, L.H], texel: L.texel, islands: L.charts.length, hash: L.hash, fill: L.fill, baked: doc.meta.uv.baked || {} };
}

/**
 * Would art_model unwrap {name} (default options, no triangle limit: that one is for the automatic unwrap) lay the
 * model out? Tried in memory on the built mesh: the size test, then the real layout. Nothing is stored.
 */
function unwrapCallWorks(def, built) {
  try {
    const o = unwrapOpts(def, {});
    if (sizeCheck(def, built.mesh, o, false, built)) return false;
    const anchor = anchorOf(def, built), include = includer(def, o), topo = facetsOf(built.mesh, anchor, include);
    if (!topo.facets.length || topo.facets.length > UNWRAP_LIMITS.facets) return false;
    layoutOf(built.mesh, o, { anchor, include, topo });
    return true;
  } catch { return false; }
}

/** Short unwrap / cohesion fields for summary() (create / update / info replies). */
export function unwrapSummary(def, built) {
  const out = {};
  const u = built.unwrap;
  // a model stored with unwrap:false whose build still reports a missing atlas (the automatic unwrap was skipped: over
  // the automatic triangle limit, say): the advice art_model unwrap {name} is given when that call works (tried in memory)
  const advise = !def.unwrap && u && u.missing ? unwrapCallWorks(def, built) : false;
  if ((def.unwrap || advise) && u) {
    out.unwrap = u.canvas && !u.stale && !u.missing && !u.error ? { canvas: u.canvas, size: u.size, texel_px: u.texel, ...(isSmooth(def) ? { px_per_metre: +(UNITS_PER_METRE / u.texel).toFixed(1) } : {}), islands: u.islands, fill: u.fill, hash: u.hash } : { canvas: u.canvas, ...(u.stale ? { stale: true } : {}), ...(u.missing ? { missing: true } : {}), ...(u.error ? { error: u.error } : {}) };
  }
  if ((def.unwrap || advise) && u && (u.stale || u.missing)) { out.cohesion = `atlas ${u.canvas} is ${u.stale ? `stale${u.textures ? ' (part textures changed)' : ''}` : 'missing'}: art_model unwrap {name:"${def.name}"}`; return out; }
  if (texturedParts(built).size < 2 || allPlants(def)) return out; // plants share ramp textures by design
  const r = cohesionCheck(def, built, { anchor: anchorOf(def, built), full: false });
  if (!r.pass) out.cohesion = `detached look: ${r.issues.filter((x) => x.level === 'error').map((x) => x.id).join(', ')}; art_model unwrap {name:"${def.name}"} bakes one cohesive texture (check: unwrap:{do:"check"})`;
  return out;
}

// ---------- canvas I/O ----------
function layerOf(doc, name) { return doc.layers.find((l) => l.name === name) || null; }
/** Find or insert a layer at its canonical place (hidden data layers stay hidden). */
function ensureLayer(doc, name) {
  let l = layerOf(doc, name);
  if (l) return l;
  l = new Layer(name, doc.width, doc.height);
  if (HIDDEN.has(name)) l.visible = false;
  const rank = LAYERS.indexOf(name);
  let at = doc.layers.length;
  for (let i = 0; i < doc.layers.length; i++) { const r = LAYERS.indexOf(doc.layers[i].name); if (r > rank) { at = i; break; } }
  doc.layers.splice(at, 0, l);
  if (doc.active >= at) doc.active++;
  return l;
}
const setLayer = (doc, name, data) => { const l = ensureLayer(doc, name); l.data.set(data); return l; };
const clearLayer = (doc, name) => { const l = layerOf(doc, name); if (l) l.data.fill(0); };
const islandTable = (def, L) => L.charts.slice(0, 4096).map((c) => ({ id: c.id, key: c.key, rect: c.rect, part: partLabel(def, c.pi), pi: c.pi ?? null, role: c.role, facets: c.facets.length, ring: !!c.ring, area: Math.round(c.area) }));

/** Copy a rect of one RGBA buffer into another (same size rect). */
function blit(src, SW, sr, dst, DW, dr) {
  for (let y = 0; y < sr[3]; y++) dst.set(src.subarray(((sr[1] + y) * SW + sr[0]) * 4, ((sr[1] + y) * SW + sr[0] + sr[2]) * 4), ((dr[1] + y) * DW + dr[0]) * 4);
}
const rectPainted = (data, W, r) => { for (let y = r[1]; y < r[1] + r[3]; y++) for (let x = r[0]; x < r[0] + r[2]; x++) if (data[(y * W + x) * 4 + 3]) return true; return false; };

/**
 * Create the atlas canvas, or move an existing one to a new layout: paint (and the other layers)
 * of every island whose key still exists is copied to its new rect; painted islands that no longer
 * exist need overwrite:true. -> {doc, created, migrated}
 */
function prepareCanvas(engine, def, L, o, source) {
  const name = canvasName(def, o);
  let doc = engine.docs.get(name);
  const meta = () => ({ model: def.name, v: 1, hash: L.hash, size: [L.W, L.H], texel: L.texel, pad: L.pad, method: L.method, anchor: L.anchor.map((v) => +v.toFixed(4)), islands: islandTable(def, L) });
  if (!doc) {
    doc = new Doc({ name, width: L.W, height: L.H });
    doc.layers[0].name = 'base';
    for (const n of ['cohesion', 'paint', 'masks', 'guide']) ensureLayer(doc, n);
    doc.active = doc.layers.findIndex((l) => l.name === 'paint');
    if (def.project) doc.project = def.project;
    doc.meta = { uv: { ...meta(), baked: {} }, build: false };
    engine.attach(doc);
    return { doc, created: true, migrated: 0 };
  }
  if (!doc.meta?.uv && !o.overwrite) throw new Error(`unwrap: canvas "${name}" exists and is not an atlas (overwrite:true replaces it, or unwrap:{canvas:"<other>"})`);
  doc.checkpoint('unwrap layout');
  const old = doc.meta?.uv;
  if (old && old.hash === L.hash && doc.width === L.W && doc.height === L.H) { doc.meta = { ...doc.meta, uv: { ...old, ...meta(), baked: old.baked || {} }, build: false }; return { doc, created: false, migrated: 0 }; }
  // layout changed: carry islands that still exist (same key and size) to their new rects
  const oldIs = old ? old.islands || [] : [];
  const byKey = new Map(oldIs.map((i) => [i.key, i]));
  const paintL = layerOf(doc, 'paint');
  const matched = new Set();
  for (const c of L.charts) { const oi = byKey.get(c.key); if (oi && oi.rect[2] === c.rect[2] && oi.rect[3] === c.rect[3]) matched.add(oi.id); }
  const lost = paintL ? oldIs.filter((i) => !matched.has(i.id) && i.rect[0] + i.rect[2] <= doc.width && i.rect[1] + i.rect[3] <= doc.height && rectPainted(paintL.data, doc.width, i.rect)) : [];
  if (lost.length && !o.overwrite) throw new Error(`unwrap: the model changed; ${lost.length} painted islands (${[...new Set(lost.map((i) => i.part))].join(', ')}) no longer exist. overwrite:true drops their paint (the rest is kept)`);
  const OW = doc.width, OH = doc.height, prev = doc.layers.map((l) => ({ name: l.name, data: l.data }));
  doc.width = L.W; doc.height = L.H;
  let migrated = 0;
  for (const l of doc.layers) {
    const src = prev.find((p) => p.name === l.name).data;
    l.data = new Uint8ClampedArray(L.W * L.H * 4);
    if (!old || l.name === 'base' || l.name === 'guide' || l.name === 'masks') continue; // re-baked
    for (const c of L.charts) {
      const oi = byKey.get(c.key);
      if (!oi || !matched.has(oi.id)) continue;
      const pr = c.rect, or = oi.rect;
      if (or[0] - L.pad < 0 || or[1] - L.pad < 0 || or[0] + or[2] + L.pad > OW || or[1] + or[3] + L.pad > OH) { blit(src, OW, or, l.data, L.W, pr); continue; }
      blit(src, OW, [or[0] - L.pad, or[1] - L.pad, or[2] + 2 * L.pad, or[3] + 2 * L.pad], l.data, L.W, [pr[0] - L.pad, pr[1] - L.pad, pr[2] + 2 * L.pad, pr[3] + 2 * L.pad]);
      if (l.name === 'paint' && rectPainted(src, OW, or)) migrated++;
    }
  }
  doc.meta = { ...(doc.meta || {}), uv: { ...meta(), baked: {} }, build: false };
  return { doc, created: false, migrated, relaid: true };
}

// ---------- bake steps ----------
function stepBake(engine, def, L, M, o, doc, built) {
  const top = o.bake.top ? built.tex(o.bake.top) : null;
  const r = bakeBase(L, M, { ...o.bake, top, ...(isSmooth(def) ? { smooth: true, ts: texelScale(def) } : {}) });
  setLayer(doc, 'base', r.color);
  for (const k of ['emissive', 'metal', 'rough', 'height']) { if (r[k]) setLayer(doc, k, r[k]); else if (layerOf(doc, k) && layerOf(doc, k).data.some((v) => v)) clearLayer(doc, k); }
  doc.meta.uv.baked = { ...(doc.meta.uv.baked || {}), base: true, ring_fit: r.ring_fit, pattern_seams: r.pattern_seams };
  doc.meta.uv.src = srcKey(L);
  return r;
}
function stepCohesion(engine, def, L, M, o, doc, built) {
  const coh = o.cohesion;
  if (!coh) {
    clearLayer(doc, 'cohesion'); clearLayer(doc, 'masks');
    doc.meta.uv.baked = { ...(doc.meta.uv.baked || {}), cohesion: false, edges: false, courses: false };
    return null;
  }
  const base = layerOf(doc, 'base').data;
  // per-node occluders only when parts can move (poses / clips): a static named-part prop bakes contact across parts
  const moves = !!(def.poses && Object.keys(def.poses).length) || !!(def.clips && Object.keys(def.clips).length);
  const masks = bakeMasks(L, M, built.mesh, { cohesion: coh, perNode: !!built.layout && moves && !coh.across_nodes, deadline: engine.deadline, clock: engine.clock });
  let courses = null, coursed = false;
  if (coh.courses) {
    const only = partSet(def, coh.courses.parts, 'courses.parts');
    courses = bakeCourses(L, M, coh.courses, { partBounds: built.partBounds, partOk: (pi) => !only || only.has(pi), seed: coh.seed });
    coursed = only ? [...only] : true;
  }
  const overlays = coh.overlays.map((x) => ({ ...x, tex: built.tex(x.texture) }));
  const extra = [];
  for (const ov of overlays) { const d = ov.tex.data; for (let p = 0; p < d.length; p += 4) if (d[p + 3] >= 128) extra.push([d[p], d[p + 1], d[p + 2]]); }
  const proj = def.project && engine.projects?.get(def.project);
  // smooth: continuous shading, no palette snap and no value bands / dither (the full smooth bake is package T3)
  const smooth = isSmooth(def);
  const palette = smooth ? [] : cohesionPalette(base, coh, { project: proj?.palette, canvas: doc.fullPalette, extra });
  const out = composeCohesion(L, M, base, masks, courses, coh, palette, { overlays, ...(smooth ? { smooth: true, ts: texelScale(def) } : {}) });
  setLayer(doc, 'cohesion', out);
  setLayer(doc, 'masks', masks.masks);
  doc.meta.uv.baked = { ...(doc.meta.uv.baked || {}), cohesion: true, edges: !!coh.edges, courses: coursed, ao_step: masks.ao_step, passes: ['ao', 'contact', 'edges', 'grime'].filter((k) => coh[k]).concat(coh.courses ? ['courses'] : [], coh.overlays.length ? ['overlays'] : []), colors: palette.length };
  return { masks, palette };
}
function stepGuide(def, L, M, doc) {
  setLayer(doc, 'guide', guideImage(L, M, { names: (def.parts || []).map((p, i) => p?.name ?? p?.type ?? i) }));
}

/** Reply image: the atlas (texture + guide), upscaled, beside game / front / side views of the unwrapped model. */
function guideSheet(engine, doc, mesh) {
  const comp = doc.composite({ exclude: ['emissive', 'height', 'metal', 'rough', 'masks', 'guide'] });
  const g = layerOf(doc, 'guide');
  if (g) for (let p = 0; p < comp.length; p += 4) if (g.data[p + 3]) { const c = blendOver([comp[p], comp[p + 1], comp[p + 2], comp[p + 3] || 255], [g.data[p], g.data[p + 1], g.data[p + 2], g.data[p + 3]]); comp.set(c, p); }
  const f = Math.max(1, Math.min(8, Math.ceil(384 / Math.max(doc.width, doc.height))));
  const W = doc.width * f, H = doc.height * f, big = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const s = (Math.floor(y / f) * doc.width + Math.floor(x / f)) * 4; big.set(comp.subarray(s, s + 4), (y * W + x) * 4); }
  const views = renderViews(groupsOf(mesh), { views: ['game', 'front', 'side'], size: 192 });
  const sheet = packImages([{ img: { width: W, height: H, data: big }, label: `${doc.name} ${doc.width}x${doc.height}` }, { img: views, label: 'unwrapped' }], { labels: true, checker: true, columns: 2 });
  return encodePNG(sheet.width, sheet.height, sheet.data);
}

// ---------- projection painting ----------
const viewSlug = (v) => (typeof v === 'string' ? v : `y${Math.round(Number(v.yaw ?? 0))}p${Math.round(Number(v.pitch ?? 0))}`);
function orthoSpec(v) {
  if (v === undefined || v === null) return 'front';
  if (v === 'fp' || (typeof v === 'object' && (v.pos || v.perspective))) throw new Error('unwrap view must be orthographic (front|back|side|left|right|top|iso or {yaw, pitch})');
  const r = resolveView(typeof v === 'object' ? { yaw: v.yaw, pitch: v.pitch, label: v.label } : v);
  if (r.perspective) throw new Error('unwrap view must be orthographic (front|back|side|left|right|top|iso or {yaw, pitch}); "game" is a perspective camera');
  return typeof v === 'object' ? { yaw: r.yaw, pitch: r.pitch, label: viewSlug(v) } : v;
}
/** Camera with 1 view px = zoom atlas texels per model texel, fitted to the model bounds. */
function viewCamera(mesh, spec, zoom, texel) {
  const b = mesh.bounds(), fit = [];
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) fit.push([x, y, z]);
  const probe = makeCamera(spec, 1000, 1000, fit, { zoom: 1, margin: 0 });
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of fit) { const [sx, sy] = probe.project(p); x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy); }
  const k = zoom / texel, IW = Math.ceil((x1 - x0) * k) + 4, IH = Math.ceil((y1 - y0) * k) + 4;
  if (IW > 1024 || IH > 1024) throw new Error(`unwrap view ${IW}x${IH} px is over 1024: use zoom:${Math.max(1, Math.floor(zoom * 1020 / Math.max(IW, IH)))}${zoom === 1 ? ' or texel:2' : ''}`);
  return { cam: makeCamera(spec, IW, IH, fit, { zoom: k, margin: 2 }), IW, IH };
}
const flatGroups = (mesh) => groupsOf(mesh).map((g) => ({ ...g, ao: undefined, aoTex: undefined, tex: { key: g.tex.key, name: g.tex.name, width: g.tex.width, height: g.tex.height, data: g.tex.data, material: g.tex.material } }));

// ---------- ops ----------
/** Why a model cannot carry an atlas yet (skinned / morphs), or null. */
export function unwrapBlocked(def, isSkinned) {
  if ((isSkinned && isSkinned(def)) || def.skeleton) return 'not on skinned models yet (skeleton / skin)';
  if (def.morphs) return 'not with morphs yet';
  return null;
}
/** Engine ops, bound to modelops internals. */
export function uvOps(I) {
  const { getModel, saveModel, build, isSkinned } = I;
  const core = uvCore(I);
  return {
    /**
     * One cohesive UV atlas for the model: unwrap {name, unwrap?:{do, texel, max_size, angle,
     * parts|exclude, bake, cohesion, view, zoom, from, layer, overwrite}}.
     */
    model_unwrap(a, source) {
      const t0 = performance.now();
      const def = getModel(this, a.name);
      const spec = mergedSpec(def, a.unwrap);
      const o = unwrapOpts(def, spec);
      const step = o.do;
      const name = canvasName(def, o);
      const blocked = unwrapBlocked(def, isSkinned);
      if (step === 'check') {
        const built = build(this, def);
        const doc = this.docs.get(name);
        const nested = (def.parts || []).map((p, i) => (p?.type === 'model' && p.model && (() => { try { return !!getModel(this, p.model).unwrap; } catch { return false; } })() ? i : -1)).filter((i) => i >= 0);
        const r = cohesionCheck(def, built, { anchor: anchorOf(def, built), atlasDoc: doc?.meta?.uv ? doc : null, full: true, front: o.front, nested });
        const why = def.unwrap === false && !blocked ? (sizeCheck(def, built.mesh, unwrapOpts(def, {}), true, built) || ((def.parts || []).some((p) => p?.type === 'model') ? 'layout of placed models' : null)) : null;
        const off = (blocked && `unwrap ${blocked}`) || (def.unwrap === false ? `unwrap:false${why ? ` (${why})` : ''}` : built.unwrap?.error ? built.unwrap.error.replace(/^unwrap: /, '') : null);
        // a size problem carries its own checked fixes (". Fix: a | b"): those are the fix, not an unwrap call that would fail the same way
        const fi = off ? String(off).indexOf('. Fix: ') : -1, wrapped = fi >= 0 && String(off).startsWith('unwrap:false (');
        const sizeFix = fi >= 0 ? String(off).slice(fi + 7, wrapped ? -1 : undefined) : null, offText = fi >= 0 ? `${String(off).slice(0, fi)}${wrapped ? ')' : ''}` : off;
        if (off) r.issues.push({ id: 'unwrap_off', level: 'info', parts: [], detail: `per-part textures: ${offText}`, fix: blocked ? 'none yet' : sizeFix ? sizeFix : def.unwrap === false ? `art_model unwrap {name:"${def.name}"}` : 'unwrap:{texel:2} | {parts:[..]} | {method:"box"}' });
        return { model: def.name, cohesion: r };
      }
      if (blocked) throw new Error(`unwrap: ${blocked}${def.skeleton ? ': unwrap before skinning is planned' : ''}`);
      if (step === 'suggest') return I.suggest(this, def, o); // the trial of the re-unwraps that clear a texture seam (modelops.js)
      if (step === 'clear') {
        const next = { ...def }; delete next.unwrap;
        saveModel(this, next, source, 'unwrap removed');
        this._uv?.delete(def.name);
        return { model: def.name, unwrap: null, canvas: this.docs.has(name) ? name : null, note: this.docs.has(name) ? `canvas ${name} kept (art_canvas {canvas:"${name}", action:"delete"} removes it)` : undefined };
      }
      if (step === 'view' || step === 'project') return core.viewOrProject.call(this, def, o, spec, source, step);
      const plain = build(this, def, { noUnwrap: true });
      const L = cachedLayout(this, def, plain, o);
      const M = texelMap(L);
      const doc0 = this.docs.get(name);
      if (step === 'guide') {
        if (!doc0?.meta?.uv) throw new Error(`unwrap: no atlas ${name} yet (art_model unwrap {name:"${def.name}"})`);
        if (doc0.meta.uv.hash !== L.hash) throw new Error(`unwrap: atlas ${name} is stale: art_model unwrap {name:"${def.name}"}`);
        doc0.checkpoint('unwrap guide');
        stepGuide(def, L, M, doc0);
        this.changed(doc0, { op: 'unwrap', source, label: 'uv guide', structural: true });
        const built = build(this, def);
        return { model: def.name, canvas: name, islands: L.charts.length, image: guideSheet(this, doc0, built.mesh) };
      }
      const r = core.bakeSteps(this, def, spec, o, source, { plain, L, M });
      const { doc, built, check, prep, br } = r;
      const keptBy = new Map();
      for (const g of plain.mesh.groups.values()) for (const f of g.faces || []) { const w = L.include.why(g, f); if (w && w !== 'overlay') keptBy.set(`${partLabel(def, f.pi)}`, w); }
      const seamsVis = L.seams.filter((x) => x.smooth && x.vis > 0.6).length;
      const notes = [...(br?.notes || []), ...(prep.migrated ? [`paint of ${prep.migrated} island${prep.migrated === 1 ? '' : 's'} moved to the new layout`] : [])];
      return {
        model: def.name, canvas: name, size: `${L.W}x${L.H}`, texel_px: L.texel, ...(isSmooth(def) ? { px_per_metre: +(UNITS_PER_METRE / L.texel).toFixed(1), texel_note: 'texel_px is model units (1/32 m) per atlas texel' } : {}), islands: L.charts.length, fill: L.fill,
        seams: { total: L.seams.length, visible: seamsVis }, kept: [...keptBy].map(([part, why]) => `${part}: ${why}`).slice(0, 8),
        baked: r.baked, cohesion: { pass: check.pass, score: check.score, issues: check.issues.slice(0, 3) },
        ...(notes.length ? { notes } : {}),
        image: guideSheet(this, doc, built.mesh), ms: Math.round(performance.now() - t0),
        next: `paint transitions on layer "paint" of ${name} (art_draw {canvas:"${name}", layer:"paint"}); art_model unwrap {name, unwrap:{do:"view", view:"front"}} to paint in a view; preview / export use the atlas`,
      };
    },
  };
}

/**
 * Automatic unwrap for create / update / preview / render / export (the default for new models).
 * auto(engine, def, source, {built, force, create}) -> null (nothing to do: no unwrap, or the atlas
 * is current) | {def, built, ms} (atlas baked) | {def, note} (per-part textures). Never throws for
 * unwrap reasons.
 */
export function uvAuto(I) { return uvCore(I).auto; }

function uvCore({ getModel, saveModel, build, isSkinned }) {
  /** layout (fresh atlas) + bake + cohesion + guide; saves def.unwrap = the stored spec. */
  function bakeSteps(engine, def, spec, o, source, { plain, L, M }) {
    const name = canvasName(def, o), doc0 = engine.docs.get(name), step = o.do;
    let steps = Array.isArray(step) ? [...step] : step === 'all' ? ['layout', 'bake', 'cohesion'] : [step];
    const fresh = !doc0 || !doc0.meta?.uv || doc0.meta.uv.hash !== L.hash || doc0.width !== L.W || doc0.height !== L.H;
    // part textures swapped since the last bake: the base is re-baked (paint stays)
    if (!fresh && doc0.meta.uv.src && doc0.meta.uv.src !== srcKey(L) && !(Array.isArray(step) ? step : [step]).some((x) => x === 'all' || x === 'bake')) throw new Error(`unwrap: part textures changed since ${name} was baked: run do:"bake" (or the default do:"all") first`);
    // a new or re-laid atlas is always baked whole (never an empty or scrambled atlas; paint is carried over)
    if (fresh) steps = ['layout', 'bake', 'cohesion'];
    const prep = steps.includes('layout') || fresh ? prepareCanvas(engine, def, L, o, source) : (doc0.checkpoint(`unwrap ${steps.join('+')}`), { doc: doc0, created: false, migrated: 0 });
    const doc = prep.doc;
    const baked = [];
    let br = null;
    // engine.deadline (epoch ms) is only set on the throwaway engine of an unwrap {do:"suggest"} trial
    const late = () => { if (engine.deadline && (engine.clock ? engine.clock() : Date.now()) > engine.deadline) throw Object.assign(new Error('unwrap: deadline reached'), { deadline: true }); };
    late();
    if (steps.includes('bake')) { br = stepBake(engine, def, L, M, o, doc, plain); baked.push('base'); late(); }
    if (steps.includes('cohesion')) { const r = stepCohesion(engine, def, L, M, o, doc, plain); if (r) baked.push('cohesion'); }
    stepGuide(def, L, M, doc);
    engine.changed(doc, { op: 'unwrap', source, label: `model ${def.name}: unwrap ${steps.join('+')}`, structural: true });
    const next = { ...def, unwrap: storedUnwrap(spec) };
    saveModel(engine, next, source, 'model unwrapped');
    const built = build(engine, next);
    const check = cohesionCheck(next, built, { anchor: anchorOf(next, built), atlasDoc: doc, full: true, front: o.front });
    return { def: next, doc, built, check, prep, br, baked };
  }
  function auto(engine, def, source, { built = null, force = false, create = false } = {}) {
    if (!def.unwrap) return null;
    const off = (why) => ({ def, note: `per-part textures: ${why}` });
    const blocked = unwrapBlocked(def, isSkinned);
    if (blocked) return off(`unwrap ${blocked}`);
    // a layout of placed models keeps its pieces instanced; art_model unwrap bakes it on purpose
    if (create && (def.parts || []).some((p) => p?.type === 'model')) return off(`layout of placed models (pieces stay instanced; art_model unwrap {name:"${def.name}"} bakes one atlas)`);
    // GPU-instanced greebles (instanced:true) would be merged into unique atlas texels
    const inst = (g) => [].concat(g || []).some((x) => x && x.instanced);
    if (create && (def.parts || []).some((p) => p && ((p.type === 'greeble' && p.instanced) || inst(p.greeble) || inst(p.greebles)))) return off(`instanced greebles stay GPU instances (art_model unwrap {name:"${def.name}"} bakes one atlas)`);
    const t0 = performance.now();
    try {
      const spec = mergedSpec(def, undefined), o = unwrapOpts(def, spec);
      if (!force) {
        const b = built || build(engine, def);
        if (b.unwrap && !b.unwrap.stale && !b.unwrap.missing && !b.unwrap.error) return null; // atlas is current
        if (b.unwrap?.error) return off(b.unwrap.error.replace(/^unwrap: /, '')); // a failed layout is not retried
      }
      const plain = build(engine, def, { noUnwrap: true });
      const big = sizeCheck(def, plain.mesh, o, true, plain);
      if (big) {
        // over the automatic triangle limit: say what the full call does (tried in memory), not a guessed texel
        if (/^\d+ triangles \(automatic unwrap stops/.test(big)) {
          const full = sizeCheck(def, plain.mesh, o, false, plain);
          return off(`${big}${full ? `; art_model unwrap {name:"${def.name}"} does not fit either: ${full}` : unwrapCallWorks(def, plain) ? `; art_model unwrap {name:"${def.name}"} bakes the atlas anyway (checked: it lays out)` : ''}`);
        }
        return off(big);
      }
      const L = cachedLayout(engine, def, plain, o), M = texelMap(L);
      const r = bakeSteps(engine, def, spec, { ...o, do: 'all' }, source, { plain, L, M });
      return { def: r.def, built: r.built, ms: Math.round(performance.now() - t0) };
    } catch (e) {
      return off(String(e.message).replace(/^unwrap: /, ''));
    }
  }
  return { bakeSteps, auto, viewOrProject };
  /** do:"view" (paintable orthographic view canvas) / do:"project" (its paint -> atlas texels). */
  function viewOrProject(def, o, spec, source, step) {
    const name = canvasName(def, o), atlas = this.docs.get(name);
    if (!atlas?.meta?.uv || !def.unwrap) throw new Error(`unwrap: no atlas ${name} yet (art_model unwrap {name:"${def.name}"} first)`);
    const built = build(this, def);
    if (!built.unwrap || !built.unwrap.canvas || built.unwrap.stale || built.unwrap.missing) throw new Error(`unwrap: atlas ${name} is stale: art_model unwrap {name:"${def.name}"}`);
    if (step === 'view') {
      const vs = orthoSpec(o.view);
      const { cam, IW, IH } = viewCamera(built.mesh, vs, o.zoom, built.unwrap.texel);
      const img = renderCamera(flatGroups(built.mesh), cam, IW, IH, { bg: null, ambient: 1 });
      const vname = `${name}_${viewSlug(o.view ?? 'front')}`;
      let vd = this.docs.get(vname);
      if (vd && (vd.width !== IW || vd.height !== IH || !vd.meta?.uv_view)) {
        if (!vd.meta?.uv_view && !o.overwrite) throw new Error(`unwrap: canvas "${vname}" exists and is not a view canvas (overwrite:true replaces it)`);
        this.docs.delete(vname); vd = null;
      }
      if (!vd) {
        vd = new Doc({ name: vname, width: IW, height: IH });
        vd.layers[0].name = 'render';
        vd.layers.push(new Layer('paint', IW, IH));
        vd.active = 1;
        if (def.project) vd.project = def.project;
        this.attach(vd);
      } else vd.checkpoint('unwrap view');
      vd.layers.find((l) => l.name === 'render').data.set(img.data);
      vd.meta = { ...(vd.meta || {}), uv_view: { model: def.name, canvas: name, view: o.view ?? 'front', zoom: o.zoom, size: [IW, IH], hash: atlas.meta.uv.hash }, build: false };
      this.changed(vd, { op: 'unwrap', source, label: `uv view ${viewSlug(o.view ?? 'front')}`, structural: true });
      return { model: def.name, canvas: vname, size: `${IW}x${IH}`, view: viewSlug(o.view ?? 'front'), zoom: o.zoom, image: encodePNG(IW, IH, img.data), next: `paint on layer "paint" of ${vname} (art_draw {canvas:"${vname}", layer:"paint"}), then art_model unwrap {name:"${def.name}", unwrap:{do:"project", from:"${vname}"}}` };
    }
    // project
    if (!o.from) throw new Error('unwrap project needs from:"<view canvas>" (made by unwrap:{do:"view"})');
    const vd = this.get(o.from), vm = vd.meta?.uv_view;
    if (!vm || vm.model !== def.name) throw new Error(`unwrap: "${o.from}" is not a view canvas of ${def.name} (make one with unwrap:{do:"view"})`);
    if (vm.hash !== atlas.meta.uv.hash) throw new Error(`unwrap: view ${o.from} was made for another layout of ${name}: make the view again (unwrap:{do:"view"})`);
    const { cam, IW, IH } = viewCamera(built.mesh, orthoSpec(vm.view), vm.zoom, built.unwrap.texel);
    if (IW !== vd.width || IH !== vd.height) throw new Error(`unwrap: view ${o.from} no longer matches the model bounds: make the view again`);
    const paint = vd.layers.find((l) => l.name === 'paint') || vd.layers[vd.active];
    const plain = build(this, def, { noUnwrap: true });
    const L = cachedLayout(this, def, plain, unwrapOpts(def, spec));
    const M = texelMap(L);
    const target = ensureLayer(atlas, o.layer);
    atlas.checkpoint(`unwrap project ${o.from}`);
    const bvh = bvhOf([built.mesh]), zc = cam.basis[2], A = L.anchor;
    let projected = 0, hidden = 0;
    const islands = new Set(), mask = new Uint8Array(L.W * L.H);
    for (let k = 0; k < L.W * L.H; k++) {
      const fi = M.facet[k];
      if (fi < 0) continue;
      const n = L.facets[fi].n, pp = M.posAt(k), p = [pp[0] + A[0], pp[1] + A[1], pp[2] + A[2]];
      mask[k] = 1;
      if (n[0] * zc[0] + n[1] * zc[1] + n[2] * zc[2] <= 0.25) continue;
      const [sx, sy] = cam.project(p), x = Math.floor(sx), y = Math.floor(sy);
      if (x < 0 || y < 0 || x >= IW || y >= IH) continue;
      const q = (y * IW + x) * 4;
      if (!paint.data[q + 3]) continue;
      if (bvh.hit([p[0] + n[0] * 0.05, p[1] + n[1] * 0.05, p[2] + n[2] * 0.05], zc, 1e6) < 1e6) { hidden++; continue; }
      target.data.set(paint.data.subarray(q, q + 4), k * 4);
      projected++; islands.add(M.island[k]);
    }
    // gutters follow their island edge texels
    const tmp = Uint8ClampedArray.from(target.data);
    const grown = dilate(tmp, mask, L.W, L.H, L.pad);
    for (let k = 0; k < L.W * L.H; k++) if (!mask[k] && grown[k]) target.data.set(tmp.subarray(k * 4, k * 4 + 4), k * 4);
    this.changed(atlas, { op: 'unwrap', source, label: `projected ${o.from}`, structural: false });
    return { model: def.name, canvas: name, layer: o.layer, projected, islands: [...islands].sort((x, y) => x - y), skipped_hidden: hidden };
  }
}
