// X10 item 2: patches by id, so a change re-sends only what changed. A list field patched with an object keyed by item
// id (or index) merges into those items; "add" appends; null removes. presentation {patch} merges into the stored
// presentation the same way (lights by name).
import { withStage } from '../preview3/stage.js';
import { withLook } from '../preview3/options.js';
import { envList } from '../preview3/env.js';
import { withFxPreview } from '../fx3d/preview.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const keyOf = (it, i) => (isObj(it) ? it.id ?? it.name ?? String(i) : String(i));

/** True when obj reads as a patch of the list (a key is an index, an item id / name, or "add"; a wrong id then fails by name). */
export function isListPatch(list, obj) {
  if (!Array.isArray(list) || !isObj(obj) || !Object.keys(obj).length) return false;
  const ids = new Set(list.map(keyOf));
  return Object.keys(obj).some((k) => k === 'add' || /^\d+$/.test(k) || ids.has(k));
}

/** A copy of list with obj applied: {"<id|index>": {fields} | null, add?:[items]}. Fields merge (null removes one). */
export function patchList(list, obj, what = 'list') {
  const out = list.map((x) => (isObj(x) ? { ...x } : x));
  const idx = (k) => { const i = out.findIndex((it, j) => it !== null && (keyOf(it, j) === k || (isObj(it) && (it.id === k || it.name === k)))); return i >= 0 ? i : /^\d+$/.test(k) && Number(k) < out.length ? Number(k) : -1; };
  const gone = [];
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'add') continue;
    const i = idx(k);
    if (i < 0) throw new Error(`${what}: no item "${k}" to patch (items: ${out.map(keyOf).slice(0, 20).join(', ')}; add:[..] appends)`);
    if (v === null) { gone.push(i); continue; }
    if (!isObj(v) || !isObj(out[i])) { out[i] = v; continue; }
    out[i] = deepPatch(out[i], v, `${what}.${k}`);
  }
  const kept = out.filter((_, i) => !gone.includes(i));
  if (obj.add !== undefined) kept.push(...(Array.isArray(obj.add) ? obj.add : [obj.add]));
  return kept;
}

/** base with patch merged in: objects key by key, null removes, a list patched by an object keyed by id merges items. */
export function deepPatch(base, patch, what = 'patch') {
  if (!isObj(patch)) return patch;
  const out = isObj(base) ? { ...base } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else if (isListPatch(out[k], v)) out[k] = patchList(out[k], v, `${what}.${k}`);
    else if (isObj(v) && isObj(out[k])) out[k] = deepPatch(out[k], v, `${what}.${k}`);
    else out[k] = v;
  }
  return out;
}

/**
 * presentation:{patch:{exposure?, env?:{..}, set?:{..}, light?:{<name>:{..}|null, add?:[..]} | [..]}} merged into the
 * stored presentation. -> {presentation, changed:[paths]}
 */
export function patchPresentation(stored, patch) {
  if (!isObj(patch)) throw new Error('presentation {patch} must be {look?, env?:{..}, set?:{..}, light?:{<light name>:{fields}|null, add?:[lights]}} (only what changes; null removes)');
  const base = isObj(stored) ? stored : {};
  // lights are named: the list form of a stored rig (names given or not) is patched by name or index
  const p = { ...patch };
  if (isObj(p.light) && Array.isArray(base.light)) {
    // (the names the preview gives unnamed lights: key, fill, rim, light4, ..)
    const named = base.light.map((l, i) => (isObj(l) && l.name === undefined ? { ...l, name: ['key', 'fill', 'rim'][i] ?? `light${i + 1}` } : l));
    p.light = patchList(named, p.light, 'presentation.light');
  }
  const out = deepPatch(base, p, 'presentation');
  const changed = [];
  const walk = (o, pre) => { for (const [k, v] of Object.entries(o)) { if (isObj(v) && k !== 'light') walk(v, `${pre}${k}.`); else changed.push(`${pre}${k}`); } };
  walk(patch, '');
  return { presentation: out, changed };
}

/**
 * The presentation checked the way a preview reads it (look, env fields, set, lights), so a wrong field fails at update
 * and not at the next preview. Throws "presentation: <the preview's message>".
 */
export function checkPresentationNow(p) {
  if (p === null || p === undefined) return;
  try {
    // a light aimed from_view is aimed by the preview (it needs the camera); the rest of the light is checked here
    const strip = (l) => (isObj(l) && l.from_view !== undefined ? (({ from_view: _f, ...r }) => r)(l) : l);
    const q = isObj(p) && p.light !== undefined && p.light !== null ? { ...p, light: Array.isArray(p.light) ? p.light.map(strip) : strip(p.light) } : p;
    const a = withFxPreview(withLook(withStage({}, { presentation: q })));
    if (a.env !== undefined && a.env !== null) envList(a.env);
  } catch (e) { throw new Error(`presentation: ${e.message} (nothing was stored)`); }
}

/**
 * update {presentation:{patch:{..}}}: the stored presentation with the patch merged; any presentation is checked now.
 * -> {a (the call with the merged presentation), changed?:[paths]}
 */
export function presentationOnUpdate(a, stored) {
  if (a.presentation === undefined || a.presentation === null) return { a };
  let pres = a.presentation, changed = null;
  if (isObj(pres) && pres.patch !== undefined) {
    const extra = Object.keys(pres).filter((k) => k !== 'patch');
    if (extra.length) throw new Error(`presentation {patch} takes only patch (got also ${extra.join(', ')}): put them inside patch`);
    const r = patchPresentation(stored && stored.presentation, pres.patch);
    pres = r.presentation; changed = r.changed;
  }
  checkPresentationNow(pres);
  return { a: { ...a, presentation: pres }, ...(changed ? { changed } : {}) };
}
