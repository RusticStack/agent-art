// Manufacturer lines (A2): a line is a language plus signature traits that every design of the line
// repeats, so the weapons (and other designs) of one maker share a family look and two makers tell apart
// at a glance. Data only (no imports): projectstyle.js validates a project's own lines with checkLine.
//
//   language  angular | rounded | industrial | sleek (the line's default; choices.language still wins for form)
//   cut       the recurring cut-in shape: rect | slot | round | hex | tri | chevron (ports, vents, lightening cuts)
//   form      how the line builds the silhouette (A2b): slab (slab-sided receiver, hard chamfers, full shroud) |
//             swept (one continuous top line, ribbed handguard) | frame (blocky, exposed frame, bolted plates, skeletal
//             handguard with the barrel in view) | slim (long uninterrupted surfaces, handguard one with the receiver)
//   rail      the rail style: full | segment | flush
//   accent    where the accent colour goes, by rule: selector | charging | mag | stripe | muzzle
//   bias      proportion bias per number, -1..1 (pushes the seed's draw toward the low or the high end;
//             your own numbers are never moved), e.g. {receiver_h: 0.5, width: 0.3}
//   prefer    seed preferences per slot (the seed picks these first when you leave the slot free), e.g.
//             {stock: "skeletal", handguard: "railed"}
//   about     one line of art direction
// A design picks a line with choices.line:"<name>"; a project holds its own under style.lines (art_project
// update {style:{lines:{<name>:{...}}}}); the built-in lines below are always there.
export const LINE_CUTS = ['rect', 'slot', 'round', 'hex', 'tri', 'chevron'];
export const LINE_RAILS = ['full', 'segment', 'flush'];
export const LINE_FORMS = ['slab', 'swept', 'frame', 'slim'];
export const LINE_ACCENTS = ['selector', 'charging', 'mag', 'stripe', 'muzzle'];
const LANGS = ['angular', 'rounded', 'industrial', 'sleek'];
export const LINE_KEYS = ['language', 'form', 'cut', 'rail', 'accent', 'bias', 'prefer', 'about'];

/** Built-in lines (original names): one per language, each with its own signature. */
export const LINES = {
  vanguard: { language: 'angular', form: 'slab', cut: 'hex', rail: 'full', accent: 'selector', bias: { receiver_h: 0.45, width: 0.25 }, prefer: { receiver: 'stepped', stock: 'solid', handguard: 'railed' }, about: 'military: tall chamfered receivers, hex cuts, full rails, one bright selector' },
  meridian: { language: 'rounded', form: 'swept', cut: 'round', rail: 'flush', accent: 'charging', bias: { lower_h: 0.3, receiver_h: 0.1 }, prefer: { receiver: 'slab', stock: 'solid', handguard: 'shroud' }, about: 'consumer: pebble shells, round ports, flush rails, an accent charging handle' },
  forgeworks: { language: 'industrial', form: 'frame', cut: 'rect', rail: 'segment', accent: 'mag', bias: { width: 0.5, lower_h: 0.4 }, prefer: { receiver: 'split', stock: 'skeletal', handguard: 'railed' }, about: 'working tools: square sections, rectangular vents, bolted plates, an accent magazine' },
  halcyon: { language: 'sleek', form: 'slim', cut: 'slot', rail: 'flush', accent: 'stripe', bias: { receiver_h: -0.35, length: 0.25 }, prefer: { receiver: 'sloped', stock: 'skeletal', handguard: 'slim' }, about: 'premium: long tapering lens sections, slot cuts, one accent stripe' },
};
/** The built-in line of a language (a design without a line takes its language's signature). */
export const LINE_OF_LANGUAGE = { angular: 'vanguard', rounded: 'meridian', industrial: 'forgeworks', sleek: 'halcyon' };

/** The closest of list to w within 2 edits (did you mean), or null. */
function nearest(w, list) {
  const d = (a, b) => { const D = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) D[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return D[a.length][b.length]; };
  let best = null, bd = 3;
  for (const x of list) { const v = d(String(w), x); if (v < bd) { bd = v; best = x; } }
  return best;
}
const dym = (w, list) => { const n = nearest(w, list); return n ? ` (did you mean "${n}"?)` : ''; };

/** Problems with a line definition (strings; empty = fine). */
export function checkLine(name, v) {
  const out = [];
  if (!/^[a-z][a-z0-9_]{1,30}$/.test(name)) out.push(`line name "${name}" must be lower_snake_case`);
  if (!v || typeof v !== 'object' || Array.isArray(v)) return [...out, `lines.${name} must be {language, form?, cut, rail, accent, bias?, prefer?, about?}`];
  for (const k of Object.keys(v)) if (!LINE_KEYS.includes(k)) out.push(`lines.${name}: unknown key "${k}"${dym(k, LINE_KEYS)} (keys: ${LINE_KEYS.join(', ')})`);
  if (v.language !== undefined && !LANGS.includes(v.language)) out.push(`lines.${name}.language must be ${LANGS.join('|')}${dym(v.language, LANGS)}`);
  if (v.form !== undefined && !LINE_FORMS.includes(v.form)) out.push(`lines.${name}.form must be ${LINE_FORMS.join('|')}${dym(v.form, LINE_FORMS)}`);
  if (v.cut !== undefined && !LINE_CUTS.includes(v.cut)) out.push(`lines.${name}.cut must be ${LINE_CUTS.join('|')}${dym(v.cut, LINE_CUTS)}`);
  if (v.rail !== undefined && !LINE_RAILS.includes(v.rail)) out.push(`lines.${name}.rail must be ${LINE_RAILS.join('|')}${dym(v.rail, LINE_RAILS)}`);
  if (v.accent !== undefined && !LINE_ACCENTS.includes(v.accent)) out.push(`lines.${name}.accent must be ${LINE_ACCENTS.join('|')}${dym(v.accent, LINE_ACCENTS)}`);
  if (v.bias !== undefined) {
    if (!v.bias || typeof v.bias !== 'object' || Array.isArray(v.bias)) out.push(`lines.${name}.bias must be {<number>: -1..1}`);
    else for (const [k, b] of Object.entries(v.bias)) if (!(typeof b === 'number' && b >= -1 && b <= 1)) out.push(`lines.${name}.bias.${k} must be -1..1`);
  }
  if (v.prefer !== undefined && (!v.prefer || typeof v.prefer !== 'object' || Array.isArray(v.prefer) || Object.values(v.prefer).some((x) => typeof x !== 'string'))) out.push(`lines.${name}.prefer must be {<slot>: "<option>"}`);
  if (v.about !== undefined && (typeof v.about !== 'string' || v.about.length > 200)) out.push(`lines.${name}.about must be text under 200 characters`);
  return out;
}

/**
 * The line a design uses: name (choices.line, or null), projectLines (a project's style.lines, or null),
 * language (the design's language when no line is named). -> {name, language, form, cut, rail, accent, bias, prefer}
 */
export function lineSpec(name, projectLines = null, language = null) {
  const all = { ...LINES, ...(projectLines || {}) };
  if (name !== null && name !== undefined) {
    const L = all[name];
    if (!L) return null;
    const base = LINES[LINE_OF_LANGUAGE[L.language ?? 'angular']];
    return { name, ...base, ...L, bias: { ...(L.bias || {}) }, prefer: { ...(L.prefer || {}) } };
  }
  const n = LINE_OF_LANGUAGE[language] ?? 'vanguard';
  return { name: n, ...LINES[n], implicit: true };
}
export const lineNames = (projectLines = null) => [...Object.keys(LINES), ...Object.keys(projectLines || {})];
