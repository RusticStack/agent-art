// K2: one vocabulary across the 3D part types. Packages built in parallel named the same idea differently
// (w / width, thick / thickness, bevel / chamfer, shade / normals ...). A key a part type does not read, whose
// synonym it does read, is stored as that synonym (the old name keeps working everywhere) and the reply says so.
// Any other key nothing on that part type reads gets a note naming the nearest option, on the part types that
// did not check their keys before (the others already answer with an error or a note of their own).
import { PART_DOCS, PART_COMMON, BUILDERS } from './registry.js';
import { knownOptions, anyTypeOption, splitKeys, ignoredNotes } from './options.js';
import { LENGTHS, NOT_LENGTH, NOT_LENGTH_COMMON, COMMON } from './style.js';

/** Groups of option names that mean the same thing. The first name a part type reads wins. */
export const OPTION_ALIASES = [
  ['w', 'width'], ['h', 'height'], ['d', 'depth'],
  ['r', 'radius'], ['r_end', 'radius_end'], ['r_top', 'radius_top', 'top_r'], ['r_bottom', 'radius_bottom', 'bottom_r'],
  ['thick', 'thickness'], ['l', 'len', 'length'],
  ['bevel', 'chamfer'], ['color', 'colour'],
  ['shade', 'normals', 'shading'],
];
// shade (blueprint paths, build_hull) and normals (every part) share two values; other values stay as they are
const SHADE_VALUES = new Set(['flat', 'smooth']);

// part types whose builders did not report unknown keys before K2 (measured by docs/plans/evidence/K2/audit.mjs)
const SILENT = new Set(['plane', 'cylinder', 'arch', 'vault', 'stairs', 'roof', 'corner', 'rubble', 'balustrade', 'wedge', 'box', 'inset', 'wall', 'floor', 'slab', 'ledge', 'pillar', 'column', 'greeble', 'hull', 'truss', 'beam', 'revolve', 'dome', 'rock', 'wing_panel', 'catwalk', 'landing_pad', 'sign', 'holo', 'fog_card', 'light', 'marker', 'container', 'decal', 'facet', 'plate', 'sculpt', 'build_hull', 'shell', 'figure_piece', 'fx', 'rock_scatter', 'liner', 'bp_decal', 'god_ray', 'prism', 'cone', 'airfoil']);
const DOCS = { PART_DOCS, PART_COMMON };
const READS = new Map();
/** Top-level keys a part type reads (the style tables; the usage signature also names nested keys such as bevel {width}). */
function readsOf(type) {
  if (!READS.has(type)) READS.set(type, new Set([...Object.keys(LENGTHS[type] || {}), ...(NOT_LENGTH[type] || []).map((k) => k.split('.')[0]), ...NOT_LENGTH_COMMON, ...Object.keys(COMMON)]));
  return READS.get(type);
}

/**
 * Rename alias keys on the definition's top-level parts in place; -> notes for the reply.
 * Parts of other kinds (placed models, kit assemblies) are left alone.
 */
export function aliasParts(def) {
  const notes = [];
  const parts = Array.isArray(def?.parts) ? def.parts : [];
  parts.forEach((p, i) => {
    if (!p || typeof p !== 'object' || Array.isArray(p) || !BUILDERS[p.type]) return;
    const known = knownOptions(p.type, DOCS), reads = readsOf(p.type);
    for (const key of Object.keys(p)) {
      if (reads.has(key) || key.startsWith('_')) continue;
      const group = OPTION_ALIASES.find((g) => g.includes(key));
      const to = group && group.find((k) => k !== key && reads.has(k) && p[k] === undefined);
      if (!to) continue;
      let v = p[key];
      if (group[0] === 'shade' && !(typeof v === 'string' && SHADE_VALUES.has(v))) continue; // shade:"auto" has no normals twin
      delete p[key];
      p[to] = v;
      notes.push(`part ${i} (${p.type}): ${key} read as ${to} (same meaning; ${to} is this part's name for it)`);
    }
    if (!SILENT.has(p.type)) return;
    const { typo, other } = splitKeys(p, known, (k) => anyTypeOption(k, DOCS));
    for (const n of ignoredNotes(other, p.type)) notes.push(`part ${i}: ${n}`);
    for (const x of typo) notes.push(`part ${i}: option "${x.key}" is unknown on ${p.type} and does nothing${x.near ? ` (did you mean "${x.near}"?)` : ''}; its options: art_help {topic:"3d", section:"parts"}`);
  });
  return notes;
}
