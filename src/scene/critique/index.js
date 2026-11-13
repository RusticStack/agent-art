// Place critique (package E8): art_asset critique on a scene document. One call: a score 0-100, findings ranked
// (each with a verified fix or a worded suggestion), a small text plan, the next action. art_model check stays the
// tool for hard errors (overlaps, floating, ..); their count enters here as one finding.
//
// Checks: layout (plan.js: empty / clutter / open areas / roof tops / stair landings / stranded use objects),
// repetition, scale, hierarchy, palette (plan.js: they read the expanded scene only, so a fix is applied in memory and
// every plan check runs again on it), composition, sightline, circulation (views.js: eye shots of the place preview,
// rendered to id buffers; rays and walk areas of the preview's analysis).
//
// A printed fix is verified: applied in memory, the art_model check issues around what it changed are re-checked
// (nothing new, nothing lost that it does not name), every plan check runs again (its finding is gone, no new finding
// appears), and it is a designer's edit: a nudge bounded by the object's size (2 m or twice its size), a scale, a
// jitter on a repeat, variants, an avoid on a scatter. Anything else is a worded suggestion.
import { worldTriSet, meshTris, trisBounds } from '../geom.js';
import { applyP } from '../../model/math.js';
import { placeContext, meshData, TC, nameClass } from './context.js';
import { rootPartFacts } from './parts.js';
import { layout, roofs, landings, stranded, repetition, scale, hierarchy, palette } from './plan.js';
import { mergedScene, viewContext, composition, sightlines, circulation } from './views.js';
import { planText, planImage, MAP_KEY, MAP_GRID } from './map.js';
import { dressKit, dressCands, soloCands, soloKit, anchorsOf, mergeFixes } from './dress.js';
import { richness, richnessCap } from './richness.js';
import { planRoles } from './planroles.js';

export const CRITIQUE_VERSION = 'e8.6';
export const PLACE_CHECKS = ['layout', 'repetition', 'scale', 'hierarchy', 'palette', 'richness', 'composition', 'sightline', 'circulation'];
const WEIGHT = { error: 15, warning: 5, info: 0 };
/** A finding that may replace a heavier one after a fix (new key -> the key it follows). */
const SUCCESSOR = { 'hierarchy|dressing': 'hierarchy|undressed', 'hierarchy|few_plants': 'hierarchy|no_plants', 'hierarchy|variety': 'hierarchy|undressed' };
const SEV = { error: 0, warning: 1, info: 2 };
const ORDER = ['check', 'layout', 'circulation', 'composition', 'sightline', 'hierarchy', 'richness', 'scale', 'repetition', 'palette'];
const CHAR_CAP = 2500;
const r2 = (v) => +(+v).toFixed(2);

/** Every check that reads only the plan (re-run on a fix). opts: {style, variants}. */
export function planFindings(P, opts = {}) {
  // (Z3: richness reads the measures of layout and hierarchy, so it runs after them)
  const f = [...layout(P), ...roofs(P), ...landings(P), ...stranded(P), ...repetition(P, opts), ...scale(P), ...hierarchy(P), ...palette(P, opts.style || null)];
  return byIntent(P, [...f, ...richness(P)]);
}
/**
 * scene.intent: a deliberate design is not punished for being what it is. A street, avenue or market needs no
 * landmark and may be one level; an orchard or a formal avenue keeps its grid and rows (a note, with the variants
 * suggestion when the run is identical); an avenue may be mirror-symmetric.
 */
const SOFT = {
  street: ['no_landmark', 'flat'], avenue: ['no_landmark', 'flat', 'grid', 'posts', 'symmetry', 'no_variants'], market: ['no_landmark', 'flat'],
  orchard: ['grid', 'posts', 'no_variants'], landing: ['no_landmark'],
};
export function byIntent(P, findings) {
  const intent = P.S.spec.intent, soft = SOFT[intent];
  if (!soft) return findings;
  for (const f of findings) if (soft.includes(f.kind) && f.severity !== 'info') { f.severity = 'info'; delete f.weight; f.message = `${f.message} (fine for a ${intent})`; }
  return findings;
}
/** The root parts of a built scene as a triangle set (scene coordinates), or null. */
export function rootOf(built, upm = 32) {
  if (!built.mesh || !built.mesh.triangles) return null;
  const t = meshTris(built.mesh), sh = built.shift || [0, 0, 0];
  if (sh.some((v) => v)) for (let i = 0; i < t.length; i += 3) { t[i] -= sh[0]; t[i + 1] -= sh[1]; t[i + 2] -= sh[2]; }
  const md = meshData(built.mesh);
  // F2: what the root parts are (part types, sizes), so a place built as one model is judged by what is in it
  const parts = rootPartFacts(built, t, md.tcls, TC.emissive, upm, nameClass, planRoles(built.def));
  // Z3: a backdrop (the far blocks of a plan's skyline zone) is no floor, no landmark and no clutter of the place: its
  // triangles are folded onto one point of the place, so the floor grid, the levels and the tall clusters leave it out
  const far = parts.filter((p) => p.cat === 'backdrop');
  if (far.length) {
    const hide = new Uint8Array(t.length / 9);
    for (const p of far) for (const k of p.tris) hide[k] = 1;
    let a = 0;
    while (a < hide.length && hide[a]) a++;
    const q = a < hide.length ? [t[a * 9], t[a * 9 + 1], t[a * 9 + 2]] : [0, 0, 0];
    for (let k = 0; k < hide.length; k++) if (hide[k]) for (let v = 0; v < 9; v += 3) { t[k * 9 + v] = q[0]; t[k * 9 + v + 1] = q[1]; t[k * 9 + v + 2] = q[2]; }
  }
  const ts = worldTriSet(t, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  // (the light parts that have no triangles keep a light marker)
  const lightMarkers = (built.markers || []).filter((k) => k.kind === 'light' && !k.instance && k.pos).map((k) => [k.pos[0] - sh[0], k.pos[2] - sh[2]]);
  // Z3 (P2): the walk areas the root parts mark (a platform, a deck, a terrace), read like the walk areas of a placed
  // ground model, so a place built as one model and the same place placed as a ground model measure ONE floor
  const walk = (built.markers || []).filter((k) => k.kind === 'walk' && !k.instance && k.pos && (k.data?.kind ?? 'walk') !== 'seat' && k.data?.w > 0 && k.data?.d > 0).map((k) => {
    const d0 = k.dir || [0, 0, 1], L = Math.hypot(d0[0], d0[1], d0[2]) || 1;
    return { pos: [k.pos[0] - sh[0], k.pos[1] - sh[1], k.pos[2] - sh[2]], dir: [d0[0] / L, d0[1] / L, d0[2] / L], w: Number(k.data.w), d: Number(k.data.d), room: k.data.room ?? null, of: 'root parts' };
  });
  return { ts, md, parts, lightMarkers, walk };
}

/**
 * E5: what stands inside a placed ground or deck model counts like the root parts of a one-model place. Each ground /
 * deck placement's model is built on its own (subBuild(name) -> an instances build with part indices), its root part
 * facts (F2 rootPartFacts, with their size gates) are moved by the placement and merged with the scene's own root.
 * -> a root record like rootOf's, or the scene's root unchanged when nothing is placed as ground.
 */
const SUB_ROOTS = new Map();
export function placeRoot(built, subBuild, upm = built.scene?.upm ?? 32) {
  const own = rootOf(built, upm), S = built.scene;
  if (!subBuild || !S || !S.objects) return own;
  const grounds = S.objects.filter((o) => (!!o.ground || (!!S.ground && o.groups.includes(S.ground))) && !o.float).slice(0, 8);
  if (!grounds.length) return own;
  const placed = [], lights = [];
  for (const o of grounds) {
    let sub;
    try {
      const def = subBuild.def(o.model);
      const key = def ? `${o.model}|${JSON.stringify(def)}` : null;
      sub = key && SUB_ROOTS.get(key);
      if (!sub) {
        const b = subBuild.build(o.model);
        sub = b ? rootOf(b, upm) : null;
        if (key && sub) { SUB_ROOTS.set(key, sub); if (SUB_ROOTS.size > 8) SUB_ROOTS.delete(SUB_ROOTS.keys().next().value); }
      }
    } catch { sub = null; }
    if (!sub || !sub.parts.length) continue;
    // the sub model's triangles in scene space: its nest scale, the placement matrix, then lined up with the placed box
    const nk = S.info(o.model).nk || 1, src = sub.ts.t, t = new Float64Array(src.length);
    for (let i = 0; i < src.length; i += 3) { const q = applyP(o.M, [src[i] * nk, src[i + 1] * nk, src[i + 2] * nk]); t[i] = q[0]; t[i + 1] = q[1]; t[i + 2] = q[2]; }
    const tb = trisBounds(t), ob = S.boxOf(o), d = [0, 1, 2].map((k) => (ob.min[k] + ob.max[k]) / 2 - (tb.min[k] + tb.max[k]) / 2);
    if (d.some((v) => Math.abs(v) > 1e-6)) for (let i = 0; i < t.length; i += 3) { t[i] += d[0]; t[i + 1] += d[1]; t[i + 2] += d[2]; }
    const mv = (x, z) => { const q = applyP(o.M, [x * nk, 0, z * nk]); return [q[0] + d[0], q[2] + d[2]]; };
    for (const p of sub.parts) {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (const k of p.tris) for (let v = 0; v < 9; v += 3) for (let q = 0; q < 3; q++) { const w = t[k * 9 + v + q]; if (w < min[q]) min[q] = w; if (w > max[q]) max[q] = w; }
      // (t9: the triangles its tris index; the scene's own root mesh does not hold them, the ground object draws them)
      placed.push({ ...p, i: `${o.name}/${p.i}`, name: `${o.name}/${p.name}`, t9: t, md9: sub.md, box: { min, max }, ...(p.centres ? { centres: p.centres.map(([x, z]) => mv(x, z)) } : {}), placed: o.name });
    }
    for (const [x, z] of sub.lightMarkers || []) lights.push(mv(x, z));
  }
  if (!placed.length) return own;
  return own ? { ...own, parts: [...own.parts, ...placed], lightMarkers: [...own.lightMarkers, ...lights] } : { ts: null, md: null, parts: placed, lightMarkers: lights, placedOnly: true };
}

/** A model edit applied in memory and built again: {S, def, root} (env.rebuild(fix) -> {built, def}). */
function rebuilt(env, fix) {
  const r = env.rebuild(fix);
  return { S: r.built.scene, def: r.def, root: placeRoot(r.built, env.subBuild, r.built.scene.upm) };
}
/**
 * The whole critique of a built scene. env: {built (instances build: scene, mesh, instances, markers), def (stored),
 * style (project style | null), variants(name) -> count, hard ({<issue>: n} of art_model check | 'none'), expandFix(fix)
 * -> {S, def} (the scene with the fix applied, in memory), checkClean(S2, fix) -> true | why, budgetMs}.
 * -> {score, verdict, findings (ranked, fixes settled), measures, plan (text), checked, ms}
 */
export function placeCritique(env) {
  const t0 = performance.now();
  const { built, def } = env, S = built.scene;
  const root = placeRoot(built, env.subBuild, S.upm);
  const P = placeContext(S, def, root);
  const opts = { style: env.style || null, variants: env.variants };
  const findings = planFindings(P, opts);
  const keys0 = new Set(findings.map((f) => f.key));
  const W = (f) => f.weight ?? WEIGHT[f.severity];
  const W0 = findings.reduce((t, f) => t + W(f), 0);
  // constructive fixes (dress.js): planting, lamps, benches, a grove, a landmark, a pile spread out; tried after the
  // finding's own candidates
  if (env.expandFix) {
    // (a one-model place has no placements to add to: its edits add parts to the model, rebuilt in memory)
    const dc = P.solo ? (env.rebuild ? soloCands(P, P._bare || null, soloKit(env.library || [])) : {}) : dressCands(P, dressKit(P, env.library || [], env.variants || (() => 1)), P._bare || null);
    for (const f of findings) if (dc[f.kind]) f.cands = [...(f.cands || []), ...dc[f.kind]];
  }
  // the view checks: the merged scene, its walk areas and the eye cameras of the place preview
  const merged = mergedScene(built);
  const V = viewContext(P, merged);
  findings.push(...byIntent(P, [...composition(P, V), ...sightlines(P, V), ...circulation(P, V)]));
  // art_model check's hard issues: one finding, fixed there
  const hard = env.hard && env.hard !== 'none' ? env.hard : null;
  if (hard) {
    const n = Object.values(hard).reduce((s, v) => s + (Number.parseInt(v, 10) || 0), 0);
    // (when check has no verified fix for its first issues, the edit is worded here and the next action moves on)
    const top3 = env.hardTop || [], fixable = !top3.length || top3.some((x) => x.fix);
    const nm = JSON.stringify(def.name), h0 = top3.find((x) => !x.fix);
    const manual = !h0 ? '' : h0.issue === 'overlap' && h0.a && h0.b
      ? `move ${h0.a} about ${r2((h0.depth_m || 0.5) + 0.3)} m clear of ${h0.b} by hand: art_model {action:"update", name:${nm}, set:{${JSON.stringify(String(h0.a).replace(/ \(.*$/, ''))}:{move:[dx,0,dz]}}}, or remove one of them`
      : `${h0.issue} of ${h0.a ?? 'a part'}: ${h0.hint ?? 'move or remove it by hand'}`;
    findings.push({ check: 'check', kind: 'hard', key: 'check|hard', severity: 'error', weight: 15 + Math.min(20, 2 * (n - 1)), manual: !fixable, message: `art_model check finds ${n} hard issue${n === 1 ? '' : 's'} (${Object.entries(hard).map(([k, v]) => `${k} ${v}`).join(', ')})${fixable ? ': they come first' : ': no verified fix, a hand edit'}`, suggest: fixable ? `art_model {action:"check", name:${nm}} prints each with a verified fix` : manual });
  }
  findings.sort((a, b) => SEV[a.severity] - SEV[b.severity] || ORDER.indexOf(a.check) - ORDER.indexOf(b.check) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  // settle the fixes: the first candidate that passes every test is printed; time-bounded
  const budget = env.budgetMs ?? (P.solo ? 12000 : 2500), ts = performance.now();
  let tried = 0, verified = 0;
  const addNames = new Set(), lanes = new Set(), chosen = new Map(), anchors = [], gap = 8 * P.upm * P.k;
  // (constructive edits are judged on top of the ones already chosen: the agent pastes them together)
  const acc = []; let Wacc = W0, keysAcc = new Set(keys0);
  for (const f of findings) {
    if (!f.cands || !f.cands.length || !env.expandFix) { delete f.cands; continue; }
    if (performance.now() - ts > budget) { f.note = 'fix not checked (time budget): the suggestion stands'; delete f.cands; continue; }
    const why = [];
    for (const c of f.cands.slice(0, 10)) {
      // (one edit per finding; the same edit or a clashing new name is not printed twice)
      const js = JSON.stringify(c.fix), names = (c.fix.add || []).map((p) => p.name);
      if (chosen.has(js)) { why.push(`the fix of finding ${chosen.get(js)} covers it`); continue; }
      if (names.some((n) => addNames.has(n))) continue;
      // (a one-model place: plants, seats and the like stand in one row along the edge; lamps in theirs)
      if (c.lane && lanes.has(c.lane)) { why.push('the same row as another printed edit'); continue; }
      // (two dressing edits never land on the same spot: applied together they would collide)
      const an = c.root ? [] : anchorsOf(c.fix);
      if (an.some(([x, z]) => anchors.some(([a, b]) => Math.hypot(a - x, b - z) < gap))) { why.push('too close to another printed edit'); continue; }
      tried++;
      let r;
      const trial = c.grow && acc.length ? mergeFixes([...acc, c.fix]) : c.fix;
      // (a model edit rebuilds the model: its root parts are read again; the scene check has nothing to say about parts)
      try { r = c.root ? rebuilt(env, trial) : env.expandFix(trial); } catch (e) { why.push(String(e.message).slice(0, 80)); continue; }
      const clean = c.root ? true : env.checkClean(r.S, trial, c.mayLose);
      if (clean !== true) { why.push(clean); continue; }
      const P2 = placeContext(r.S, r.def, r.root || root);
      const f2 = planFindings(P2, opts), keys2 = new Set(f2.map((x) => x.key));
      if (c.grow) {
        // a constructive edit: the place must score better, its own finding must go or weigh less
        const same = f2.find((x) => x.key === f.key), W2 = f2.reduce((t, x) => t + W(x), 0);
        if (same && W(same) >= W(f)) { why.push('the finding stays'); continue; }
        if (W2 >= Wacc) { why.push('no better overall'); continue; }
      } else if (keys2.has(f.key)) { why.push('the finding stays'); continue; }
      // (every printed fix raises the score: a lamp grid turned into a line must not leave an emptier place behind)
      else if (f2.reduce((t, x) => t + W(x), 0) > W0 - (W(f) > 0 ? 1 : 0)) { why.push('no better overall'); continue; }
      // (a new note, info only, does not refuse a fix: thinning a cluttered deck may leave an empty stretch to fill)
      // (a lighter successor is not new: "no seating, no lights" after "nothing at human scale" is dressed)
      const base = c.grow ? keysAcc : keys0;
      const fresh = f2.filter((x) => !base.has(x.key) && !keys0.has(x.key) && x.severity !== 'info' && !(SUCCESSOR[x.key] && keys0.has(SUCCESSOR[x.key]))).map((x) => x.key);
      if (fresh.length) { why.push(`new: ${fresh[0].split('|').slice(0, 2).join(' ')}`); continue; }
      f.fix = c.fix; if (c.note) f.fix_note = c.note;
      chosen.set(js, f.n ?? findings.indexOf(f) + 1); for (const n of names) addNames.add(n);
      anchors.push(...an); if (c.lane) lanes.add(c.lane);
      if (c.grow) { f.grow = true; acc.push(c.fix); Wacc = f2.reduce((t, x) => t + W(x), 0); keysAcc = new Set([...keysAcc, ...keys2]); }
      verified++;
      break;
    }
    if (!f.fix) f.note = `no single edit passed (${why.slice(0, 2).join('; ') || 'none tried'}): the suggestion stands`;
    delete f.cands;
  }
  // every printed fix together, as the next action pastes them: art_model check stays clean, or the last
  // constructive edits are dropped (at most three)
  if (env.expandFix) for (let tries = 0; tries < 3; tries++) {
    const withFix = findings.filter((f) => f.fix);
    if (withFix.length < 2 || !withFix.some((f) => f.grow)) break;
    const all = mergeFixes(withFix.map((f) => f.fix));
    let ok;
    try {
      if (P.solo) { rebuilt(env, all); ok = true; } // (model edits: they must build together)
      else { const r = env.expandFix(all); ok = env.checkClean(r.S, all, withFix.flatMap((f) => f.mayLose || [])); }
    } catch (e) { ok = String(e.message).slice(0, 80); }
    if (ok === true) break;
    const last = withFix.filter((f) => f.grow).pop();
    last.note = `its edit clashes with the other printed fixes applied together (${ok}): apply it after them, then critique again`; delete last.fix; delete last.fix_note; verified--;
  }
  findings.forEach((f, i) => { f.n = i + 1; delete f.grow; });
  // (a finding may weigh more than its severity: an empty deck, heavy clutter, every eye shot dead)
  const total = findings.reduce((s, f) => s + (f.weight ?? WEIGHT[f.severity]), 0);
  // Z3 (P1 / P6): the defect score (100 = no defect found) is held under the cap its richness allows (richness.js): a
  // slab with boxes, lamps and benches has no defect and is still not a good place
  const defects = Math.max(1, Math.round((100 * 85) / (85 + total)));
  const cap = richnessCap(P.measures.richness?.score ?? 100);
  P.measures.defects = defects;
  if (P.measures.richness) P.measures.richness.cap = cap;
  const score = Math.min(defects, cap);
  const verdict = findings.some((f) => f.severity === 'error') ? 'fail' : findings.some((f) => f.severity === 'warning') ? 'needs_work' : 'pass';
  const plan = planText(P, findings);
  return { score, verdict, findings, measures: P.measures, plan, checked: PLACE_CHECKS, verify: { tried, verified }, ms: Math.round(performance.now() - t0), _views: { merged, V, P } };
}

/** A finding as printed: lengths in metres, the fix as the update fields (stored units). */
function publicFinding(f, upm) {
  const msg = f.message.length > 320 ? `${f.message.slice(0, 317)}...` : f.message;
  return { n: f.n, check: f.check, severity: f.severity, message: msg, ...(f.at ? { at_m: f.at.map((v) => r2(v / upm)) } : {}), ...(f.fix ? { fix: f.fix, ...(f.fix_note ? { fix_note: f.fix_note } : {}) } : { suggest: f.suggest }), ...(f.note && !f.fix ? { note: f.note } : {}) };
}
/**
 * One page of a critique (about 2,500 characters): page 1 has the plan; offset:n starts at finding n + 1.
 * res = placeCritique's result (or its cached copy without _views).
 */
export function placePage(res, def, upm, offset = 0) {
  const name = JSON.stringify(def.name), all = res.findings;
  const off = Math.max(0, Math.min(all.length, Number(offset) || 0));
  // (eye shots as one short line each: sky / floor / things and the focal point)
  // (richness as one short line: the score, the cap it puts on the place score, the seven cues)
  const rc = res.measures.richness;
  const ms = { ...res.measures, ...(rc ? { richness: `${rc.score} (score cap ${rc.cap}): ${Object.entries(rc.cues).map(([k, v]) => `${k} ${v}`).join(' ')}` } : {}), ...(res.measures.eye ? { eye: res.measures.eye.map((e) => `${e.shot}: sky ${Math.round(e.sky * 100)}% floor ${Math.round(e.floor * 100)}% things ${Math.round(e.things * 100)}%${e.focal ? ` focal ${e.focal}` : ''}`) } : {}) };
  const head = { model: def.name, kind: 'place', score: res.score, verdict: res.verdict, measures: ms };
  const top = all.find((f) => f.severity !== 'info');
  const fixed = all.filter((f) => f.fix);
  const next = () => {
    const hardF = all.find((f) => f.check === 'check');
    if (hardF && !hardF.manual) return `fix the hard issues first: art_model {action:"check", name:${name}}, then critique again`;
    const pre = hardF ? `finding ${hardF.n} needs a hand edit (${hardF.suggest}); meanwhile ` : '';
    if (fixed.length) {
      const ns = fixed.map((f) => f.n).join(', ');
      return `${pre}apply the fixes of finding ${ns} (verified) in one call: art_model {action:"update", name:${name}, ...fix} (merge their set / add / remove), then art_asset {action:"critique", name:${name}} again; look with art_model {action:"preview", name:${name}, shots:["eye","plan"], figure:true}`;
    }
    const top2 = all.find((f) => f.severity !== 'info' && f.check !== 'check');
    if (hardF && top2) return `${pre}follow finding ${top2.n} (${top2.suggest ?? top2.message}), then critique again`;
    if (hardF) return `${pre.replace(/; meanwhile $/, '')}, then critique again`;
    if (top) return `no verified edit: follow finding ${top.n} (${top.suggest ?? top.message}), then critique again; look with art_model {action:"preview", name:${name}, shots:["eye","plan"], figure:true}`;
    return `a good place (score ${res.score}): look at it at eye level, art_model {action:"preview", name:${name}, shots:["eye","walk"], figure:true, env:"pink_dusk"}, then export`;
  };
  const planOf = { rows: res.plan.rows, origin_m: res.plan.origin_m, cell_m: res.plan.cell_m, grid: MAP_GRID, key: MAP_KEY };
  const build = (n, plan, o0 = off) => {
    const shown = all.slice(o0, o0 + n).map((f) => publicFinding(f, upm));
    const left = all.length - o0 - shown.length;
    return {
      ...head, findings: shown,
      ...(left > 0 ? { more: left, next_page: `art_asset {action:"critique", name:${name}, offset:${o0 + shown.length}}` } : {}),
      ...(plan ? { plan: planOf } : {}),
      checked: res.checked, next: next(),
    };
  };
  // page 1 always carries the top three findings (with their fixes) and the next action; the plan joins it when it
  // still fits, else it opens page 2
  const first = Math.min(3, all.length);
  const planOnFirst = JSON.stringify(build(first, true, 0)).length <= CHAR_CAP;
  const p1n = (() => { let n = first; while (n < all.length && JSON.stringify(build(n + 1, planOnFirst, 0)).length <= CHAR_CAP) n++; return n; })();
  const plan = off === 0 ? planOnFirst : !planOnFirst && off === p1n;
  let n = off === 0 ? p1n : 1, out = build(n, plan);
  if (off !== 0) while (off + n < all.length) { const o = build(n + 1, plan); if (JSON.stringify(o).length > CHAR_CAP) break; out = o; n++; }
  return out;
}

/** The annotated plan image of a fresh critique (_views kept). */
export function placePlanImage(res, size = 512) {
  const { merged, V, P } = res._views;
  return planImage(merged.groups, V.an, P, res.findings, size);
}
