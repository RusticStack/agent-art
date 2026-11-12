// art_asset dress (E5): one call dresses a place with a named set (src/scene/dressing.js). The op designs the set's
// pieces that are missing (art_asset design, a fixed seed per piece so a second dress reuses them), plans the
// placements on the place, adds them as one art_model update (a group per kind of piece), then removes the pieces
// art_model check flags (at most two rounds). The reply: what was added, the critique score before and after, next.
import { isScene } from './expand.js';
import { placeContext } from './critique/context.js';
import { rootOf } from './critique/index.js';
import { SETS, SET_NAMES, SET_OF_INTENT, planSet, pieceOf, modelNameOf } from './dressing.js';
import { archetypeIds } from '../archetype/index.js';
import { LANGUAGE_IDS } from '../archetype/languages.js';
import { nearestOption } from '../model/options.js';

const near = (x, list) => { const n = typeof x === 'string' ? nearestOption(x, new Set(list)) : null; return n ? ` (did you mean "${n}"?)` : ''; };

/** I: {getModel, build, saveModel} from modelops.js. */
export function dressOps(I) {
  return {
    /** art_asset dress {name, set?, seed?, language?, prefix?, project?, replace?} */
    asset_dress(a) {
      const def = I.getModel(this, a.name);
      if (!isScene(def)) throw new Error(`dress: "${a.name}" is not a scene (a model whose parts place other models: art_help {topic:"places"}); dress a place, then critique it`);
      const set = a.set ?? SET_OF_INTENT[def.scene?.intent] ?? 'plaza';
      if (!SETS[set]) throw new Error(`dress: unknown set ${JSON.stringify(set)}${near(set, SET_NAMES)} (sets: ${SET_NAMES.join(', ')})`);
      if (a.language !== undefined && !LANGUAGE_IDS.includes(a.language)) throw new Error(`dress: unknown language ${JSON.stringify(a.language)}${near(a.language, LANGUAGE_IDS)} (languages: ${LANGUAGE_IDS.join(', ')})`);
      if (a.prefix !== undefined && !/^[a-z][a-z0-9_]{0,24}$/.test(String(a.prefix))) throw new Error('dress: prefix must be lower_snake_case, up to 25 characters (the set\'s models are named <prefix>_bench, <prefix>_lamp ..)');
      const project = a.project ?? def.project ?? undefined;
      const prefix = a.prefix ?? `${set}`;
      const language = a.language ?? (project ? undefined : SETS[set].language);
      const seed = a.seed ?? 1;
      const before = scoreOf(this, a.name);
      // 1. the pieces: reuse the set's models, design the missing ones (registered archetypes only)
      const ids = new Set(archetypeIds());
      const made = [], reused = [], heights = {}, fails = [];
      const has = (k) => { try { I.getModel(this, modelNameOf(prefix, k)); return true; } catch { return false; } };
      const avail = (k) => {
        const pc = pieceOf(k), name = modelNameOf(prefix, k);
        if (!ids.has(pc.archetype)) return false;
        if (has(k) && !a.replace) { if (!reused.includes(name)) reused.push(name); return true; }
        try {
          this.run('asset_design', { name, archetype: pc.archetype, choices: { ...pc.choices, ...(language ? { language } : {}) }, seed: seed + Object.keys(pieceOf).length, replace: true, ...(project ? { project } : {}) });
          made.push(name);
          return true;
        } catch (e) { fails.push(`${k}: ${e.message.slice(0, 160)}`); return false; }
      };
      // 2. the plan on the place as the critique reads it
      const built = I.build(this, def, { instances: true });
      const P = placeContext(built.scene, def, rootOf(built));
      const plan = planSet(P, set, avail, { heights });
      // 3. one update: a group per kind of piece
      const used = new Set(JSON.stringify(def.parts).match(/"name":"[^"]+"/g) || []);
      const fresh = (base) => { let n = base, i = 2; while (used.has(`"name":"${n}"`)) n = `${base}_${i++}`; used.add(`"name":"${n}"`); return n; };
      const add = [], names = {};
      for (const [k, list] of Object.entries(plan.groups)) {
        if (!list.length) continue;
        const g = fresh(`${prefix}_${/(ch|sh|s|x)$/.test(k) ? `${k}es` : `${k}s`}`);
        names[g] = k;
        add.push({ type: 'group', name: g, parts: list.map((p, i) => ({ type: 'model', model: modelNameOf(prefix, k), name: fresh(`${g}_${i + 1}`), at: [p.at[0], 0, p.at[1]], facing: p.facing })) });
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
      const after = scoreOf(this, a.name);
      const final = I.getModel(this, a.name);
      const counts = {};
      for (const p of final.parts) if (p.type === 'group' && names[p.name]) counts[names[p.name]] = (counts[names[p.name]] || 0) + (p.parts || []).length;
      return {
        model: a.name, set, ...(language ? { language } : {}),
        added: counts,
        models: { designed: made, reused },
        ...(removed ? { removed_by_check: removed } : {}),
        ...(plan.notes.length ? { skipped: plan.notes.join('; ') } : {}),
        ...(fails.length ? { design_failed: fails.slice(0, 3) } : {}),
        score: before === null || after === null ? undefined : `${before} -> ${after}`,
        groups: Object.keys(names),
        next: `art_model preview {name:"${a.name}", env:"pink_dusk", shots:["eye","aerial"]}; art_asset critique {name:"${a.name}"}. Edit a kind at once by its group (art_model update {name, set:{"${Object.keys(names)[0]}":{..}}}); a piece looks wrong: art_asset vary {name:"${modelNameOf(prefix, Object.values(names)[0])}"} or design it again with your choices`,
      };
    },
  };
}
/** The place critique score (null when it cannot run). */
function scoreOf(engine, name) {
  try { return engine.run('asset_critique', { name }).score ?? null; } catch { return null; }
}
