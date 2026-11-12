// style: departures from the project's 3D style (G1, plan decision D16). Runs only for a smooth model
// in an art_project that has a style (ops.js passes it as opts.projectStyle; the critique then lists
// this check with the others; models outside a styled project never see it).
//
// Finding kinds (measure.kind; art_asset allow {name, kinds:[..]} turns a kind into info):
//   off_palette     colours farther than dE 25 from every project role colour (perceptual CIE Lab), judged
//                   on their TOTAL share of the surface: an error at OFF_ERROR (15%) or more (weight 15 +
//                   40 x share), a warning below. Textured parts count by their texture's dominant colours.
//   value_range     shades within dE 25 of a role but outside its L* / chroma / hue range: a warning when
//                   they cover over 5% of the surface together, info below
//   role_use        a detail role (metal, trim, marking, glass) on over 30% of the surface (class-aware caps:
//                   ROLE_CAPS), or base under 20% of a prop / hero_prop
//   accent_missing  no accent (warning) or some accent under accent_share[0] (info)
//   accent_overused the accent role covers more than accent_share[1]
//   materials       more distinct materials (draw calls) than the class budget (an error over 1.5 x)
//   material_range  a metal / roughness pair outside every material of the project set
//   noise           small details (shells under 15% of the model's size) per m2 of bounding-box surface over the class limit
//   wear            rust / grime / broken edges / wetness / wear overlays / worn kit textures where the project
//                   forbids them (an error under wear "none"; "light" forbids rust and broken)
//   budget          triangles over the project budget for the class
//   bevel           an explicit bevel two characters away from the project's (sharp on a soft project, round
//                   on an angular one); an error once those parts cover over 25% of the surface
//   texel           texel_density more than 2x off the project's for the class
// Every finding offers candidate edits (role colours, a smaller greeble density, bevel:null = the project
// default, ...) that the critique applies in memory, rebuilds and re-judges before it prints one. A model
// that ignores the style (OFF_ERROR or more off the palette) gets one model-level fix first: every raw
// colour to a suitable role by surface share and the project bevel on every part (styleMap).
import { NON_SOLID } from '../context.js';
import { setCmd, cand, advice, nm } from '../fixes.js';
import { CLASSES } from '../../../model/style.js';
import { placeColour, paletteOf, activeRoles, deltaE, hexOf, lchOf, OFF_DE, BEVELS, BEVEL_PART_TYPES, TIERS, ROLES, usesPlants, PLANT_PART_TYPES } from '../../../projectstyle.js';

export const STYLE_KINDS = ['off_palette', 'value_range', 'role_use', 'accent_missing', 'accent_overused', 'materials', 'material_range', 'noise', 'wear', 'budget', 'bevel', 'texel'];
/** A detail is a shell whose largest side is under this share of the model's largest side. */
export const DETAIL_SHARE = 0.15;
/** Off-palette share of the surface (all off colours together) from which the finding is an error. */
export const OFF_ERROR = 0.15;
/** Value-range shades (near a role, outside its range) over this share together: a warning (else info). */
export const SHADE_WARN = 0.05;
/** Detail roles and the most of the surface each may cover, by class (glass may be large on a building). */
export const ROLE_CAPS = { metal: 0.3, trim: 0.3, marking: 0.3, glass: 0.3 };
const ROLE_CAPS_CLASS = { structure: { glass: 0.7 }, interior: { glass: 0.5 }, vehicle_large: { glass: 0.4 } };
export const roleCaps = (cls) => ({ ...ROLE_CAPS, ...(ROLE_CAPS_CLASS[cls] || {}) });
/** The base role covers at least this share of a prop / hero_prop. */
export const BASE_MIN = 0.2;
const BASE_MIN_CLASSES = new Set(['prop', 'hero_prop']);
/** Sharp (or round-on-angular) parts covering over this share of the surface: an error. */
export const BEVEL_ERROR = 0.25;
const WEAR_RE = /rust|grime|dirt|grunge|worn|wear|scratch|moss|stain|soot|decay|corro|mud/i;
const RUST_RE = /rust|corro|decay/i;
/** Kit textures that are wear by nature (kit_rust, kit_grime, kit_scratches; kit_slab has worn edges). */
const KIT_WEAR_RE = /^kit_(rust|grime|scratches|slab)(_[0-9a-f]{6})?$/i;
const KIT_RUST_RE = /^kit_rust(_[0-9a-f]{6})?$/i;
const COLOUR_RE = /^(#|rgb|hsl)/i;
/** Fields whose strings are names, never colours (the same list as projectstyle.js resolution). */
const SKIP = new Set(['name', 'id', 'parent', 'type', 'text', 'label', 'anchor', 'canvas', 'model', 'mesh', 'notes', 'tag', 'ctm_tag', 'target', 'clip', 'deploy_clip', 'font', 'kinds', 'models']);
const TEX_FIELDS = ['texture', 'top', 'side', 'bottom'];
const pc = (v) => `${Math.round(v * 1000) / 10}%`;
const r2 = (v) => Math.round(v * 100) / 100;
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

/** Replace every colour string equal to hex (any notation) in v by ref; returns v itself when nothing matched. */
function swapColour(v, hex, ref, depth = 0) {
  if (typeof v === 'string') { if (!COLOUR_RE.test(v)) return v; try { return hexOf(v) === hex ? ref : v; } catch { return v; } }
  if (depth > 5 || !v || typeof v !== 'object') return v;
  if (Array.isArray(v)) { let o = null; v.forEach((x, i) => { const y = swapColour(x, hex, ref, depth + 1); if (y !== x) { o = o || [...v]; o[i] = y; } }); return o || v; }
  let o = null;
  for (const [k, x] of Object.entries(v)) { if (SKIP.has(k) && typeof x === 'string') continue; const y = swapColour(x, hex, ref, depth + 1); if (y !== x) { o = o || { ...v }; o[k] = y; } }
  return o || v;
}
/** The top-level fields of part p that change when hex becomes ref (a patch), or null. */
function colourPatch(p, hex, ref) {
  const patch = {};
  for (const [k, v] of Object.entries(p)) { if (SKIP.has(k)) continue; const y = swapColour(v, hex, ref); if (y !== v) patch[k] = y; }
  return Object.keys(patch).length ? patch : null;
}
/** A textured part repainted in one role: its texture fields that name a texture (not a colour) become ref. */
function texPatch(p, ref) {
  const patch = {};
  for (const f of TEX_FIELDS) if (typeof p[f] === 'string' && !COLOUR_RE.test(p[f]) && !p[f].startsWith('@')) patch[f] = ref;
  return Object.keys(patch).length ? patch : null;
}
/** Paint a whole part in one role: every colour field, or texture when it has none. */
function paintPatch(p, ref) {
  const patch = {};
  let any = false;
  for (const [k, v] of Object.entries(p)) {
    if (SKIP.has(k)) continue;
    const walk = (x, d = 0) => { if (typeof x === 'string') { if (COLOUR_RE.test(x)) { any = true; return ref; } return x; } if (d > 5 || !x || typeof x !== 'object') return x; if (Array.isArray(x)) return x.map((y) => walk(y, d + 1)); return Object.fromEntries(Object.entries(x).map(([kk, y]) => [kk, SKIP.has(kk) && typeof y === 'string' ? y : walk(y, d + 1)])); };
    const y = walk(v);
    if (JSON.stringify(y) !== JSON.stringify(v)) patch[k] = y;
  }
  if (!any && typeof p.texture !== 'string') patch.texture = ref;
  return Object.keys(patch).length ? patch : null;
}
/** Stored part (def0) of a fix target (a name or an index). */
const storedPart = (def0, t) => (typeof t === 'number' || /^\d+$/.test(String(t)) ? def0.parts[Number(t)] : def0.parts.find((p) => p && (p.name === t || p.id === t)));
/**
 * Bevel character of an explicit bevel option (null: the project's default, or not set). The one rule
 * both this check and sharp_edges' styled fix use: segments 1 = chamfer, 2 = crisp, 3+ = soft.
 */
export function bevelChar(b) {
  if (b === undefined || b === null) return null;
  if (b === false || b === 0 || b === '0') return 'sharp';
  if (b === 'auto') return 'crisp';
  if (typeof b === 'number' || (typeof b === 'string' && Number.isFinite(Number(b)))) return Number(b) > 0 ? 'chamfer' : 'sharp';
  if (isObj(b)) {
    if (b._style) return null;
    if (b._auto) return 'crisp';
    const s = Number(b.segments ?? 1);
    if (!(Number(b.width) > 0)) return 'sharp';
    return s <= 1 ? 'chamfer' : s === 2 ? 'crisp' : 'soft';
  }
  return null;
}
/** The bevel a part asks for: hard:true without an explicit bevel is sharp (every edge kept hard). */
const partBevel = (p) => (p.hard === true && (p.bevel === undefined || (isObj(p.bevel) && p.bevel._style)) ? 0 : p.bevel);
/** The edit that gives a part the project bevel back: its bevel option removed (and hard:true). */
const bevelReset = (p) => ({ bevel: null, ...(p?.hard === true ? { hard: null } : {}) });
/** Segments of a bevel of a character (bevelChar's inverse). */
export const CHAR_SEGMENTS = { chamfer: 1, crisp: 2, soft: 3 };
/** An explicit bevel that departs from the project's character by two steps or more (sharp on soft, round on angular). */
export const bevelOdd = (b, want) => { const c = bevelChar(b); return !!c && Math.abs(BEVELS.indexOf(c) - BEVELS.indexOf(want)) >= 2; };
/** A model-level edit (texel_density, overlays) as a verified-able command: idef = the internal patch. */
function defCmd(ctx, patch, shown = patch) {
  const body = Object.entries(shown).map(([k, v]) => `${k}:${JSON.stringify(v)}`).join(', ');
  return { kind: 'command', text: `art_model update {name:${JSON.stringify(ctx.def0.name)}, ${body}}`, apply: { tool: 'art_model', args: { action: 'update', name: ctx.def0.name, ...shown } }, idef: patch };
}
/** Dominant colours of a texture (4-bit bins, opaque texels): [{hex, w}] covering 85% (at most 4). Cached. */
const DOM = new WeakMap();
function dominant(t) {
  if (!t?.data || !(t.width * t.height > 1)) return [];
  const hit = DOM.get(t.data);
  if (hit) return hit;
  const bins = new Map();
  let n = 0;
  const d = t.data, step = Math.max(1, Math.floor((t.width * t.height) / 65536));
  for (let i = 0; i < t.width * t.height; i += step) {
    const o = i * 4;
    if (d[o + 3] < 128) continue;
    const k = ((d[o] >> 4) << 8) | ((d[o + 1] >> 4) << 4) | (d[o + 2] >> 4);
    const b = bins.get(k) || [0, 0, 0, 0];
    b[0] += d[o]; b[1] += d[o + 1]; b[2] += d[o + 2]; b[3]++;
    bins.set(k, b); n++;
  }
  const out = [];
  let cov = 0;
  for (const b of [...bins.values()].sort((x, y) => y[3] - x[3])) {
    if (out.length >= 4 || cov >= 0.85) break;
    out.push({ hex: hexOf([0, 1, 2].map((c) => Math.round(b[c] / b[3]))), w: b[3] / n });
    cov += b[3] / n;
  }
  const s = out.reduce((a, x) => a + x.w, 0) || 1;
  for (const x of out) x.w /= s;
  DOM.set(t.data, out);
  return out;
}

export default {
  id: 'style',
  title: 'departures from the project style',
  cost: '~0.2 s per 100k triangles',
  applies: (ctx) => (!ctx.project ? 'the model is in no art_project with a 3D style' : ctx.spec.style !== 'smooth' ? 'pixel style: the project style judges smooth models' : true),
  run(ctx) {
    const { soup: S, spec, parts, def0 } = ctx, P = ctx.project, st = P.style;
    const cls = CLASSES[spec.class] ? spec.class : 'prop';
    // the palette: the project's table for the model's livery (explicit livery colours are judged like any
    // raw colour: allowed when near a role); plant roles only on a model that uses one
    const act = activeRoles(st, def0.livery, { explicit: false }), livery = act.livery, active = act.roles;
    const plants = usesPlants(def0);
    const place = (hex) => placeColour(st, hex, livery, active, { plants });
    const allowed = new Set([].concat(def0.critique?.allow?.style || []).map(String));
    const U = spec.units_per_metre;
    const want = st.shape?.bevel ?? 'crisp';
    // ---- surface by group (colour / material) and by part ----
    // E4 plants: a ramp texture (plant_<role>_<hex>, shaded dark to light) is judged by its base colour, never as a
    // texture; a bed's or pot's soil is earth, not paint (counted in the surface, not judged as a colour)
    const G = S.groups.map((g) => {
      const t = g.tex || {}, flat = t.width * t.height <= 1 && t.data;
      const ramp = !flat && t.plant && /_([0-9a-f]{6})$/i.exec(String(t.name ?? ''));
      const hex = flat ? hexOf([t.data[0], t.data[1], t.data[2]]) : ramp ? `#${ramp[1].toLowerCase()}` : null;
      return { g, hex: t.plant === 'soil' ? null : hex, cols: flat || ramp ? null : dominant(t), textured: !flat && !ramp, plant: t.plant ?? null, glass: !!t.material?.glass, emissive: !!t.emissive, pbr: t.pbr || null, area: 0, parts: new Map() };
    });
    const partArea = new Map();
    let total = 0;
    for (let t = 0; t < S.nt; t++) {
      if ((t & 4095) === 0) ctx.tick();
      const pi = ctx.pi(t), q = parts[pi];
      if (!q || q.hidden || NON_SOLID.has(q.type)) continue;
      const a0 = S.T[t * 3] * 3, b0 = S.T[t * 3 + 1] * 3, c0 = S.T[t * 3 + 2] * 3;
      const u = [S.P[b0] - S.P[a0], S.P[b0 + 1] - S.P[a0 + 1], S.P[b0 + 2] - S.P[a0 + 2]], v = [S.P[c0] - S.P[a0], S.P[c0 + 1] - S.P[a0 + 1], S.P[c0 + 2] - S.P[a0 + 2]];
      const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
      const gi = G[S.G[t]];
      gi.area += area; total += area;
      const key = q.target ?? `@${q.label}`;
      gi.parts.set(key, (gi.parts.get(key) || 0) + area);
      partArea.set(key, (partArea.get(key) || 0) + area);
    }
    const used = G.filter((x) => x.area > 0);
    const issues = [];
    const push = (kind, sev, x) => {
      const allow = allowed.has(kind);
      issues.push({
        severity: allow ? 'info' : sev, ...x,
        measure: { kind, ...x.measure },
        message: allow ? `allowed by the author: ${x.message}` : x.message,
        // one stable key per kind (not per part list): a fix elsewhere (a bevel from sharp_edges, a part
        // removed) that shrinks a finding is not judged as a new finding appearing
        _key: `style|${kind}|${x._tag ?? ''}`, _labels: [`#${kind}${x._tag ? `:${x._tag}` : ''}`],
        ...(allow ? { fix: `allowed by the author (art_asset allow {name:${JSON.stringify(def0.name)}, kinds:null} takes it back)`, fix_kind: 'advice' } : { _gen: x._gen }),
        _rank: x._rank ?? 0,
        ...(!allow && x._weight !== undefined ? { _weight: x._weight } : {}),
      });
      const last = issues[issues.length - 1];
      delete last._tag; delete last._parts; if (allow) delete last._weight;
      return allow;
    };
    let nAllowed = 0;
    const fixable = (keys) => keys.filter((k) => typeof k === 'number' || !String(k).startsWith('@'));
    const words = (keys) => keys.slice(0, 4).map((k) => nm(k)).join(', ') + (keys.length > 4 ? ` and ${keys.length - 4} more` : '');
    // ---- colours: every flat colour and every textured part's dominant colours against the palette ----
    const roleArea = Object.fromEntries(ROLES.map((r) => [r, 0]));
    let rawArea = 0, offArea = 0, shadeArea = 0, sumL = 0, sumC = 0;
    /** hex -> {hex, pl, area, parts: Map(key -> area), tex: Set(keys painted by a texture), glass, emissive} */
    const byHex = new Map();
    for (const x of used) {
      const cols = x.textured ? x.cols.map((c) => ({ hex: c.hex, area: x.area * c.w })) : x.hex ? [{ hex: x.hex, area: x.area }] : [];
      for (const c of cols) {
        const pl = place(c.hex);
        const [L, C] = lchOf(c.hex);
        sumL += L * c.area; sumC += C * c.area;
        if (pl.variant) roleArea[pl.role] += c.area;
        if (!pl.exact) rawArea += c.area;
        if (pl.exact) continue;
        const b = byHex.get(c.hex) || { hex: c.hex, pl, area: 0, parts: new Map(), tex: new Set(), glass: false, emissive: false };
        b.area += c.area;
        const f = c.area / (x.area || 1);
        for (const [k, a] of x.parts) { b.parts.set(k, (b.parts.get(k) || 0) + a * f); if (x.textured) b.tex.add(k); }
        b.glass ||= x.glass; b.emissive ||= x.emissive; if (x.plant && x.plant !== 'kerb' && x.plant !== 'pot') b.plant = x.plant;
        byHex.set(c.hex, b);
        if (!pl.variant) { if (pl.dE > OFF_DE) offArea += c.area; else shadeArea += c.area; }
      }
    }
    const raws = [...byHex.values()].sort((a, c) => c.area - a.area || (a.hex < c.hex ? -1 : 1));
    const offs = raws.filter((b) => !b.pl.variant && b.pl.dE > OFF_DE), shades = raws.filter((b) => !b.pl.variant && b.pl.dE <= OFF_DE);
    const ref = (pl) => (pl.livery && pl.livery !== livery ? `@${pl.livery}.${pl.role}` : `@${pl.role}`);
    const caps = roleCaps(cls), [amin, amax] = st.accent_share;
    const pal = paletteOf(st, livery, active, { plants });
    const nearest = (hex, roles) => pal.filter((x) => roles.includes(x.role)).map((x) => ({ x, d: deltaE(hex, x.hex) })).sort((p, q) => p.d - q.d)[0]?.x;
    /**
     * A suitable role for each raw colour in list (largest first): a large surface (a share over the
     * accent maximum) only becomes base or secondary (the first large one base, the next secondary when
     * they are free); glass and glow surfaces keep glass / emissive; a small saturated colour becomes the
     * accent while the accent stays in range; the rest their nearest role, never a detail role over its cap.
     * nearestOnly: every colour to its nearest suitable role (no slots). -> Map(hex -> "@role").
     */
    const roleMap = (list, { nearestOnly = false } = {}) => {
      const out = new Map(), share = (a) => (total ? a / total : 0);
      const have = { ...roleArea };
      const slots = ['base', 'secondary'].filter((r) => share(have[r]) < 0.1);
      const big = (b) => share(b.area) > Math.max(amax, 0.1);
      for (const b of list) {
        let role;
        const s = share(b.area), [, C] = lchOf(b.hex);
        if (b.plant) role = nearest(b.hex, b.plant === 'trunk' ? ['bark'] : b.plant === 'blossom' || b.plant === 'accent' ? ['blossom', 'accent'] : ['foliage', 'foliage_alt']).role; // a plant colour: its plant role
        else if (b.emissive) role = 'emissive';
        else if (b.glass) role = 'glass';
        else if (b.pl.variant && !(big(b) && caps[b.pl.role] !== undefined)) role = b.pl.role;
        else if (big(b)) role = !nearestOnly && slots.length ? slots.shift() : nearest(b.hex, ['base', 'secondary']).role;
        else if (!nearestOnly && C >= 30 && share(have.accent) + s <= amax) role = 'accent';
        else {
          const ok = ['base', 'secondary', 'dark', 'trim', 'metal', 'marking', ...(plants ? ['foliage', 'foliage_alt', 'blossom', 'bark'] : [])].filter((r) => caps[r] === undefined || share(have[r]) + s <= caps[r]);
          role = nearest(b.hex, ok).role;
        }
        const x = role ? pal.find((y) => y.role === role) : null;
        if (!x) continue;
        if (slots.includes(role)) slots.splice(slots.indexOf(role), 1);
        have[role] += b.area;
        out.set(b.hex, ref(x));
      }
      return out;
    };
    /** The part edits that paint every colour of a role map: flat colour fields swapped, textured parts repainted. */
    const mapSet = (map, list, set = {}) => {
      for (const b of list) {
        const to = map.get(b.hex);
        if (!to) continue;
        for (const k of fixable([...b.parts.keys()])) {
          const sp = storedPart(def0, k);
          if (!sp) continue;
          const cur = { ...sp, ...(set[k] || {}) };
          const patch = b.tex.has(k) ? null : colourPatch(cur, b.hex, to);
          if (patch) { set[k] = { ...(set[k] || {}), ...patch }; continue; }
          // a textured part: repainted in the role of its largest dominant colour
          if (b.tex.has(k) && !set[k]?.texture) {
            const top = raws.filter((y) => y.tex.has(k)).sort((p, q) => (q.parts.get(k) || 0) - (p.parts.get(k) || 0))[0];
            const tp = texPatch(cur, map.get(top.hex) ?? to);
            if (tp) set[k] = { ...(set[k] || {}), ...tp };
          }
        }
      }
      return set;
    };
    /** The project bevel on every part whose explicit bevel departs from it (bevel:null = the project's). */
    const oddBevels = () => def0.parts.map((p, i) => [p, i]).filter(([p]) => isObj(p) && BEVEL_PART_TYPES.has(p.type) && p.boolean === undefined && bevelOdd(partBevel(p), want)).map(([p, i]) => p.name ?? i);
    const styleMapCands = (list) => {
      const map = roleMap(list), set = mapSet(map, list), odd = oddBevels();
      const out = [];
      const summary = [...map].slice(0, 4).map(([h, r]) => `${h} -> ${r}`).join(', ') + (map.size > 4 ? `, ${map.size - 4} more` : '');
      // the project bevel on every odd part; then without the smallest ones (a bevel can change how a
      // clipping part meets its neighbour, which the judge refuses)
      const bySize = [...odd].sort((a, b) => (partArea.get(b) || 0) - (partArea.get(a) || 0));
      for (let n = bySize.length; n >= 1 && out.length < 3; n--) {
        const s2 = { ...set }, some = bySize.slice(0, n);
        for (const k of some) s2[k] = { ...(s2[k] || {}), ...bevelReset(storedPart(def0, k)) };
        out.push(cand(setCmd(ctx, s2), `the asset ignores the project style: every raw colour to a role by surface share (${summary}) and the project bevel (${want}) on ${words(some)}: `));
      }
      if (Object.keys(set).length) out.push(cand(setCmd(ctx, set), `the asset ignores the project style: every raw colour to a role by surface share (${summary}): `));
      return out;
    };
    // ---- off palette: all off colours together ----
    const offShare = total ? offArea / total : 0;
    if (offs.length) {
      const keys = [...new Set(offs.flatMap((b) => [...b.parts.keys()]))].map(String);
      const gen = () => {
        const cands = [];
        // a model that ignores the style: the whole-model map first (every raw colour, the project bevel)
        if (offShare >= OFF_ERROR) cands.push(...styleMapCands(raws));
        // every off colour to a suitable role; then every off colour to its nearest suitable role
        for (const o of [{}, { nearestOnly: true }]) { const set = mapSet(roleMap(offs, o), offs); if (Object.keys(set).length) cands.push(cand(setCmd(ctx, set), `use project colours for ${offs.slice(0, 3).map((b) => b.hex).join(', ')}${offs.length > 3 ? ` and ${offs.length - 3} more` : ''}: `)); }
        if (offShare < OFF_ERROR) cands.push(...styleMapCands(raws));
        const map = roleMap(offs);
        return { cands, advice: advice(`paint ${words(keys)} with project role colours (${offs.slice(0, 4).map((b) => `${b.hex} -> ${map.get(b.hex) ?? ref(b.pl)}`).join(', ')}); a colour from a texture: texture:"@<role>" on the part`) };
      };
      if (push('off_palette', offShare >= OFF_ERROR ? 'error' : 'warning', {
        parts: keys, measure: { share: r2(offShare), colours: offs.length, top: offs[0].hex, nearest: ref(offs[0].pl), dE: r2(offs[0].pl.dE) },
        message: `${pc(offShare)} of the surface is off the project palette: ${offs.slice(0, 3).map((b) => `${b.hex} ${pc(b.area / total)} on ${words([...b.parts.keys()].slice(0, 2))} (nearest ${ref(b.pl)}, dE ${Math.round(b.pl.dE)})`).join('; ')}${offs.length > 3 ? `; ${offs.length - 3} more` : ''}`,
        // (a model that ignores the style: this finding and its whole-model fix come first)
        _gen: gen, _rank: offShare >= OFF_ERROR ? 100 + offShare : offShare, ...(offShare >= OFF_ERROR ? { _weight: 15 + 40 * offShare } : {}),
      })) nAllowed++;
    }
    // ---- shades outside a role's range (within dE 25 of it) ----
    const shadeShare = total ? shadeArea / total : 0;
    if (shades.length) {
      const keys = [...new Set(shades.flatMap((b) => [...b.parts.keys()]))].map(String);
      const gen = () => {
        // each shade to its own role, except a large surface near a detail role (base / secondary instead)
        const own = new Map(shades.map((b) => [b.hex, ref(b.pl)])), alt0 = roleMap(shades);
        for (const b of shades) if (caps[b.pl.role] !== undefined && b.area / (total || 1) > Math.max(amax, 0.1)) own.set(b.hex, alt0.get(b.hex));
        const set = mapSet(own, shades);
        const cands = Object.keys(set).length ? [cand(setCmd(ctx, set), `use the role colours themselves for ${shades.slice(0, 3).map((b) => `${b.hex} -> ${own.get(b.hex)}`).join(', ')}: `)] : [];
        const alt = mapSet(roleMap(shades), shades);
        if (Object.keys(alt).length) cands.push(cand(setCmd(ctx, alt), `use suitable roles for ${shades.slice(0, 3).map((b) => b.hex).join(', ')}: `));
        return { cands, advice: advice(`use the role colours for ${shades.slice(0, 4).map((b) => `${b.hex} (${b.pl.why})`).join('; ')}`) };
      };
      if (push('value_range', shadeShare > SHADE_WARN ? 'warning' : 'info', {
        parts: keys, measure: { share: r2(shadeShare), colours: shades.length, top: shades[0].hex },
        message: `${pc(shadeShare)} of the surface in shades outside a role's range: ${shades.slice(0, 3).map((b) => `${b.hex} on ${pc(b.area / total)}: ${b.pl.why}`).join('; ')}`,
        _gen: gen, _rank: shadeShare,
      })) nAllowed++;
    }
    // ---- role use: detail roles on large surfaces, too little base ----
    if (total) {
      const over = Object.entries(caps).filter(([r, cap]) => roleArea[r] / total > cap);
      // (a plant is not a painted prop: no base minimum when plant geometry is most of the surface)
      const plantArea = used.filter((x) => x.plant).reduce((s, x) => s + x.area, 0);
      const lowBase = BASE_MIN_CLASSES.has(cls) && roleArea.base / total < BASE_MIN && !(offShare >= OFF_ERROR) && plantArea / total <= 0.5;
      if (over.length || lowBase) {
        const what = [...over.map(([r, cap]) => `@${r} covers ${pc(roleArea[r] / total)} (a detail role: ${pc(cap)} at most on a ${cls})`), ...(lowBase ? [`@base covers ${pc(roleArea.base / total)} (at least ${pc(BASE_MIN)} of a ${cls})`] : [])];
        const gen = () => {
          // the largest surfaces in an over-used role (or the largest non-base surface) repainted @base
          const cands = [];
          const roleOf = (k) => used.filter((x) => x.parts.has(k) && x.hex).map((x) => place(x.hex)).find((pl) => pl.variant)?.role;
          const bigParts = [...partArea].filter(([k]) => fixable([k]).length).sort((a, c) => c[1] - a[1]);
          for (const [k] of bigParts) {
            const r = roleOf(k);
            if (!r || r === 'base' || r === 'glass' || r === 'emissive') continue;
            if (!over.some(([o]) => o === r) && !lowBase) continue;
            const sp = storedPart(def0, k);
            const patch = sp && paintPatch(sp, '@base');
            if (patch) cands.push(cand(setCmd(ctx, { [k]: patch }), `paint ${nm(k)} (${pc(partArea.get(k) / total)}, now @${r}) in @base: `));
            if (cands.length >= 3) break;
          }
          return { cands, advice: advice(`large calm surfaces are @base (and @secondary); keep ${over.map(([r]) => `@${r}`).join(', ') || 'detail roles'} to details`) };
        };
        if (push('role_use', 'warning', { measure: { ...Object.fromEntries(over.map(([r]) => [r, r2(roleArea[r] / total)])), base: r2(roleArea.base / total) }, message: `${what.join('; ')}: the roles read wrong on this asset`, _gen: gen, _rank: over.length + (lowBase ? 1 : 0) })) nAllowed++;
      }
    }
    // ---- accent share ----
    const accent = total ? roleArea.accent / total : 0;
    // (a plant needs no accent spot: no finding when plant geometry is most of the surface)
    const plantShare = total ? used.filter((x) => x.plant).reduce((s, x) => s + x.area, 0) / total : 0;
    if (total && accent < amin && plantShare <= 0.5) {
      const gen = () => {
        // the smallest parts that are not glass, emissive or accent already, painted accent, whose share fits the range
        const cands = [];
        const list = [...partArea].filter(([k, a]) => fixable([k]).length && a / total >= amin && a / total <= amax * 0.8).sort((a, c) => a[1] - c[1]);
        for (const [k] of list) {
          const sp = storedPart(def0, k);
          if (!sp || sp.glass || NON_SOLID.has(sp.type)) continue;
          const patch = paintPatch(sp, '@accent');
          if (patch) cands.push(cand(setCmd(ctx, { [k]: patch }), `paint ${nm(k)} in the accent ${st.roles.accent} (${pc((partArea.get(k) || 0) / total)} of the surface): `));
          if (cands.length >= 4) break;
        }
        return { cands, advice: advice(`give one small, visible part (a handle, a stripe, a button) @accent: ${pc(amin)}-${pc(amax)} of the surface`) };
      };
      if (push('accent_missing', accent > 0 ? 'info' : 'warning', { measure: { accent_share: r2(accent), min: amin }, message: `accent ${st.roles.accent} covers ${pc(accent)} of the surface (project range ${pc(amin)}-${pc(amax)}): ${accent > 0 ? 'a little under the range' : 'add one accent spot'}`, _gen: gen, _rank: amin - accent })) nAllowed++;
    } else if (total && accent > amax) {
      const gen = () => {
        const acc = used.filter((x) => x.hex && place(x.hex).role === 'accent').flatMap((x) => [...x.parts]).sort((a, c) => c[1] - a[1]);
        const cands = [];
        for (const [k] of acc) {
          if (!fixable([k]).length) continue;
          const sp = storedPart(def0, k);
          if (!sp) continue;
          for (const to of ['@secondary', '@base']) {
            const set = {};
            for (const x of used) if (x.hex && place(x.hex).role === 'accent' && x.parts.has(k)) { const patch = colourPatch(sp, x.hex, to); if (patch) Object.assign(set[k] || (set[k] = {}), patch); }
            if (Object.keys(set).length) cands.push(cand(setCmd(ctx, set), `repaint ${nm(k)} from the accent to ${to}: `));
          }
          if (cands.length >= 4) break;
        }
        return { cands, advice: advice(`keep the accent to ${pc(amax)} of the surface or less: repaint the largest accent parts @secondary or @base`) };
      };
      if (push('accent_overused', 'warning', { measure: { accent_share: r2(accent), max: amax }, message: `accent covers ${pc(accent)} of the surface (project range ${pc(amin)}-${pc(amax)}): an accent is a small highlight`, _gen: gen, _rank: accent - amax })) nAllowed++;
    }
    // ---- materials (draw calls) ----
    const mBudget = Math.min(st.budgets.materials[cls], st.budgets.draw_calls?.[cls] ?? Infinity);
    if (used.length > mBudget) {
      const gen = () => {
        // every raw colour (off, shade or variant) to its role: fewer distinct colours
        const map = new Map(raws.map((b) => [b.hex, b.pl.variant ? ref(b.pl) : null]));
        for (const [h, r] of roleMap(raws.filter((b) => !b.pl.variant))) map.set(h, r);
        const set = mapSet(map, raws);
        return { cands: Object.keys(set).length ? [cand(setCmd(ctx, set), 'use role colours only (each raw colour becomes a role, fewer materials): ')] : [], advice: advice(`${used.length} materials is over the ${cls} budget of ${mBudget}: use fewer distinct colours (role colours only) and one material per role`) };
      };
      if (push('materials', used.length > 1.5 * mBudget ? 'error' : 'warning', { measure: { materials: used.length, budget: mBudget }, message: `${used.length} materials (draw calls) for a ${cls}; the project budget is ${mBudget}`, _gen: gen, _rank: used.length - mBudget })) nAllowed++;
    }
    // ---- material set: metal / roughness inside a project material ----
    const mats = Object.entries(st.materials || {}).filter(([, m]) => !m.glass && !m.emissive);
    const inSet = (p) => mats.some(([, m]) => p.metal >= m.metal[0] - 1e-6 && p.metal <= m.metal[1] + 1e-6 && p.rough >= m.rough[0] - 1e-6 && p.rough <= m.rough[1] + 1e-6);
    if (mats.length) {
      const off = used.filter((x) => x.pbr && !x.glass && !x.emissive && !inSet(x.pbr));
      if (off.length) {
        const keys = [...new Set(off.flatMap((x) => [...x.parts.keys()]))].map(String);
        const share = off.reduce((s, x) => s + x.area, 0) / (total || 1);
        const near = (p) => mats.map(([n, m]) => ({ n, m, d: Math.hypot(p.metal - (m.metal[0] + m.metal[1]) / 2, p.rough - (m.rough[0] + m.rough[1]) / 2) })).sort((a, b) => a.d - b.d)[0];
        const gen = () => {
          const set = {};
          for (const x of off) { const nb = near(x.pbr), mid = { metal: r2((nb.m.metal[0] + nb.m.metal[1]) / 2), rough: r2((nb.m.rough[0] + nb.m.rough[1]) / 2) }; for (const k of fixable([...x.parts.keys()])) if (storedPart(def0, k)) set[k] = { material: mid }; }
          return { cands: Object.keys(set).length ? [cand(setCmd(ctx, set), `use the project material set (${[...new Set(off.map((x) => near(x.pbr).n))].join(', ')}): `)] : [], advice: advice(`pick metal / rough inside a project material: ${mats.map(([n, m]) => `${n} metal ${m.metal.join('-')} rough ${m.rough.join('-')}`).join('; ')}`) };
        };
        if (push('material_range', 'warning', { parts: keys, measure: { share: r2(share), materials: off.length }, message: `${off.map((x) => `metal ${x.pbr.metal} rough ${x.pbr.rough}`).slice(0, 3).join(', ')} on ${words(keys)}: outside the project material set (${mats.map(([n]) => n).join(', ')})`, _tag: 'pbr', _parts: keys, _gen: gen, _rank: share })) nAllowed++;
      }
    }
    // ---- noise: small-detail density ----
    let details = 0, dens = 0, limit = 0, tier = 'small', areaM2 = 0;
    if (ctx.bounds) {
      const ext = [0, 1, 2].map((k) => (ctx.bounds.max[k] - ctx.bounds.min[k]) / U), M = Math.max(...ext);
      tier = TIERS.find(([, lim]) => M < lim)[0];
      areaM2 = 2 * (ext[0] * ext[1] + ext[1] * ext[2] + ext[2] * ext[0]);
      const cut = DETAIL_SHARE * M * U;
      const owners = new Map();
      // (A2b, fp_weapon: a held weapon is read at the hand's scale, whatever its length: the small tier's
      // limit, so the allowance grows with the gun's length through its bounding-box surface; its working parts
      // (a pivot of their own: trigger, selector, bolt, magazine) and the parts of its socketed attachments
      // (sight_, muzzle_, underbarrel_, magazine_ of a designed weapon) are its function, counted apart)
      const weapon = cls === 'fp_weapon';
      const subs = weapon ? Object.keys(def0.archetype?.resolved?.subs || {}) : [];
      const working = weapon ? new Set(def0.parts.filter((p) => isObj(p) && !p.boolean && (p.pivot || subs.some((k) => String(p.name || '').startsWith(`${k}_`)))).map((p) => p.name)) : new Set();
      let functional = 0;
      for (const c of ctx.components()) {
        if ((c.id & 255) === 0) ctx.tick();
        const q = c.q;
        // (leaves, blossom heads and tufts of a plant are its form, not surface greebles)
        if (!q || q.hidden || NON_SOLID.has(q.type) || PLANT_PART_TYPES.has(q.type) || PLANT_PART_TYPES.has(q.p?.type) || !c.bounds) continue;
        const s = Math.max(...[0, 1, 2].map((k) => c.bounds.max[k] - c.bounds.min[k]));
        if (s < cut && working.has(q.label)) functional++;
        else if (s < cut) { details++; const k = q.target ?? `@${q.label}`; owners.set(k, (owners.get(k) || 0) + 1); }
      }
      if (weapon) tier = 'small';
      limit = st.density[cls]?.[tier] ?? 0;
      dens = areaM2 > 0 ? details / Math.max(areaM2, 0.01) : 0;
      if (dens > limit && details > 3) {
        const top = [...owners].sort((a, b) => b[1] - a[1]);
        const gen = () => {
          const cands = [];
          for (const [k] of top.slice(0, 4)) {
            if (!fixable([k]).length) continue;
            const sp = storedPart(def0, k);
            if (!sp) continue;
            for (const f of [0.5, 0.25]) {
              if (sp.type === 'greeble') cands.push(cand(setCmd(ctx, { [k]: { density: r2((Number(sp.density ?? 0.45)) * f) } }), `thin out the greebles of ${nm(k)} (density x${f}): `));
              for (const gk of ['greeble', 'greebles']) if (sp[gk] !== undefined) {
                const thin = (g) => (isObj(g) ? { ...g, density: r2(Number(g.density ?? 0.45) * f) } : g);
                cands.push(cand(setCmd(ctx, { [k]: { [gk]: Array.isArray(sp[gk]) ? sp[gk].map(thin) : thin(sp[gk]) } }), `thin out the greebles on ${nm(k)} (density x${f}): `));
              }
              if (sp.array && Number(sp.array.count) > 3) cands.push(cand(setCmd(ctx, { [k]: { array: { ...sp.array, count: Math.max(2, Math.round(Number(sp.array.count) * f)) } } }), `fewer copies of ${nm(k)} (array count x${f}): `));
            }
            // the greebles removed (a greeble part, or the greebles of a part): the clean style keeps big calm faces
            if (sp.type === 'greeble') cands.push(cand(setCmd(ctx, { [k]: null }), `remove the greeble part ${nm(k)} (${owners.get(k)} small details): `));
            for (const gk of ['greeble', 'greebles']) if (sp[gk] !== undefined) cands.push(cand(setCmd(ctx, { [k]: { [gk]: null } }), `remove the greebles on ${nm(k)}: `));
          }
          return { cands, advice: advice(`${details} small details on ${r2(areaM2)} m2 is busier than the ${st.preset} style allows: remove or merge small parts (most on ${words(top.map(([k]) => k))}) and gather detail at 1-2 focal areas`) };
        };
        if (push('noise', dens > 2.5 * limit ? 'error' : 'warning', { parts: top.slice(0, 12).map(([k]) => String(k)), measure: { details, per_m2: r2(dens), limit, tier, ...(weapon ? { working: functional } : {}) }, message: `${details} small details (${r2(dens)} per m2 of its bounding-box surface; ${cls} ${tier} limit ${limit}): noisy for a ${st.preset} style`, _parts: top.slice(0, 12).map(([k]) => String(k)), _gen: gen, _rank: dens / (limit || 1) })) nAllowed++;
      }
    }
    // ---- wear / rust / grime ----
    if (st.wear !== 'any') {
      const re = st.wear === 'none' ? WEAR_RE : RUST_RE, kitRe = st.wear === 'none' ? KIT_WEAR_RE : KIT_RUST_RE;
      const set = {}, what = new Set(), manual = [];
      def0.parts.forEach((p, i) => {
        if (!isObj(p)) return;
        const k = p.name ?? i, patch = {};
        if (p.broken !== undefined && p.broken !== false && p.broken !== null) { patch.broken = null; what.add('broken edges'); }
        if (st.wear === 'none' && p.wetness !== undefined && p.wetness !== null && Number(p.wetness) > 0) { patch.wetness = null; what.add('wetness'); }
        if (Array.isArray(p.overlays) && p.overlays.some((o) => isObj(o) && re.test(String(o.texture ?? '')))) { const keep = p.overlays.filter((o) => !(isObj(o) && re.test(String(o.texture ?? '')))); patch.overlays = keep.length ? keep : null; what.add('wear overlays'); }
        for (const f of TEX_FIELDS) {
          const v = p[f];
          if (typeof v !== 'string' || COLOUR_RE.test(v) || v.startsWith('@')) continue;
          if (kitRe.test(v)) {
            // a worn kit texture: repainted in the role nearest its dominant colour (a large part: base or secondary)
            const b = raws.filter((y) => y.tex.has(k) || y.tex.has(String(k))).sort((x, y) => y.area - x.area)[0];
            // (a large part becomes the base, the large calm surface; a small one its nearest role)
            const big = (partArea.get(k) || 0) / (total || 1) > Math.max(amax, 0.1);
            const near = b && !big ? nearest(b.hex, ['base', 'secondary', 'dark', 'trim', 'metal']) : null;
            patch[f] = near ? ref(near) : '@base';
            what.add('worn kit textures');
          } else if (re.test(v)) { manual.push(`${nm(k)} ${f} "${v}"`); what.add('worn textures'); }
        }
        if (Object.keys(patch).length) set[k] = patch;
      });
      const modelOv = Array.isArray(def0.overlays) && def0.overlays.some((o) => isObj(o) && re.test(String(o.texture ?? '')));
      if (modelOv) what.add('model overlays');
      const coh = isObj(def0.unwrap) && isObj(def0.unwrap.cohesion) ? def0.unwrap.cohesion : null;
      const grime = st.wear === 'none' && coh && coh.grime !== undefined && coh.grime !== false && coh.grime !== null;
      if (grime) what.add('atlas grime');
      if (what.size) {
        const keys = Object.keys(set);
        const gen = () => {
          const cands = [];
          if (keys.length) cands.push(cand(setCmd(ctx, set), `remove ${[...what].filter((w) => w !== 'worn textures' && w !== 'atlas grime' && w !== 'model overlays').join(', ')} (the project is clean): `));
          if (modelOv) { const keep = def0.overlays.filter((o) => !(isObj(o) && re.test(String(o.texture ?? '')))); const v = keep.length ? keep : null; cands.push(cand(defCmd(ctx, { overlays: v }), 'remove the wear overlays of the model (the project is clean): ')); }
          // the atlas cohesion pass without its grime (and without edge wear) on a clean project
          if (grime) { const u = { ...def0.unwrap, cohesion: { ...coh, grime: false, ...(isObj(coh.edges) ? { edges: { ...coh.edges, wear: 0 } } : {}) } }; cands.push(cand(defCmd(ctx, { unwrap: u }), 'bake the atlas without grime or edge wear (the project is clean): ')); }
          return { cands, advice: advice(`the ${st.preset} style has wear "${st.wear}": remove ${[...what].join(', ')}${manual.length ? ` (by hand: ${manual.slice(0, 3).join('; ')})` : ''}`) };
        };
        if (push('wear', st.wear === 'none' ? 'error' : 'warning', { parts: keys, measure: { features: what.size }, message: `${[...what].join(', ')}${keys.length ? ` on ${words(keys)}` : ''}: the project style ${st.wear === 'none' ? 'is clean (wear "none"), never rusty or worn' : 'allows light wear only (no rust, corrosion or broken edges)'}`, _parts: keys, _gen: gen, _rank: what.size })) nAllowed++;
      }
    }
    // ---- triangle budget ----
    const tBudget = st.budgets.triangles[cls], nt = S.nt;
    if (nt > tBudget) {
      const heavy = parts.filter((q) => q.target !== null && q.tris.length).sort((a, b) => b.tris.length - a.tris.length).slice(0, 3);
      const gen = () => {
        const cands = [];
        for (const q of heavy) {
          const sp = storedPart(def0, q.target);
          if (sp && Number(sp.segments) > 8) cands.push(cand(setCmd(ctx, { [q.target]: { segments: Math.max(6, Math.round(Number(sp.segments) / 2)) } }), `halve the segments of ${nm(q.target)} (${q.tris.length} triangles): `));
        }
        return { cands, advice: advice(`${nt} triangles is over the project's ${cls} budget of ${tBudget}: lower segments on the heaviest parts (${heavy.map((q) => `${nm(q.label)} ${q.tris.length}`).join(', ')}) or art_model decimate`) };
      };
      if (push('budget', nt > 2 * tBudget ? 'error' : 'warning', { measure: { triangles: nt, budget: tBudget }, message: `${nt} triangles; the project budget for a ${cls} is ${tBudget}`, _gen: gen, _rank: nt / tBudget })) nAllowed++;
    }
    // ---- bevel character ----
    const odd = [];
    def0.parts.forEach((p, i) => {
      if (!isObj(p) || !BEVEL_PART_TYPES.has(p.type) || p.boolean !== undefined) return;
      if (bevelOdd(partBevel(p), want)) odd.push({ k: p.name ?? i, c: bevelChar(partBevel(p)), p });
    });
    // one finding per part (each fix verifies on its own); an error while those parts cover over
    // BEVEL_ERROR of the surface together
    const oddShare = total ? odd.reduce((s, o) => s + (partArea.get(o.k) || 0), 0) / total : 0;
    for (const o of odd) {
      const k = o.k, ps = total ? (partArea.get(k) || 0) / total : 0;
      const gen = () => ({ cands: [cand(setCmd(ctx, { [k]: bevelReset(o.p) }), `take the project bevel (${want}) on ${nm(k)} (bevel:null): `)], advice: advice(`bevel ${nm(k)} like the rest of the project (${want}): remove its bevel option (bevel:null)`) });
      if (push('bevel', oddShare > BEVEL_ERROR ? 'error' : 'warning', { parts: [String(k)], measure: { share: r2(ps), all_share: r2(oddShare) }, message: `${nm(k)} is bevelled ${o.c} where the project is ${want} (${pc(ps)} of the surface; ${odd.length} part${odd.length === 1 ? '' : 's'}, ${pc(oddShare)}, depart from the project bevel)`, _tag: String(k), _gen: gen, _rank: ps })) nAllowed++;
    }
    // ---- texel density ----
    const tdWant = st.texel_density?.[cls], td = Number(def0.texel_density);
    if (tdWant && Number.isFinite(td) && (td > 2 * tdWant || td < tdWant / 2)) {
      const gen = () => ({ cands: [cand(defCmd(ctx, { texel_density: tdWant }), `use the project texel density for a ${cls}: `)], advice: advice(`set texel_density to ${tdWant} px per metre (the project's ${cls} density)`) });
      if (push('texel', 'warning', { measure: { texel_density: td, project: tdWant }, message: `texel_density ${td} px per metre; the project's ${cls} density is ${tdWant} (assets side by side would look ${td > tdWant ? 'sharper' : 'blurrier'})`, _gen: gen, _rank: Math.abs(Math.log2(td / tdWant)) })) nAllowed++;
    }
    const share = (a) => (total ? Math.round((a / total) * 1000) / 1000 : 0);
    return {
      issues,
      metrics: {
        project: P.name, preset: st.preset, revision: st.revision, ...(livery ? { livery } : {}),
        roles: Object.fromEntries(Object.entries(roleArea).filter(([, a]) => a > 0).map(([r, a]) => [r, share(a)])),
        raw_share: share(rawArea), off_share: share(offArea), shade_share: share(shadeArea), accent_share: share(roleArea.accent),
        mean_L: total ? Math.round(sumL / total) : 0, mean_C: total ? Math.round(sumC / total) : 0,
        materials: used.length, materials_budget: mBudget, details, per_m2: r2(dens), detail_limit: limit, tier,
        triangles: nt, triangle_budget: tBudget, bevel: want, ...(Number.isFinite(td) ? { texel_density: td } : {}),
        ...(nAllowed ? { allowed: nAllowed } : {}),
      },
    };
  },
};
