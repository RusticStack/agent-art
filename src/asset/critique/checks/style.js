// style: departures from the project's 3D style (G1, plan decision D16). Runs only for a smooth model
// in an art_project that has a style (ops.js passes it as opts.projectStyle; the critique then lists
// this check with the others; models outside a styled project never see it).
//
// Finding kinds (measure.kind; art_asset allow {name, kinds:[..]} turns a kind into info):
//   off_palette     a colour farther than dE 25 from every project role colour (perceptual CIE Lab)
//   value_range     a colour near a role but outside that role's L* (value) / chroma (saturation) / hue range
//   accent_missing  the accent role covers less than accent_share[0] of the visible surface
//   accent_overused the accent role covers more than accent_share[1]
//   materials       more distinct materials (draw calls) than the class budget
//   material_range  a metal / roughness pair outside every material of the project set
//   noise           small details (shells under 15% of the model's size) per m2 of bounding-box surface over the class limit
//   wear            rust / grime / broken edges / wetness / wear overlays where the project forbids them (wear "none"; "light" forbids rust and broken)
//   budget          triangles over the project budget for the class
//   bevel           an explicit bevel two characters away from the project's (sharp on a soft project, round on an angular one)
//   texel           texel_density more than 2x off the project's for the class
// Every finding offers candidate edits (role colours, a smaller greeble density, bevel:null = the project
// default, ...) that the critique applies in memory, rebuilds and re-judges before it prints one.
import { NON_SOLID } from '../context.js';
import { setCmd, cand, advice, nm } from '../fixes.js';
import { CLASSES } from '../../../model/style.js';
import { placeColour, paletteOf, activeRoles, deltaE, hexOf, lchOf, OFF_DE, BEVELS, BEVEL_PART_TYPES, TIERS, ROLES } from '../../../projectstyle.js';

export const STYLE_KINDS = ['off_palette', 'value_range', 'accent_missing', 'accent_overused', 'materials', 'material_range', 'noise', 'wear', 'budget', 'bevel', 'texel'];
/** A detail is a shell whose largest side is under this share of the model's largest side. */
export const DETAIL_SHARE = 0.15;
const WEAR_RE = /rust|grime|dirt|grunge|worn|wear|scratch|moss|stain|soot|decay|corro|mud/i;
const RUST_RE = /rust|corro|decay/i;
const COLOUR_RE = /^(#|rgb|hsl)/i;
/** Fields whose strings are names, never colours (the same list as projectstyle.js resolution). */
const SKIP = new Set(['name', 'id', 'parent', 'type', 'text', 'label', 'anchor', 'canvas', 'model', 'mesh', 'notes', 'tag', 'ctm_tag', 'target', 'clip', 'deploy_clip', 'font', 'kinds', 'models']);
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
/** Bevel character of an explicit bevel option (null: the project's default, or not set). */
function bevelChar(b) {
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
/** A model-level edit (texel_density, overlays) as a verified-able command: idef = the internal patch. */
function defCmd(ctx, patch, shown = patch) {
  const body = Object.entries(shown).map(([k, v]) => `${k}:${JSON.stringify(v)}`).join(', ');
  return { kind: 'command', text: `art_model update {name:${JSON.stringify(ctx.def0.name)}, ${body}}`, apply: { tool: 'art_model', args: { action: 'update', name: ctx.def0.name, ...shown } }, idef: patch };
}

export default {
  id: 'style',
  title: 'departures from the project style',
  cost: '~0.2 s per 100k triangles',
  applies: (ctx) => (!ctx.project ? 'the model is in no art_project with a 3D style' : ctx.spec.style !== 'smooth' ? 'pixel style: the project style judges smooth models' : true),
  run(ctx) {
    const { soup: S, spec, parts, def0 } = ctx, P = ctx.project, st = P.style;
    const cls = CLASSES[spec.class] ? spec.class : 'prop';
    const act = activeRoles(st, def0.livery), livery = act.livery, active = def0._project_roles ?? act.roles;
    const allowed = new Set([].concat(def0.critique?.allow?.style || []).map(String));
    const U = spec.units_per_metre;
    // ---- surface by group (colour / material) and by part ----
    const G = S.groups.map((g) => {
      const t = g.tex || {}, flat = t.width * t.height <= 1 && t.data;
      let hex = null;
      if (flat) hex = hexOf([t.data[0], t.data[1], t.data[2]]);
      return { g, hex, textured: !flat, glass: !!t.material?.glass, emissive: !!t.emissive, pbr: t.pbr || null, area: 0, parts: new Map() };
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
        _key: `style|${kind}|${x._tag ?? ''}`, _labels: [...(x._parts || []), `#${kind}${x._tag ? `:${x._tag}` : ''}`],
        ...(allow ? { fix: `allowed by the author (art_asset allow {name:${JSON.stringify(def0.name)}, kinds:null} takes it back)`, fix_kind: 'advice' } : { _gen: x._gen }),
        _rank: x._rank ?? 0,
      });
      delete issues[issues.length - 1]._tag; delete issues[issues.length - 1]._parts;
      return allow;
    };
    let nAllowed = 0;
    const fixable = (keys) => keys.filter((k) => typeof k === 'number' || !String(k).startsWith('@'));
    const words = (keys) => keys.slice(0, 4).map((k) => nm(k)).join(', ') + (keys.length > 4 ? ` and ${keys.length - 4} more` : '');
    // ---- colours: each flat colour against the palette ----
    const roleArea = Object.fromEntries(ROLES.map((r) => [r, 0]));
    let rawArea = 0, offArea = 0, sumL = 0, sumC = 0;
    const byHex = new Map();
    for (const x of used) {
      if (x.textured || !x.hex) continue;
      const pl = placeColour(st, x.hex, livery, active);
      const [L, C] = lchOf(x.hex);
      sumL += L * x.area; sumC += C * x.area;
      if (pl.variant) roleArea[pl.role] += x.area;
      if (!pl.exact) rawArea += x.area;
      if (pl.variant) continue;
      offArea += x.area;
      const b = byHex.get(x.hex) || { hex: x.hex, pl, area: 0, parts: new Map() };
      b.area += x.area;
      for (const [k, a] of x.parts) b.parts.set(k, (b.parts.get(k) || 0) + a);
      byHex.set(x.hex, b);
    }
    const ref = (pl) => (pl.livery && pl.livery !== livery ? `@${pl.livery}.${pl.role}` : `@${pl.role}`);
    for (const b of [...byHex.values()].sort((a, c) => c.area - a.area || (a.hex < c.hex ? -1 : 1))) {
      const share = total ? b.area / total : 0, keys = [...b.parts.keys()], kind = b.pl.dE > OFF_DE ? 'off_palette' : 'value_range';
      const to = ref(b.pl);
      const gen = () => {
        // the nearest role colours in order (a big surface never becomes the accent or a warning colour;
        // glass and glow only for glass and emissive surfaces); each is verified, the first that passes is the fix
        const special = used.some((x) => x.hex === b.hex && (x.glass || x.emissive));
        const big = share > st.accent_share[1];
        const tries = paletteOf(st, livery, active).filter((x) => (special || !['glass', 'emissive'].includes(x.role)) && !(big && ['accent', 'warning'].includes(x.role)))
          .map((x) => ({ x, d: deltaE(b.hex, x.hex) })).sort((p, q) => p.d - q.d).map(({ x }) => ref(x)).filter((v, i, l) => l.indexOf(v) === i);
        const order = [...(tries.includes(to) ? [to] : []), ...tries.filter((v) => v !== to)].slice(0, 3);
        const cands = [];
        for (const role of order) {
          const set = {};
          for (const k of fixable(keys)) { const sp = storedPart(def0, k); const patch = sp && colourPatch(sp, b.hex, role); if (patch) set[k] = patch; }
          if (Object.keys(set).length) cands.push(cand(setCmd(ctx, set), `use the project colour ${role} for ${b.hex} on ${words(Object.keys(set))}: `));
        }
        if (!cands.length) return { cands: [], advice: advice(`paint ${words(keys)} with a project colour by hand (the colour ${b.hex} comes from a texture or a kit default, not a part field); nearest role ${to}`) };
        return { cands, advice: advice(`use a project role colour instead of ${b.hex} on ${words(keys)} (nearest ${order.join(', ')})`) };
      };
      if (push(kind, share > 0.25 ? 'error' : 'warning', {
        parts: keys.map(String), measure: { colour: b.hex, nearest: to, dE: r2(b.pl.dE), share: r2(share) },
        message: kind === 'off_palette' ? `${b.hex} on ${pc(share)} of the surface is not a project colour (nearest ${to}, dE ${Math.round(b.pl.dE)})` : `${b.hex} on ${pc(share)} of the surface: ${b.pl.why}`,
        _tag: b.hex, _parts: keys.map(String), _gen: gen, _rank: share,
      })) nAllowed++;
    }
    // ---- accent share ----
    const accent = total ? roleArea.accent / total : 0, [amin, amax] = st.accent_share;
    if (total && accent < amin) {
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
      if (push('accent_missing', 'warning', { measure: { accent_share: r2(accent), min: amin }, message: `accent ${st.roles.accent} covers ${pc(accent)} of the surface (project range ${pc(amin)}-${pc(amax)}): add one accent spot`, _gen: gen, _rank: amin - accent })) nAllowed++;
    } else if (total && accent > amax) {
      const gen = () => {
        const acc = used.filter((x) => x.hex && placeColour(st, x.hex, livery, active).role === 'accent').flatMap((x) => [...x.parts]).sort((a, c) => c[1] - a[1]);
        const cands = [];
        for (const [k] of acc) {
          if (!fixable([k]).length) continue;
          const sp = storedPart(def0, k);
          if (!sp) continue;
          for (const to of ['@secondary', '@base']) {
            const set = {};
            for (const x of used) if (x.hex && placeColour(st, x.hex, livery, active).role === 'accent' && x.parts.has(k)) { const patch = colourPatch(sp, x.hex, to); if (patch) Object.assign(set[k] || (set[k] = {}), patch); }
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
        const set = {};
        for (const b of byHex.values()) for (const k of fixable([...b.parts.keys()])) { const sp = storedPart(def0, k); const patch = sp && colourPatch({ ...sp, ...(set[k] || {}) }, b.hex, ref(b.pl)); if (patch) set[k] = { ...(set[k] || {}), ...patch }; }
        for (const x of used) {
          if (x.textured || !x.hex) continue;
          const pl = placeColour(st, x.hex, livery, active);
          if (pl.exact || !pl.variant) continue;
          for (const k of fixable([...x.parts.keys()])) { const sp = storedPart(def0, k); const patch = sp && colourPatch({ ...sp, ...(set[k] || {}) }, x.hex, ref(pl)); if (patch) set[k] = { ...(set[k] || {}), ...patch }; }
        }
        return { cands: Object.keys(set).length ? [cand(setCmd(ctx, set), 'use role colours only (each raw colour becomes its nearest role, fewer materials): ')] : [], advice: advice(`${used.length} materials is over the ${cls} budget of ${mBudget}: use fewer distinct colours (role colours only) and one material per role`) };
      };
      if (push('materials', used.length > 2 * mBudget ? 'error' : 'warning', { measure: { materials: used.length, budget: mBudget }, message: `${used.length} materials (draw calls) for a ${cls}; the project budget is ${mBudget}`, _gen: gen, _rank: used.length - mBudget })) nAllowed++;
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
      for (const c of ctx.components()) {
        if ((c.id & 255) === 0) ctx.tick();
        const q = c.q;
        if (!q || q.hidden || NON_SOLID.has(q.type) || !c.bounds) continue;
        const s = Math.max(...[0, 1, 2].map((k) => c.bounds.max[k] - c.bounds.min[k]));
        if (s < cut) { details++; const k = q.target ?? `@${q.label}`; owners.set(k, (owners.get(k) || 0) + 1); }
      }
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
          }
          return { cands, advice: advice(`${details} small details on ${r2(areaM2)} m2 is busier than the ${st.preset} style allows: remove or merge small parts (most on ${words(top.map(([k]) => k))}) and gather detail at 1-2 focal areas`) };
        };
        if (push('noise', dens > 2.5 * limit ? 'error' : 'warning', { parts: top.slice(0, 12).map(([k]) => String(k)), measure: { details, per_m2: r2(dens), limit, tier }, message: `${details} small details (${r2(dens)} per m2 of its bounding-box surface; ${cls} ${tier} limit ${limit}): noisy for a ${st.preset} style`, _parts: top.slice(0, 12).map(([k]) => String(k)), _gen: gen, _rank: dens / (limit || 1) })) nAllowed++;
      }
    }
    // ---- wear / rust / grime ----
    if (st.wear !== 'any') {
      const re = st.wear === 'none' ? WEAR_RE : RUST_RE;
      const set = {}, what = new Set(), manual = [];
      def0.parts.forEach((p, i) => {
        if (!isObj(p)) return;
        const k = p.name ?? i, patch = {};
        if (p.broken !== undefined && p.broken !== false && p.broken !== null) { patch.broken = null; what.add('broken edges'); }
        if (st.wear === 'none' && p.wetness !== undefined && p.wetness !== null && Number(p.wetness) > 0) { patch.wetness = null; what.add('wetness'); }
        if (Array.isArray(p.overlays) && p.overlays.some((o) => isObj(o) && re.test(String(o.texture ?? '')))) { const keep = p.overlays.filter((o) => !(isObj(o) && re.test(String(o.texture ?? '')))); patch.overlays = keep.length ? keep : null; what.add('wear overlays'); }
        for (const f of ['texture', 'top', 'side', 'bottom']) if (typeof p[f] === 'string' && !COLOUR_RE.test(p[f]) && re.test(p[f])) { manual.push(`${nm(k)} ${f} "${p[f]}"`); what.add('worn textures'); }
        if (Object.keys(patch).length) set[k] = patch;
      });
      const modelOv = Array.isArray(def0.overlays) && def0.overlays.some((o) => isObj(o) && re.test(String(o.texture ?? '')));
      if (modelOv) what.add('model overlays');
      if (def0.unwrap?.cohesion?.grime && st.wear === 'none') { manual.push('unwrap.cohesion.grime (the atlas grime pass)'); what.add('atlas grime'); }
      if (what.size) {
        const keys = Object.keys(set);
        const gen = () => {
          const cands = [];
          if (keys.length) cands.push(cand(setCmd(ctx, set), `remove ${[...what].filter((w) => w !== 'worn textures' && w !== 'atlas grime' && w !== 'model overlays').join(', ')} (the project is clean): `));
          if (modelOv) { const keep = def0.overlays.filter((o) => !(isObj(o) && re.test(String(o.texture ?? '')))); const v = keep.length ? keep : null; cands.push(cand(defCmd(ctx, { overlays: v }), 'remove the wear overlays of the model (the project is clean): ')); }
          return { cands, advice: advice(`the ${st.preset} style has wear "${st.wear}": remove ${[...what].join(', ')}${manual.length ? ` (by hand: ${manual.slice(0, 3).join('; ')})` : ''}`) };
        };
        if (push('wear', 'warning', { parts: keys, measure: { features: what.size }, message: `${[...what].join(', ')}${keys.length ? ` on ${words(keys)}` : ''}: the project style is clean (wear "${st.wear}"), never rusty or worn`, _parts: keys, _gen: gen, _rank: what.size })) nAllowed++;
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
    const want = st.shape?.bevel ?? 'crisp', wi = BEVELS.indexOf(want);
    const odd = [];
    def0.parts.forEach((p, i) => {
      if (!isObj(p) || !BEVEL_PART_TYPES.has(p.type) || p.boolean !== undefined) return;
      const c = bevelChar(p.bevel);
      if (c && Math.abs(BEVELS.indexOf(c) - wi) >= 2) odd.push({ k: p.name ?? i, c });
    });
    if (odd.length) {
      const keys = odd.map((o) => String(o.k));
      const gen = () => ({ cands: [cand(setCmd(ctx, Object.fromEntries(odd.map((o) => [o.k, { bevel: null }]))), `take the project bevel (${want}) on ${words(keys)} (bevel:null): `)], advice: advice(`bevel ${words(keys)} like the rest of the project (${want})`) });
      if (push('bevel', 'warning', { parts: keys, measure: { parts: odd.length }, message: `${words(keys)} ${odd.length === 1 ? 'is' : 'are'} bevelled ${[...new Set(odd.map((o) => o.c))].join(' / ')} where the project is ${want}`, _parts: keys, _gen: gen, _rank: odd.length })) nAllowed++;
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
        raw_share: share(rawArea), off_share: share(offArea), accent_share: share(roleArea.accent),
        mean_L: total ? Math.round(sumL / total) : 0, mean_C: total ? Math.round(sumC / total) : 0,
        materials: used.length, materials_budget: mBudget, details, per_m2: r2(dens), detail_limit: limit, tier,
        triangles: nt, triangle_budget: tBudget, bevel: want, ...(Number.isFinite(td) ? { texel_density: td } : {}),
        ...(nAllowed ? { allowed: nAllowed } : {}),
      },
    };
  },
};
