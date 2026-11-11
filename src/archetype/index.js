// Archetype registry (A1). An archetype is DATA plus small functions; families (A2 weapons, A3 props,
// V2 ships, E5 set dressing) each add files under src/archetype/families/ and one line in FAMILIES below.
//
// defineArchetype({
//   id, version, about, class,                      // art_model asset class of the output (bevel floor, critique)
//   drive: "length",                                // the driving dimension (a param with unit "m")
//   slots: {<slot>: {decide:"required"|"free", about, options:{<alt>: about | {about, needs?:{<slot>:[alts]},
//            excludes?:{<slot>:[alts]}}}, optional?:true (adds "none"), repeat?:[min, max] (a list / count)}},
//   params: {<id>: {min, max, unit:"m"|"deg"|"x length"|"count"|"ratio", step?, about}},   // "x <drive>" = a
//            fraction of the driving dimension; the seed spreads free params over the whole range
//   constraints: [{id, kind, about, when?(ch), free:[params], slots?:[slots], ...}] (solver.js kinds),
//   layout(P, ch) -> {anchors, boxes, normals, com, support, ...anything build needs},
//   build(F, P, ch, L) -> void (adds parts and sockets through the form kit F, forms.js),
//   example: {choices} (shown by options)
// })
// Slot order matters: the first free slots get the seed's most visible variation (silhouette first).
import { KINDS } from './solver.js';
import { nearestOption } from '../model/options.js';
import handheld from './families/handheld.js';
import rack from './families/rack.js';

const REG = new Map();
const ID_RE = /^[a-z][a-z0-9_]{1,40}$/;

/** Validate and register an archetype definition; returns it (normalised). Throws on a malformed definition. */
export function defineArchetype(A) {
  const bad = (m) => { throw new Error(`archetype ${A && A.id}: ${m}`); };
  if (!A || !ID_RE.test(A.id || '')) bad('id must be lower_snake_case');
  if (REG.has(A.id)) bad('defined twice');
  for (const k of ['about', 'class', 'drive']) if (typeof A[k] !== 'string') bad(`${k} must be a string`);
  if (typeof A.layout !== 'function' || typeof A.build !== 'function') bad('layout and build must be functions');
  if (!A.params?.[A.drive] || A.params[A.drive].unit !== 'm') bad(`the driving dimension "${A.drive}" must be a param with unit "m"`);
  const slots = {};
  for (const [s, spec] of Object.entries(A.slots || {})) {
    if (!ID_RE.test(s)) bad(`slot "${s}": lower_snake_case`);
    if (!['required', 'free'].includes(spec.decide)) bad(`slot ${s}: decide must be "required" or "free"`);
    const options = {};
    for (const [o, v] of Object.entries(spec.options || {})) options[o] = typeof v === 'string' ? { about: v } : { ...v };
    if (spec.optional) options.none = options.none || { about: 'left out' };
    if (Object.keys(options).length < 2 && !spec.repeat) bad(`slot ${s}: at least two options`);
    if (spec.repeat && !(Array.isArray(spec.repeat) && spec.repeat.length === 2 && spec.repeat[0] >= 0 && spec.repeat[1] >= spec.repeat[0])) bad(`slot ${s}: repeat must be [min, max]`);
    slots[s] = { ...spec, options };
  }
  for (const [s, spec] of Object.entries(slots)) for (const [o, alt] of Object.entries(spec.options)) for (const rel of ['needs', 'excludes']) for (const [t, list] of Object.entries(alt[rel] || {})) {
    if (!slots[t]) bad(`slot ${s} option ${o}: ${rel} names no slot "${t}"`);
    for (const x of list) if (!slots[t].options[x]) bad(`slot ${s} option ${o}: ${rel} ${t} has no option "${x}"`);
  }
  for (const [p, spec] of Object.entries(A.params)) {
    if (!(Number.isFinite(spec.min) && Number.isFinite(spec.max) && spec.max >= spec.min)) bad(`param ${p}: min <= max numbers`);
    if (slots[p]) bad(`param ${p} has the name of a slot`);
  }
  for (const c of A.constraints || []) {
    if (!KINDS.includes(c.kind)) bad(`constraint ${c.id}: kind ${c.kind} (kinds: ${KINDS.join(', ')})`);
    for (const p of c.free || []) if (!A.params[p]) bad(`constraint ${c.id}: free names no param "${p}"`);
    for (const s of c.slots || []) if (!slots[s]) bad(`constraint ${c.id}: slots names no slot "${s}"`);
  }
  if (slots.language || A.params.language) bad('"language" is reserved');
  const out = { version: 1, constraints: [], example: null, ...A, slots };
  REG.set(A.id, out);
  return out;
}

/** The archetype with this id; unknown ids fail with the list and the nearest name. */
export function getArchetype(id) {
  if (REG.has(id)) return REG.get(id);
  const near = typeof id === 'string' ? nearestOption(id, new Set(REG.keys())) : null;
  throw new Error(`unknown archetype ${JSON.stringify(id)}${near ? ` (did you mean "${near}"?)` : ''} (archetypes: ${[...REG.keys()].join(', ')}; art_asset {action:"options"} lists them)`);
}
export function archetypeIds() { return [...REG.keys()]; }

// the reference families (A1). A2 / A3 / V2 / E5 add theirs here, one line each.
export const FAMILIES = [handheld, rack];
for (const f of FAMILIES) defineArchetype(f);
