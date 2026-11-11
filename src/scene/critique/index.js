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
import { worldTriSet, meshTris } from '../geom.js';
import { placeContext, meshData } from './context.js';
import { layout, roofs, landings, stranded, repetition, scale, hierarchy, palette } from './plan.js';
import { mergedScene, viewContext, composition, sightlines, circulation } from './views.js';
import { planText, planImage, MAP_KEY } from './map.js';

export const CRITIQUE_VERSION = 'e8.2';
export const PLACE_CHECKS = ['layout', 'repetition', 'scale', 'hierarchy', 'palette', 'composition', 'sightline', 'circulation'];
const WEIGHT = { error: 15, warning: 5, info: 0 };
const SEV = { error: 0, warning: 1, info: 2 };
const ORDER = ['check', 'layout', 'circulation', 'composition', 'sightline', 'hierarchy', 'scale', 'repetition', 'palette'];
const CHAR_CAP = 2500;
const r2 = (v) => +(+v).toFixed(2);

/** Every check that reads only the plan (re-run on a fix). opts: {style, variants}. */
export function planFindings(P, opts = {}) {
  return [...layout(P), ...roofs(P), ...landings(P), ...stranded(P), ...repetition(P, opts), ...scale(P), ...hierarchy(P), ...palette(P, opts.style || null)];
}
/** The root parts of a built scene as a triangle set (scene coordinates), or null. */
export function rootOf(built) {
  if (!built.mesh || !built.mesh.triangles) return null;
  const t = meshTris(built.mesh), sh = built.shift || [0, 0, 0];
  if (sh.some((v) => v)) for (let i = 0; i < t.length; i += 3) { t[i] -= sh[0]; t[i + 1] -= sh[1]; t[i + 2] -= sh[2]; }
  return { ts: worldTriSet(t, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]), md: meshData(built.mesh) };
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
  const root = rootOf(built);
  const P = placeContext(S, def, root);
  const opts = { style: env.style || null, variants: env.variants };
  const findings = planFindings(P, opts);
  const keys0 = new Set(findings.map((f) => f.key));
  // the view checks: the merged scene, its walk areas and the eye cameras of the place preview
  const merged = mergedScene(built);
  const V = viewContext(P, merged);
  findings.push(...composition(P, V), ...sightlines(P, V), ...circulation(P, V));
  // art_model check's hard issues: one finding, fixed there
  const hard = env.hard && env.hard !== 'none' ? env.hard : null;
  if (hard) {
    const n = Object.values(hard).reduce((s, v) => s + (Number.parseInt(v, 10) || 0), 0);
    findings.push({ check: 'check', kind: 'hard', key: 'check|hard', severity: 'error', message: `art_model check finds ${n} hard issue${n === 1 ? '' : 's'} (${Object.entries(hard).map(([k, v]) => `${k} ${v}`).join(', ')}): they come first`, suggest: `art_model {action:"check", name:${JSON.stringify(def.name)}} prints each with a verified fix` });
  }
  findings.sort((a, b) => SEV[a.severity] - SEV[b.severity] || ORDER.indexOf(a.check) - ORDER.indexOf(b.check) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  // settle the fixes: the first candidate that passes every test is printed; time-bounded
  const budget = env.budgetMs ?? 2500, ts = performance.now();
  let tried = 0, verified = 0;
  for (const f of findings) {
    if (!f.cands || !f.cands.length || !env.expandFix) { delete f.cands; continue; }
    if (performance.now() - ts > budget) { f.note = 'fix not checked (time budget): the suggestion stands'; delete f.cands; continue; }
    const why = [];
    for (const c of f.cands.slice(0, 8)) {
      tried++;
      let r;
      try { r = env.expandFix(c.fix); } catch (e) { why.push(String(e.message).slice(0, 80)); continue; }
      const clean = env.checkClean(r.S, c.fix, c.mayLose);
      if (clean !== true) { why.push(clean); continue; }
      const P2 = placeContext(r.S, r.def, root);
      const f2 = planFindings(P2, opts), keys2 = new Set(f2.map((x) => x.key));
      if (keys2.has(f.key)) { why.push('the finding stays'); continue; }
      // (a new note, info only, does not refuse a fix: thinning a cluttered deck may leave an empty stretch to fill)
      const fresh = f2.filter((x) => !keys0.has(x.key) && x.severity !== 'info').map((x) => x.key);
      if (fresh.length) { why.push(`new: ${fresh[0].split('|').slice(0, 2).join(' ')}`); continue; }
      f.fix = c.fix; if (c.note) f.fix_note = c.note;
      verified++;
      break;
    }
    if (!f.fix) f.note = `no single edit passed (${why.slice(0, 2).join('; ') || 'none tried'}): the suggestion stands`;
    delete f.cands;
  }
  findings.forEach((f, i) => { f.n = i + 1; });
  // (a finding may weigh more than its severity: an empty deck, heavy clutter, every eye shot dead)
  const total = findings.reduce((s, f) => s + (f.weight ?? WEIGHT[f.severity]), 0);
  const score = Math.max(1, Math.round((100 * 85) / (85 + total)));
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
  const head = { model: def.name, kind: 'place', score: res.score, verdict: res.verdict, measures: res.measures };
  const top = all.find((f) => f.severity !== 'info');
  const fixed = all.filter((f) => f.fix);
  const next = () => {
    if (all.some((f) => f.check === 'check')) return `fix the hard issues first: art_model {action:"check", name:${name}}, then critique again`;
    if (fixed.length) {
      const ns = fixed.slice(0, 4).map((f) => f.n).join(', ');
      return `apply the fixes of finding ${ns} (verified) in one call: art_model {action:"update", name:${name}, ...fix} (merge their set / remove), then art_asset {action:"critique", name:${name}} again; look with art_model {action:"preview", name:${name}, shots:["eye","plan"], figure:true}`;
    }
    if (top) return `no verified edit: follow finding ${top.n} (${top.suggest ?? top.message}), then critique again; look with art_model {action:"preview", name:${name}, shots:["eye","plan"], figure:true}`;
    return `a good place (score ${res.score}): look at it at eye level, art_model {action:"preview", name:${name}, shots:["eye","walk"], figure:true, env:"pink_dusk"}, then export`;
  };
  const build = (n) => {
    const shown = all.slice(off, off + n).map((f) => publicFinding(f, upm));
    const left = all.length - off - shown.length;
    return {
      ...head, findings: shown,
      ...(left > 0 ? { more: left, next_page: `art_asset {action:"critique", name:${name}, offset:${off + shown.length}}` } : {}),
      ...(off === 0 ? { plan: { rows: res.plan.rows, cell_m: res.plan.cell_m, key: MAP_KEY } } : {}),
      checked: res.checked, next: next(),
    };
  };
  let n = 1, out = build(1);
  while (off + n < all.length) { const o = build(n + 1); if (JSON.stringify(o).length > CHAR_CAP) break; out = o; n++; }
  return out;
}

/** The annotated plan image of a fresh critique (_views kept). */
export function placePlanImage(res, size = 512) {
  const { merged, V, P } = res._views;
  return planImage(merged.groups, V.an, P, res.findings, size);
}
