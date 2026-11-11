// art_project brief / review (G1): the style brief an orchestrator pastes into each subagent's prompt,
// and the set review of every 3D model in a styled project: palette use across the set, outliers by
// style distance, models not critiqued since their last change, and one contact sheet of the set under
// one lighting (the three.js preview when a browser is available, else the software preview).
//
// Mounted into MODEL_OPS by modelops.js (it builds models). Read-only.
import { READ_ONLY } from './activity.js';
import { decodePNG, encodePNG } from './png.js';
import { packImages } from './sheet.js';
import { toInternal, isSmooth, CLASSES } from './model/style.js';
import { runCritique, scoreOf } from './asset/critique/index.js';
import { critiqueBuild } from './asset/ops.js';
import { projectOf, resolveDef, styleBrief, critiqueNote, BRIEF_MAX, ROLES } from './projectstyle.js';

for (const op of ['project_brief', 'project_review']) READ_ONLY.add(op);

/** Models per review page (one 3 x 3 sheet). */
export const REVIEW_PAGE = 9;
/** Outlier: style distance over this, and over twice the set's median distance. */
export const OUTLIER_MIN = 0.3;
/** Outlier too: a style score under this (a model far from the style itself, however the set looks). */
export const OUTLIER_SCORE = 80;
/** Contact sheet: one size and one backdrop for every model (the mid grey of the V1 contrast rules). */
const SHEET_SIZE = 288, BACKDROP = '#767b84', BACK_RGB = [0x76, 0x7b, 0x84];
const MAIN = ['base', 'secondary', 'accent', 'dark'];
const pc = (v) => `${Math.round((v || 0) * 100)}%`;
const r2 = (v) => Math.round(v * 100) / 100;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };

/** Style features of one model judged against project P (cached by model version and style revision). */
function features(engine, I, def, P) {
  if (!engine._styleFeat) engine._styleFeat = new Map();
  // (keyed by the style's revision, which never restarts, and its content: a style deleted and set again)
  const key = `${def.name}|${def.updated ?? ''}|${P.name}|${P.style.revision}|${JSON.stringify(P.style)}`;
  const hit = engine._styleFeat.get(def.name);
  if (hit && hit.key === key) return hit.f;
  let f;
  try {
    const own = projectOf(engine, def);
    let idef = toInternal(own ? resolveDef(def, own).def : def);
    // (a model of another project is judged against this one's roles, not its own project's)
    if (own && own.name !== P.name) { idef = { ...idef }; delete idef._project_roles; }
    const built = critiqueBuild(I, engine, idef);
    // the style check alone, judged against the reviewing project (no fix search: the review shows no fixes)
    const r = runCritique(idef, built, { checks: ['style'], style: 'smooth', projectStyle: P, budget_ms: 6000 });
    const m = r.metrics?.style;
    if (!m) f = { error: (r.skipped || []).map((s) => s.why).join('; ') || 'style check did not run' };
    else {
      const roles = m.roles || {};
      f = {
        roles, raw: m.raw_share, off: m.off_share, L: m.mean_L, C: m.mean_C, details: m.per_m2, limit: m.detail_limit, materials: m.materials,
        triangles: m.triangles, findings: (r.issues || []).filter((x) => x.id === 'style' && x.severity !== 'info').map((x) => x.measure?.kind),
        style_score: scoreOf(m.penalty || 0),
        vec: [...MAIN.map((k) => roles[k] || 0), ROLES.filter((k) => !MAIN.includes(k)).reduce((s, k) => s + (roles[k] || 0), 0), 2 * (m.off_share || 0), (m.mean_L || 0) / 100, (m.mean_C || 0) / 100, 0.5 * Math.min(3, (m.per_m2 || 0) / Math.max(0.01, m.detail_limit || 1)) / 3],
      };
    }
  } catch (e) { f = { error: String(e.message).split('\n')[0] }; }
  engine._styleFeat.set(def.name, { key, f });
  return f;
}
const dist = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0);
/** The two features that pull a model farthest from the centre, in words. */
function whyFar(f, c) {
  const names = ['base share', 'secondary share', 'accent share', 'dark share', 'other roles', 'off-palette colour', 'lightness', 'saturation', 'detail density'];
  return f.vec.map((v, i) => [i, Math.abs(v - c[i]), v - c[i]]).sort((a, b) => b[1] - a[1]).slice(0, 2).filter(([, d]) => d > 0.04)
    .map(([i, , s]) => `${names[i]} ${s > 0 ? 'higher' : 'lower'}${i === 5 ? ` (${pc(f.off)} of its surface)` : i === 6 ? ` (L* ${f.L})` : i === 7 ? ` (chroma ${f.C})` : i === 8 ? ` (${f.details} per m2, limit ${f.limit})` : i < 4 ? ` (${pc(f.roles[MAIN[i]])})` : ''}`).join(', ');
}

/** I: {models(engine), getModel(engine, name), build(engine, def, opts), preview(engine, a) -> reply | Promise}. */
export function projectStyleOps(I) {
  return {
    /** art_project brief {name, class?}: the compact style brief (under BRIEF_MAX characters). */
    project_brief(a) {
      const p = this.getProject(a.name ?? a.project);
      if (!p.style) throw new Error(`project "${p.name}" has no 3D style: art_project update {name:"${p.name}", style:"clean_frontier"} (presets: clean_frontier, corporate_orbital, industrial_utility, military_matte)`);
      if (a.class !== undefined && !CLASSES[a.class]) throw new Error(`brief: class must be one of ${Object.keys(CLASSES).join(', ')}`);
      const brief = styleBrief(p.name, p.style, a.class ?? null);
      return { project: p.name, style: `${p.style.preset} r${p.style.revision}`, brief, chars: brief.length, next: `paste the brief into every subagent's prompt (under ${BRIEF_MAX} characters); review the set with art_project {action:"review", name:"${p.name}"}` };
    },
    /** art_project review {name, offset?, models?:[outside models to compare], sheet?:false (no contact sheet) | "software" (the software preview)}. */
    project_review(a) {
      const p = this.getProject(a.name ?? a.project);
      if (!p.style) throw new Error(`project "${p.name}" has no 3D style: art_project update {name:"${p.name}", style:"clean_frontier"} first`);
      const P = { name: p.name, style: p.style };
      const all = [...I.models(this).values()].filter((d) => d.project === p.name).sort((x, y) => x.name.localeCompare(y.name));
      const extra = [].concat(a.models || []).map(String).filter((n) => !all.some((d) => d.name === n)).map((n) => I.getModel(this, n));
      if (!all.length && !extra.length) return { project: p.name, assets: 0, next: `no models in "${p.name}" yet: art_model create {name, style:"smooth", project:"${p.name}", parts} (art_project brief {name:"${p.name}"} gives the style brief)` };
      const rows = [...all.map((d) => ({ d, member: true })), ...extra.map((d) => ({ d, member: false }))];
      for (const r of rows) r.f = isSmooth(r.d) ? features(this, I, r.d, P) : { error: 'pixel style (the project style judges smooth models)' };
      const ok = rows.filter((r) => !r.f.error && r.member);
      const centre = ok.length ? ok[0].f.vec.map((_, i) => median(ok.map((r) => r.f.vec[i]))) : null;
      for (const r of rows) if (!r.f.error && centre) r.dist = dist(r.f.vec, centre);
      const med = median(ok.map((r) => r.dist));
      const cut = Math.max(OUTLIER_MIN, 2 * med);
      // (no member judged yet: no centre, so only the style score marks an outlier)
      const far = (r) => r.dist !== undefined && r.dist > cut;
      const outliers = rows.filter((r) => !r.f.error && (far(r) || r.f.style_score < OUTLIER_SCORE)).sort((x, y) => x.f.style_score - y.f.style_score || (y.dist ?? 0) - (x.dist ?? 0))
        .map((r) => ({ model: r.d.name, ...(r.member ? {} : { outside: true }), distance: r.dist !== undefined ? r2(r.dist) : null, style_score: r.f.style_score, why: [far(r) && centre ? whyFar(r.f, centre) : '', r.f.style_score < OUTLIER_SCORE ? `style score ${r.f.style_score} (${[...new Set(r.f.findings)].join(', ')})` : ''].filter(Boolean).join('; ') || 'overall mix' }));
      // palette use across the members
      const palette = {};
      for (const k of ROLES) {
        const users = ok.filter((r) => (r.f.roles[k] || 0) > 0.01);
        if (users.length) palette[k] = `${users.length}/${ok.length} models, mean ${pc(users.reduce((s, r) => s + r.f.roles[k], 0) / users.length)}`;
      }
      const offUsers = ok.filter((r) => r.f.off > 0.005);
      const notCrit = all.filter((d) => isSmooth(d)).filter((d) => { const n = critiqueNote(this, d.name); return !n || n.updated !== (d.updated ?? null) || (n.revision !== null && n.revision !== p.style.revision); }).map((d) => d.name);
      const offset = Math.max(0, Math.floor(Number(a.offset) || 0));
      const page = rows.slice(offset, offset + REVIEW_PAGE);
      const line = (r) => (r.f.error ? `${r.d.name}${r.member ? '' : ' (outside)'}: not judged (${r.f.error})`
        : `${r.d.name}${r.member ? '' : ' (outside the project)'}: style ${r.f.style_score}${r.dist !== undefined ? `, distance ${r2(r.dist)}` : ''}; ${MAIN.map((k) => `${k} ${pc(r.f.roles[k])}`).join(' ')}; off-palette ${pc(r.f.off)}; L* ${r.f.L}; ${r.f.details}/m2 details (limit ${r.f.limit}); ${r.f.materials} materials${r.f.findings.length ? `; findings: ${[...new Set(r.f.findings)].join(', ')}` : ''}`);
      const more = rows.length - offset - page.length;
      const out = {
        project: p.name, style: `${p.style.preset} r${p.style.revision}`, assets: all.length, ...(extra.length ? { compared: extra.map((d) => d.name) } : {}),
        set: {
          palette, off_palette: offUsers.length ? `${offUsers.length}/${ok.length}: ${offUsers.slice(0, 6).map((r) => `${r.d.name} ${pc(r.f.off)}`).join(', ')}` : 'none',
          outliers: outliers.slice(0, 10), outlier_rule: `distance over max(${OUTLIER_MIN}, 2 x median ${r2(med)}) from the set centre, or style score under ${OUTLIER_SCORE}`,
          not_critiqued: notCrit.slice(0, 20), ...(notCrit.length > 20 ? { not_critiqued_more: notCrit.length - 20 } : {}),
        },
        models: page.map(line), ...(offset ? { offset } : {}), ...(more > 0 ? { more } : {}),
      };
      const tail = () => {
        const hints = [];
        if (outliers.length) hints.push(`critique the outliers first: art_asset {action:"critique", name:"${outliers[0].model}"}`);
        if (notCrit.length) hints.push(`${notCrit.length} model${notCrit.length === 1 ? '' : 's'} not critiqued since the last change (${notCrit.slice(0, 3).join(', ')})`);
        if (more > 0) hints.push(`next page: art_project {action:"review", name:"${p.name}", offset:${offset + page.length}}`);
        if (!ok.length) hints.push(`no model of "${p.name}" is judged yet, so there is no set to compare with: the style scores judge each model against the style alone`);
        return hints.length ? hints.join('; ') : 'the set reads as one style; re-run after changes';
      };
      if (a.sheet !== undefined && a.sheet !== true && a.sheet !== false && a.sheet !== 'software') throw new Error(`review: sheet must be false (no contact sheet), "software" (the software preview) or true (the default), got ${JSON.stringify(a.sheet)}`);
      if (a.sheet === false) return { ...out, next: tail() };
      // ---- contact sheet: the page's models, one camera angle, one lighting, one backdrop (a fixed neutral studio;
      // env:null: never a scene's E6 environment, so every model is seen alike) ----
      const shots = page.map((r) => {
        try { return Promise.resolve(I.preview(this, { name: r.d.name, views: ['iso'], size: SHEET_SIZE, lighting: 'studio', background: BACKDROP, env: null, ...(a.sheet === 'software' ? { renderer: 'software' } : {}) })).then((v) => ({ r, v }), (e) => ({ r, e })); } catch (e) { return Promise.resolve({ r, e }); }
      });
      return Promise.all(shots).then((res) => {
        const items = [];
        const renderers = new Set();
        for (const { r, v, e } of res) {
          if (e || !v?.image) continue;
          const buf = Buffer.isBuffer(v.image) ? v.image : Buffer.from(v.image, 'base64');
          const img = decodePNG(buf);
          // one backdrop whatever the renderer (the software preview leaves the background transparent)
          for (let i = 0; i < img.data.length; i += 4) {
            const al = img.data[i + 3] / 255;
            if (al >= 1) continue;
            for (let c = 0; c < 3; c++) img.data[i + c] = Math.round(img.data[i + c] * al + BACK_RGB[c] * (1 - al));
            img.data[i + 3] = 255;
          }
          renderers.add(String(v.renderer || 'software').split(' (')[0]);
          items.push({ img: { width: img.width, height: img.height, data: img.data }, label: r.d.name.slice(0, 24), sub: r.f.error ? 'not judged' : `${r.member ? '' : 'OUTSIDE '}style ${r.f.style_score}` });
        }
        if (!items.length) return { ...out, next: tail() };
        const sheet = packImages(items, { labels: true, checker: false, columns: Math.min(3, items.length) });
        return { ...out, image: encodePNG(sheet.width, sheet.height, sheet.data), sheet: `${items.length} model${items.length === 1 ? '' : 's'}, one 3/4 view each (iso), studio lighting, same backdrop; renderer ${[...renderers].join(' + ')}`, next: tail() };
      });
    },
  };
}
