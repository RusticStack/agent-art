// art_asset dress (E5): one call dresses a place with a named set (src/scene/dressing.js). The op designs the set's
// pieces that are missing (art_asset design, a fixed seed per piece so a second dress reuses them), plans the
// placements on the place as the critique reads it (its own parts and those inside a placed ground model), adds them as
// one art_model update (a group per kind of piece, real planting in the planters), then removes the pieces art_model
// check flags (at most two rounds). A second dress with the same prefix replaces the groups of the first; remove:true
// takes them out. The reply: what was added, what was capped, the critique score before and after, next.
import { isScene } from './expand.js';
import { placeContext } from './critique/context.js';
import { placeRoot } from './critique/index.js';
import { SETS, SET_NAMES, SET_OF_INTENT, planSet, pieceOf, modelNameOf, PIECE_ORDER } from './dressing.js';
import { archetypeIds } from '../archetype/index.js';
import { LANGUAGE_IDS } from '../archetype/languages.js';
import { nearestOption } from '../model/options.js';

const near = (x, list) => { const n = typeof x === 'string' ? nearestOption(x, new Set(list)) : null; return n ? ` (did you mean "${n}"?)` : ''; };
const KEYS = ['name', 'set', 'seed', 'language', 'prefix', 'project', 'replace', 'remove'];
/** Pieces that hold soil: real plants go in at their `planting` socket. */
const PLANTERS = new Set(['planter', 'bench_planter']);
const plural = (k) => (/(ch|sh|s|x)$/.test(k) ? `${k}es` : `${k}s`);

/** I: {getModel, build, saveModel} from modelops.js. */
export function dressOps(I) {
  return {
    /** art_asset dress {name, set?, seed?, language?, prefix?, project?, replace?, remove?} */
    asset_dress(a) {
      for (const k of Object.keys(a)) if (!KEYS.includes(k)) throw new Error(`dress: unknown argument "${k}"${near(k, KEYS)} (dress takes: ${KEYS.join(', ')})`);
      const def = I.getModel(this, a.name);
      if (!isScene(def)) throw new Error(`dress: "${a.name}" is not a place (a scene: a model with scene:{..}, whether it places other models or is one model of parts; art_help {topic:"places"}); dress a place, then critique it`);
      const set = a.set ?? SET_OF_INTENT[def.scene?.intent] ?? 'plaza';
      if (!SETS[set]) throw new Error(`dress: unknown set ${JSON.stringify(set)}${near(set, SET_NAMES)} (sets: ${SET_NAMES.join(', ')})`);
      if (a.language !== undefined && !LANGUAGE_IDS.includes(a.language)) throw new Error(`dress: unknown language ${JSON.stringify(a.language)}${near(a.language, LANGUAGE_IDS)} (languages: ${LANGUAGE_IDS.join(', ')})`);
      if (a.prefix !== undefined && !/^[a-z][a-z0-9_]{0,24}$/.test(String(a.prefix))) throw new Error('dress: prefix must be lower_snake_case, up to 25 characters (the set\'s models are named <prefix>_bench, <prefix>_lamp ..)');
      if (a.remove !== undefined && typeof a.remove !== 'boolean') throw new Error('dress: remove must be true or false');
      const project = a.project ?? def.project ?? undefined;
      const prefix = a.prefix ?? `${set}`;
      // the groups an earlier dress with this prefix made (groups named <prefix>_<kinds> of models named <prefix>_..)
      const mineGroup = (p) => p && p.type === 'group' && String(p.name).startsWith(`${prefix}_`) && (p.parts || []).every((q) => q.type === 'model' && String(q.model).startsWith(`${prefix}_`));
      const old = def.parts.filter(mineGroup).map((p) => p.name);
      if (a.remove) {
        if (!old.length) return { model: a.name, removed: 0, note: `no groups of an earlier dress with prefix "${prefix}" (prefix:"<p>" names another)` };
        this.run('model_update', { name: a.name, parts: def.parts.filter((p) => !old.includes(p.name)) });
        return { model: a.name, removed: old.length, groups: old, note: 'the designed piece models stay in the library (art_cleanup retires them)' };
      }
      const S0 = SETS[set];
      const language = a.language ?? (project ? undefined : S0.language);
      const seed = a.seed ?? 1;
      const base = old.length ? { ...def, parts: def.parts.filter((p) => !old.includes(p.name)) } : def;
      if (old.length) this.run('model_update', { name: a.name, parts: base.parts });
      let before = null;
      // 1. the pieces: reuse the set's models, design the missing ones (registered archetypes only); each piece its own seed
      const ids = new Set(archetypeIds());
      const made = [], reused = [], heights = {}, fails = [];
      const has = (k) => { try { I.getModel(this, modelNameOf(prefix, k)); return true; } catch { return false; } };
      const order = PIECE_ORDER;
      const tried = new Map();
      const avail = (k) => {
        if (tried.has(k)) return tried.get(k);
        const pc = pieceOf(k), name = modelNameOf(prefix, k);
        let ok = false;
        if (!ids.has(pc.archetype)) ok = false;
        else if (has(k) && !a.replace) { reused.push(name); ok = true; }
        else {
          try {
            // (outside a project the set's palette: its accent on the trims, the hologram tint as the glow)
            const palette = project ? undefined : { ...(S0.palette || {}), ...(pc.archetype === 'hologram' && S0.holo ? { emissive: S0.holo } : {}) };
            this.run('asset_design', { name, archetype: pc.archetype, choices: { ...pc.choices, ...(language ? { language } : {}) }, seed: seed + order.indexOf(k), replace: true, ...(palette && Object.keys(palette).length ? { palette } : {}), ...(project ? { project } : {}) });
            made.push(name); ok = true;
          } catch (e) { fails.push(`${k}: ${e.message.slice(0, 160)}`); ok = false; }
        }
        tried.set(k, ok);
        return ok;
      };
      // 2. the plan on the place as the critique reads it (what stands inside a placed ground model included)
      const built = I.build(this, base, { instances: true });
      const sub = { def: (n) => { try { return I.getModel(this, n); } catch { return null; } }, build: (n) => I.build(this, I.getModel(this, n), { instances: true, noUnwrap: true }) };
      const P = placeContext(built.scene, base, placeRoot(built, sub, built.scene.upm));
      const plan = planSet(P, set, avail, { heights });
      // (the critique score before and after; skipped on a huge place, where it alone takes seconds)
      const scored = plan.floor_m2 <= 4000;
      if (scored) before = scoreOf(this, I, a.name);
      // 3. one update: a group per kind of piece, and the planting in the planters
      const used = new Set(JSON.stringify(base.parts).match(/"name":"[^"]+"/g) || []);
      const fresh = (b) => { let n = b, i = 2; while (used.has(`"name":"${n}"`)) n = `${b}_${i++}`; used.add(`"name":"${n}"`); return n; };
      const add = [], names = {}, plants = [];
      for (const [k, list] of Object.entries(plan.groups)) {
        if (!list.length) continue;
        const g = fresh(`${prefix}_${plural(k)}`), model = modelNameOf(prefix, k);
        names[g] = k;
        const sock = PLANTERS.has(k) ? I.getModel(this, model).sockets?.planting : null;
        add.push({ type: 'group', name: g, parts: list.map((p, i) => {
          const pn = fresh(`${g}_${i + 1}`);
          if (sock && Array.isArray(sock.at)) {
            // the socket in the place: the model turns its +z to the facing point
            const fx = p.facing[0] - p.at[0], fz = p.facing[1] - p.at[1], L = Math.hypot(fx, fz) || 1, dx = fx / L, dz = fz / L, [sx, sy, sz] = sock.at;
            plants.push({ at: [r2(p.at[0] + sx * dz + sz * dx), r2((p.y ?? 0) + sy), r2(p.at[1] - sx * dx + sz * dz)], i: plants.length });
          }
          return { type: 'model', model, name: pn, at: [p.at[0], 0, p.at[1]], facing: p.facing };
        }) });
      }
      if (plants.length) {
        // (one planting model per set: a shrub with a few flowers; each placement its own turn so they do not repeat)
        const pm = `${prefix}_planting`;
        if (!(() => { try { I.getModel(this, pm); return true; } catch { return false; } })()) {
          this.run('model_create', { name: pm, style: 'smooth', class: 'prop', parts: [{ type: 'shrub', name: 'planting', h: 0.55, w: 0.7, seed: seed + 7, at: [0, 0, 0] }] });
        }
        const g = fresh(`${prefix}_plantings`);
        names[g] = 'planting';
        add.push({ type: 'group', name: g, parts: plants.map((q, i) => ({ type: 'model', model: pm, name: fresh(`${g}_${i + 1}`), at: q.at, yaw: (i * 137) % 360, float: true })) });
      }
      if (!add.length) return { model: a.name, set, added: 0, notes: plan.notes, ...(fails.length ? { design_failed: fails.slice(0, 3) } : {}), next: 'nothing fitted: the place has no free flat floor off its paths (art_asset critique {name} shows the plan)' };
      this.run('model_update', { name: a.name, add });
      const placedNames = new Set(add.flatMap((g) => g.parts.map((p) => p.name)));
      // 4. what art_model check flags among the added pieces goes (two rounds)
      let removed = 0;
      for (let round = 0; round < 2; round++) {
        const c = this.run('model_check', { name: a.name });
        const flagged = new Set();
        const mine = (n) => typeof n === 'string' && Object.keys(names).some((g) => n.startsWith(`${g}_`));
        // (an issue may list several names in one string: "a, b, .. (13)"; only names this edit placed and that are still there go)
        for (const x of c.issues || []) for (const v of [x.a, x.b, x.name, ...(x.names || [])]) for (const n of String(v ?? '').split(/,\s*/).map((s) => s.replace(/ \(.*$/, '').trim())) if (placedNames.has(n) && mine(n)) flagged.add(n);
        if (!flagged.size) break;
        for (const n of flagged) placedNames.delete(n);
        this.run('model_update', { name: a.name, remove: [...flagged] });
        removed += flagged.size;
      }
      // (a group the check emptied goes too)
      const cur = I.getModel(this, a.name).parts, empty = cur.filter((p) => p.type === 'group' && names[p.name] && !(p.parts || []).length).map((p) => p.name);
      if (empty.length) { this.run('model_update', { name: a.name, parts: cur.filter((p) => !empty.includes(p.name)) }); for (const g of empty) delete names[g]; }
      const after = scored ? scoreOf(this, I, a.name) : null;
      const final = I.getModel(this, a.name);
      const counts = {};
      for (const p of final.parts) if (p.type === 'group' && names[p.name]) counts[names[p.name]] = (counts[names[p.name]] || 0) + (p.parts || []).length;
      return {
        model: a.name, set, ...(language ? { language } : {}),
        added: counts,
        ...(old.length ? { replaced: `${old.length} groups of the earlier dress (prefix "${prefix}")` } : {}),
        models: { designed: made, reused: [...new Set(reused)] },
        ...(removed ? { removed_by_check: removed } : {}),
        ...(plan.capped.length ? { capped: `${plan.capped.join('; ')} (floor ${plan.floor_m2} m2)` } : {}),
        ...(plan.notes.length ? { skipped: plan.notes.join('; ') } : {}),
        ...(fails.length ? { design_failed: fails.slice(0, 3) } : {}),
        score: before === null || after === null ? (scored ? undefined : `not scored on ${plan.floor_m2} m2 (art_asset critique scores it)`) : `${before} -> ${after}`,
        groups: Object.keys(names),
        next: `art_model preview {name:"${a.name}", env:"night", shots:["eye","aerial"]}; art_asset critique {name:"${a.name}"}. Edit a kind at once by its group (art_model update {name, set:{"${Object.keys(names)[0]}":{..}}}); dress again to replace, or dress {name, remove:true} to take it out; a piece looks wrong: art_asset vary {name:"${modelNameOf(prefix, Object.values(names)[0])}"}`,
      };
    },
  };
}
const r2 = (v) => Math.round(v * 100) / 100;
/** The place critique score (null when it cannot run). */
function scoreOf(engine, I, name) {
  if (I.placeCritique) { try { return I.placeCritique(engine, I.getModel(engine, name), { scoreOnly: true }) ?? null; } catch { return null; } }
  try { return engine.run('asset_critique', { name }).score ?? null; } catch { return null; }
}
