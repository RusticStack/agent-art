// art_model actions for ships and structures: kit (paint the sci-fi kit texture canvases), livery
// (paint a hull livery canvas: paint masks, stripes, hazard, decals, faction mark, wear), generate
// (interior from a ship hull | mining_colony | market) and budget (triangles, LOD estimate, draw
// calls, class verdict).
import { Doc, Layer } from './doc.js';
import { paintKitTextures, paintLivery } from './shipgen.js';
import { interiorFromHull, miningColony, marketDistrict } from './layoutgen.js';
import { expandDef } from './kitparts.js';
import { budgetReport, SCALE_CLASSES } from './modelkit.js';
import { isSmooth, CLASSES, CLASS_NAMES, classBudget, classSpec, scaleLengths, partToInternal, UNITS_PER_METRE, SETTING_LENGTHS } from './model/style.js';
import { walkAnalyze } from './walk.js';
import { splitKeys, ignoredNotes, unknownMessage } from './model/options.js';

/** Assemblies that open: walk_check builds them open (static, unnamed) to test passages. */
const OPENABLE = new Set(['door', 'ramp', 'cargo_door', 'canopy', 'ring_door', 'airlock']);

const NAME_RE = /^[A-Za-z0-9_\-.]{1,64}$/;
/** Settings each generate kind reads (layoutgen.js), and the keys every kind takes. */
const GENERATE_KEYS = {
  interior: ['hull', 'ship', 'part', 'merge', 'windows', 'textures', 'seed', 'cell', 'deck_h', 'margin', 'floor_y', 'window_gap', 'window_color'],
  mining_colony: ['seed', 'platforms', 'textures'],
  market: ['seed', 'textures', 'length', 'width', 'height', 'street', 'bridges', 'zones'],
};
const GENERATE_COMMON = ['kind', 'name', 'overwrite', 'style', 'class', 'texel_density'];
const GENERATE_ANY = new Set(Object.values(GENERATE_KEYS).flat());
const INTERIOR_LENGTHS = Object.keys(SETTING_LENGTHS['generate.interior']);

/**
 * livery stripes / hazard / decals / mark in their documented shapes; a JSON string (some MCP clients
 * stringify arrays) is parsed, one object is a one-item list, and a bad entry is a clear error.
 */
function liveryArgs(a) {
  const o = { ...a };
  const parse = (k, v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { throw new Error(`livery ${k} must be ${k === 'mark' ? 'an object {t, side?, seed?, color?}' : 'a list of objects'} (got a string that is not JSON)`); } };
  for (const k of ['stripes', 'hazard', 'decals']) {
    if (o[k] === undefined || o[k] === null) { delete o[k]; continue; }
    const v = parse(k, o[k]), list = Array.isArray(v) ? v : [v];
    list.forEach((e, i) => {
      if (!e || typeof e !== 'object' || Array.isArray(e)) throw new Error(`livery ${k}[${i}] must be an object`);
      const t = e.t, two = (x) => Array.isArray(x) && x.length === 2 && x.every((n) => Number.isFinite(Number(n)));
      if (k !== 'decals' && !two(t)) throw new Error(`livery ${k}[${i}].t must be [a,b] (0 tail .. 1 nose)`);
      if (k !== 'decals' && e.u !== undefined && !two(e.u)) throw new Error(`livery ${k}[${i}].u must be [a,b] (0..1 around from the top centre)`);
    });
    o[k] = list;
  }
  if (o.mark !== undefined) { o.mark = parse('mark', o.mark); if (o.mark !== true && (!o.mark || typeof o.mark !== 'object' || Array.isArray(o.mark))) { if (o.mark === false || o.mark === null) delete o.mark; else throw new Error('livery mark must be {t, side?, seed?, color?} or true'); } }
  return o;
}

export function kitOps({ getModel, saveModel, build, models, autoUnwrap = () => null }) {
  return {
    /** art_model kit {prefix?:"kit", colors?, seed?, overwrite?}: paint the kit texture canvases. */
    model_kit(a, source) {
      const prefix = a.prefix ?? 'kit';
      if (!/^[A-Za-z0-9_]{1,24}$/.test(prefix)) throw new Error('kit prefix must be 1-24 letters, digits or _');
      const set = paintKitTextures({ prefix, colors: a.colors || {}, seed: a.seed ?? 1 });
      const made = [], kept = [];
      for (const [name, t] of Object.entries(set)) {
        if (this.docs.has(name) && !a.overwrite) { kept.push(name); continue; }
        if (this.docs.has(name)) this.run('delete', { canvas: name }, source);
        const d = new Doc({ name, width: t.w, height: t.h });
        d.layers[0].name = 'color';
        d.layers[0].data.set(t.color);
        for (const k of ['height', 'metal', 'rough', 'emissive']) {
          if (!t[k] || (k === 'height' && name.endsWith('_glow'))) continue;
          const l = new Layer(k, t.w, t.h, t[k]);
          if (k !== 'emissive') l.visible = false;
          d.layers.push(l);
        }
        d.meta = { kit: prefix, ...(name.endsWith('_glass') ? { material: 'glass' } : {}) };
        this.attach(d);
        this.changed(d, { op: 'kit', source, label: 'kit texture', structural: true });
        made.push(name);
      }
      if (!this.docs.has(`${prefix}_trim`)) this.run('model_trim', { canvas: `${prefix}_trim` }, source);
      return { canvases: made, kept, trim: `${prefix}_trim`, use: 'ship templates: textures:"kit"; kit pieces: textures:{floor:"kit_deck", wall:"kit_wall", ...}; screens: console {textures:{screen:"kit_screen"}}; wear overlay: overlays:[{texture:"kit_scratches", where:"edges"}]' };
    },
    /** art_model livery {name:<ship model>, part?:<hull id|name>, canvas, primary, secondary, stripes, hazard, decals, mark, wear, apply?:true}. */
    model_livery(a, source) {
      const def = getModel(this, a.name), x = expandDef(def);
      const hulls = x.parts.filter((p) => p && p.type === 'hull');
      const H = a.part !== undefined ? hulls.find((p) => p.id === a.part || p.name === a.part) : hulls[0];
      if (!H) throw new Error(`livery: model "${a.name}" has no hull part${a.part !== undefined ? ` "${a.part}"` : ''} (hull ids: ${hulls.map((h) => h.id ?? h.name).join(', ') || 'none'})`);
      const canvas = a.canvas ?? `${a.name}_livery`;
      if (!NAME_RE.test(canvas)) throw new Error('livery canvas name must be 1-64 letters, digits, _ - .');
      if (this.docs.has(canvas) && !a.overwrite) throw new Error(`Canvas "${canvas}" exists (overwrite:true repaints it)`);
      const r = paintLivery(H, liveryArgs(a));
      if (this.docs.has(canvas)) this.run('delete', { canvas }, source);
      const d = new Doc({ name: canvas, width: r.width, height: r.height });
      d.layers[0].name = 'color';
      d.layers[0].data.set(r.color);
      const hl = new Layer('height', r.width, r.height, r.height_layer); hl.visible = false; d.layers.push(hl);
      d.meta = { livery: { model: a.name, hull: H.id ?? H.name ?? null, map: 'x = around from the top centre (u), y = nose (top row) .. tail' }, material: 'painted_metal' };
      this.attach(d);
      this.changed(d, { op: 'livery', source, label: 'livery', structural: true });
      let applied = false;
      if (a.apply !== false) {
        // point the raw hull part at the livery (fit UVs); template parts keep their names / ids
        const parts = def.parts.map((p) => (p && p.type === 'hull' && (p === H || (H.id !== undefined && p.id === H.id) || (H.name && p.name === H.name)) ? { ...p, texture: canvas, uv: 'fit' } : p));
        if (parts.some((p, i) => p !== def.parts[i])) { const next = { ...def, parts }; saveModel(this, next, source, `livery ${canvas}`); autoUnwrap(this, next, source); applied = true; }
      }
      return { canvas, size: `${r.width}x${r.height}`, applied, next: applied ? `art_model preview {name:"${a.name}", views:["game","side"], mood:true}` : `set the hull part {texture:"${canvas}", uv:"fit"}` };
    },
    /**
     * art_model generate {kind:"interior", name:<new model>, hull:<ship model>, part?, seed?, windows?:true}
     * | {kind:"mining_colony"|"market", name, seed?, ...}: writes the model(s) and returns the report.
     */
    model_generate(a, source) {
      const kind = a.kind;
      if (!NAME_RE.test(a.name || '')) throw new Error('generate needs name: "<new model>"');
      // layout settings: a key of another kind of layout does nothing here (a note), any other key is a typo (an error)
      const gen = GENERATE_KEYS[kind === 'colony' ? 'mining_colony' : kind];
      let notes = [];
      if (gen) {
        const { typo, other } = splitKeys(a, new Set([...GENERATE_COMMON, ...gen]), (k) => GENERATE_ANY.has(k), (k) => k === 'action' || k === 'source');
        if (typo.length) throw new Error(`${unknownMessage(typo, `generate ${kind}`)}. generate ${kind} takes ${gen.join(', ')} (and name, overwrite, style, class, texel_density)`);
        notes = ignoredNotes(other, `generate ${kind}`);
      }
      const exists = (n) => models(this).has(n);
      if (exists(a.name) && !a.overwrite) throw new Error(`Model "${a.name}" exists (overwrite:true replaces it and its kit pieces)`);
      const save = (d, label) => { d.created = d.created ?? Date.now(); saveModel(this, d, source, label); };
      if (kind === 'interior') {
        const shipName = a.hull ?? a.ship;
        const ship = getModel(this, shipName), x = expandDef(ship);
        const hulls = x.parts.filter((p) => p && p.type === 'hull');
        const H = a.part !== undefined ? hulls.find((p) => p.id === a.part || p.name === a.part) : hulls[0];
        if (!H) throw new Error(`interior: "${shipName}" has no hull part`);
        const built = build(this, ship);
        const doors = (built.markers || []).filter((m) => m.kind === 'door');
        // smooth ship: the generator works on the internal hull (1/32 m units), so its length args
        // (cell, deck_h, margin, floor_y, window_gap: metres) go in as internal units and everything it writes comes back in metres
        const smooth = isSmooth(ship), K = UNITS_PER_METRE;
        const ga = smooth ? { ...a, ...Object.fromEntries(INTERIOR_LENGTHS.filter((k) => a[k] !== undefined).map((k) => [k, Number(a[k]) * K])) } : a;
        const r = interiorFromHull(a.name, H, doors, { ...ga, ship: shipName, ...(smooth ? { metres: true } : {}) });
        if (smooth) {
          const { scale: _s, ...d } = scaleLengths(r.def, 1 / K);
          r.def = { ...d, style: 'smooth', ...(ship.class !== undefined ? { class: ship.class } : {}), ...(ship.texel_density !== undefined ? { texel_density: ship.texel_density } : {}) };
          r.windows = r.windows.map((p) => partToInternal(p, 1 / K));
        }
        save(r.def, 'interior generated');
        let windows = 0;
        // merge:true (default) also writes the interior into the ship itself (one model, parts tagged
        // inside:<hull>, so walk_check checks the fit); the standalone interior model stays for cull exports
        const merge = a.merge !== false, key = H.id ?? H.name ?? 0;
        if ((a.windows !== false && r.windows.length) || merge) {
          const keep = ship.parts.filter((p) => !(p && (p.auto === 'interior' || p.auto === 'interior_merge')));
          const inner = merge ? r.def.parts.map((p) => ({ ...p, auto: 'interior_merge', inside: key, ...(ship.parts.some((q) => q && q.name === 'hull') ? { parent: 'hull' } : {}) })) : [];
          const merged = { ...ship, parts: [...keep, ...(a.windows !== false ? r.windows : []), ...inner] };
          save(merged, merge ? 'interior merged' : 'interior windows');
          autoUnwrap(this, merged, source);
          windows = a.windows !== false ? r.windows.length : 0;
        }
        const ib = build(this, r.def);
        return { model: a.name, ship: shipName, merged_into_ship: a.merge !== false, triangles: ib.mesh.triangles, ...r.report, windows_on_ship: windows, ...(notes.length ? { notes } : {}), next: `art_model preview {name:"${a.name}", views:["top","iso"], mood:true}; export {name:"${a.name}"} (cull rooms + auto portals)` };
      }
      if (kind === 'mining_colony' || kind === 'colony' || kind === 'market') {
        // these generators write pixel models (px kit pieces): no silent downgrade of a smooth request
        if (a.style === 'smooth' || a.class !== undefined || a.texel_density !== undefined) throw new Error(`generate ${kind} writes pixel models (px units, 32 px = 1 m; its args width / length / height / street are px): style:"smooth" is not available for it yet. Drop style / class / texel_density, or build the layout from smooth parts with art_model create`);
        const r = kind === 'market' ? marketDistrict(a.name, a) : miningColony(a.name, a);
        for (const m of r.models) save(m, 'kit piece generated');
        save(r.def, `${kind} generated`);
        const b = build(this, r.def, { instances: true });
        const inst = b.instances.reduce((s, it) => s + it.mesh.triangles, 0);
        return { model: a.name, kit_model_names: r.models.map((m) => m.name), triangles: b.mesh.triangles + inst, triangles_root: b.mesh.triangles, triangles_instanced: inst, ...r.report, ...(notes.length ? { notes } : {}), next: `art_model export {name:"${a.name}", instances:true, collision:"boxes"}` };
      }
      throw new Error('generate kind must be interior (with hull:<ship model>), mining_colony or market');
    },
    /**
     * art_model walk_check {name}: walkability report against the player metrics (blocked doors,
     * headroom, unreachable areas, floor gaps, interior parts poking through the hull, metric
     * violations). Doors / ramps / canopies / airlocks are opened for the passage tests.
     */
    model_walk_check(a) {
      const def = getModel(this, a.name);
      const openDef = { ...def, parts: def.parts.map((p) => { if (!p || !OPENABLE.has(p.type)) return p; const q = { ...p, open: 1, inner_open: 1, outer_open: 1 }; delete q.name; return q; }) };
      const closed = build(this, def), open = build(this, openDef);
      const x = expandDef(def);
      const hulls = [];
      for (const H of x.parts.filter((p) => p && p.type === 'hull' && (p.shell || p.openings))) {
        const key = H.id ?? H.name;
        const inner = def.parts.filter((p) => p && p.inside !== undefined && p.inside === key).map((p) => { const q = { ...p }; delete q.parent; delete q.name; return q; });
        // the interior parts are in the ship's units (metres in smooth): build them in its style
        const st = Object.fromEntries(['style', 'class', 'texel_density'].filter((k) => def[k] !== undefined).map((k) => [k, def[k]]));
        hulls.push({ part: H, interior: inner.length ? build(this, { name: `${def.name}__interior`, parts: inner, grid: def.grid, scale: def.scale, origin: 'parts', ...st }).mesh : null });
      }
      const r = walkAnalyze({ markers: open.markers || [], closed: closed.mesh, open: open.mesh, hulls, scale: Number(def.scale ?? 32), smooth: isSmooth(def) });
      return { model: def.name, ...r, next: r.ok ? `art_model export {name:"${def.name}", walk:true} (navmesh + colliders + triggers)` : 'fix the listed problems (positions in metres), then walk_check again' };
    },
    /** art_model budget {name, class?, lods?}: triangle / draw-call / LOD report against a scale class. */
    model_budget(a) {
      const def = getModel(this, a.name);
      const built = build(this, def, { instances: true });
      // smooth models: the asset class budget (model/style.js) unless a scale class is asked for by name
      // K3 (D): the reply states the next step
      const next = `fix what the advice names (update {name:"${def.name}", parts}), then budget again; within budget: export {name:"${def.name}"}`;
      if (isSmooth(def) && (a.class === undefined || CLASSES[a.class])) return { model: def.name, ...smoothBudget(def, built, a), next };
      if (a.class !== undefined && !SCALE_CLASSES[a.class]) throw new Error(`class must be one of ${Object.keys(SCALE_CLASSES).join(', ')}${isSmooth(def) ? `, or a smooth asset class: ${CLASS_NAMES.join(', ')}` : ''}`);
      return { model: def.name, ...budgetReport(def, { ...built, def: built.def ?? def }, { cls: a.class, scale: Number(def.scale ?? 32), lods: a.lods }), next };
    },
  };
}

/** art_model budget on a smooth model: the class triangle range [low, high], plus the plain budget report's facts. */
function smoothBudget(def, built, a) {
  const d = a.class ? { ...def, class: a.class } : def;
  const base = budgetReport(def, { ...built, def: built.def ?? def }, { cls: 'prop', scale: Number(def.scale), lods: a.lods });
  const cb = classBudget(d, base.triangles), c = classSpec(d);
  return {
    style: 'smooth', class: c.name, class_note: c.note, budget: { triangles: cb.budget, draw_calls: null, texel_density: c.texel_density },
    triangles: base.triangles, verdict: cb.verdict, level: cb.level, size_m: base.size_m,
    lod_estimate: base.lod_estimate, draw_calls: base.draw_calls, materials: base.materials, top_parts: base.top_parts,
    advice: [
      cb.level === 'over' ? 'over the class range: lower segments, decimate {ratio}, move repeated pieces into instanced models, or pick a larger class' : null,
      cb.level === 'under' ? 'under the class range: the budget allows more shape detail (segments, bevels, insets, greebles)' : null,
      base.materials > 8 ? 'many materials: share textures or keep one atlas (unwrap)' : null,
    ].filter(Boolean),
  };
}
