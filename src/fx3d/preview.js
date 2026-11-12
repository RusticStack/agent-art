// art_model preview options of package F1 (pure, unit-tested): fx_time (the still time of every fx part), post (depth
// of field, light shafts, speed streaks, vignette, colour grade on the three.js preview) and facet_sky (the faceted
// sky preset family; it brings its matching env when the call gives none). All off unless asked.
import { resolvePost, resolveFacetSky } from './fxsim.js';

/**
 * Check the F1 preview options and fill env from facet_sky. Returns the args unchanged when none is given.
 * @param {Record<string, any>} a
 */
export function withFxPreview(a = {}) {
  if (a.fx_time === undefined && a.post === undefined && a.facet_sky === undefined) return a;
  const out = { ...a };
  if (a.fx_time !== undefined && !(Number.isFinite(a.fx_time) && a.fx_time >= 0)) throw new Error(`fx_time must be seconds >= 0 (the moment every fx part shows), got ${JSON.stringify(a.fx_time)}`);
  if (a.post !== undefined) resolvePost(a.post);
  if (a.facet_sky !== undefined && a.facet_sky !== null) {
    const sky = resolveFacetSky(a.facet_sky);
    if (a.env === undefined || a.env === null) out.env = sky.env;   // the environment that lights the scene like that sky
    else if (Array.isArray(a.env) || (typeof a.env === 'string' && a.env === 'times')) throw new Error('facet_sky goes with one env (a preset name or {preset, ...}), not a list: one facet sky per preview');
  }
  return out;
}

/**
 * The definition with every fx part's t set to fx_time (the same definition when fx_time is not given).
 * @param {Record<string, any>} def
 * @param {number | undefined} t
 */
export function withFxTime(def, t) {
  if (t === undefined || !def || !Array.isArray(def.parts)) return def;
  const walk = (parts) => parts.map((p) => {
    if (!p || typeof p !== 'object') return p;
    let q = p.type === 'fx' ? { ...p, t } : p;
    if (Array.isArray(p.parts)) q = { ...q, parts: walk(p.parts) };
    return q;
  });
  return { ...def, parts: walk(def.parts) };
}

/** The page job fields of the F1 options: {post, facet_sky} resolved, only when asked. */
export function fxJob(a = {}) {
  const post = resolvePost(a.post);
  const sky = a.facet_sky === undefined || a.facet_sky === null ? null : resolveFacetSky(a.facet_sky);
  return { ...(post ? { post } : {}), ...(sky ? { facet_sky: sky } : {}) };
}

/** Reply text for the F1 options (null when none was used). */
export function fxReply(a = {}) {
  const parts = [];
  if (a.fx_time !== undefined) parts.push(`fx parts at t ${a.fx_time} s`);
  const post = resolvePost(a.post);
  if (post) parts.push(`post: ${[post.grade.preset !== 'none' ? `grade ${post.grade.preset}` : '', post.grade.vignette ? `vignette ${post.grade.vignette}` : '', post.dof ? `dof focus ${post.dof.focus} m` : '', post.shafts ? `shafts ${post.shafts}` : '', post.streaks ? `streaks ${post.streaks}` : ''].filter(Boolean).join(', ') || 'none'}`);
  if (a.facet_sky !== undefined && a.facet_sky !== null) parts.push(`facet sky ${resolveFacetSky(a.facet_sky).name}`);
  return parts.length ? parts.join('; ') : null;
}
