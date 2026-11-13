// Place critique, richness (package Z3, limits P1 / P6). The other checks look for defects, so a slab with two boxes,
// a few lamps and a bench scored like a designed place. This part measures what IS there, as seven cues from 0 to 1:
//   forms     how much the big built forms are worked (distinct faces per 100 m2 of their surface: a plain box has
//             about 1-3, a facade with bays, fins, sills, a canopy and a roof kit has 30 or more)
//   floor     the floor finish (levels, a laid pattern, a second floor colour or paint markings)
//   layers    foreground edge (railings, walls, hedges), midground groups (seats and props), a landmark, a backdrop
//             beyond the floor (a skyline, far models)
//   variety   how many kinds of things dress it
//   planting  trees and planted area
//   life      seating, lights, props, people / holograms / signs
//   density   the share of the floor within 1.5 m of something
// The weighted mean is measures.richness.score (0-100). The place score is the defect score held under a cap of
// 60 + 0.4 x richness (richnessCap): a place with defects scores as before (the eye ranking of
// test/scene-critique-order.test.js is kept: richness alone cannot tell a cluttered deck from a dressed street), and a
// place with no defect found only reaches the top when it is rich. Every weak cue is a finding of check "richness"
// that names what is missing. The cues read the
// expanded scene only (root parts, placements), so they run again on a fix like every plan check.

const r2 = (v) => +(+v).toFixed(2);
const clamp = (v) => Math.max(0, Math.min(1, v));
/** Cue weights (sum 13). */
export const CUE_WEIGHT = { forms: 3, floor: 2, layers: 2, variety: 1.5, planting: 1.5, life: 1.5, density: 1.5 };
/** Root part categories that are built form (walls, plates, kit pieces): the rest is floor, plants, dressing. */
const FORM_CATS = new Set(['structure', 'prop', 'detail', 'trim']);

/** Distinct planes and area (m2) of triangles `ids` (or all) of t: normals to about 7 degrees, offsets to 5 cm. */
export function planeStats(t, ids, upm, minY = -Infinity) {
  const seen = new Set(), n = ids ? ids.length : t.length / 9, q = 0.05 * upm;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const o = (ids ? ids[i] : i) * 9;
    if (Math.max(t[o + 1], t[o + 4], t[o + 7]) < minY) continue;
    const ux = t[o + 3] - t[o], uy = t[o + 4] - t[o + 1], uz = t[o + 5] - t[o + 2], vx = t[o + 6] - t[o], vy = t[o + 7] - t[o + 1], vz = t[o + 8] - t[o + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, L = Math.hypot(nx, ny, nz);
    if (!(L > 1e-9)) continue;
    area += L / 2;
    const a = nx / L, b = ny / L, c = nz / L;
    seen.add(`${Math.round(a * 8)},${Math.round(b * 8)},${Math.round(c * 8)},${Math.round((a * t[o] + b * t[o + 1] + c * t[o + 2]) / q)}`);
  }
  return { planes: seen.size, area: area / (upm * upm) };
}

/**
 * The big built forms of a place: clusters of touching root parts that reach 3 m over the floor on 9 m2 or more,
 * placed structures of that size, and what stands 1 m over the floor inside a ground model. -> [{name, x, z (internal),
 * h (m), planes, area (m2), detail (planes per 100 m2)}], biggest first.
 */
export function builtForms(P) {
  const { upm, floor: F, S } = P, base = Number.isFinite(F.base) ? F.base : 0, out = [];
  const R = P.root;
  if (R && R.ts) {
    const parts = P.rp.list.filter((x) => !x.placed && FORM_CATS.has(x.cat) && x.tris.length).slice(0, 4000);
    const par = parts.map((_, i) => i), find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
    const pad = 0.25 * upm, order = parts.map((_, i) => i).sort((a, b) => parts[a].box.min[0] - parts[b].box.min[0]);
    // (sweep on x: only boxes that overlap in x are compared)
    for (let a = 0; a < order.length; a++) {
      const A = parts[order[a]].box;
      for (let b = a + 1; b < order.length; b++) {
        const B = parts[order[b]].box;
        if (B.min[0] > A.max[0] + pad) break;
        if (B.min[2] <= A.max[2] + pad && B.max[2] >= A.min[2] - pad && B.min[1] <= A.max[1] + pad && B.max[1] >= A.min[1] - pad) par[find(order[a])] = find(order[b]);
      }
    }
    const groups = new Map();
    parts.forEach((x, i) => { const g = find(i); let l = groups.get(g); if (!l) groups.set(g, (l = [])); l.push(x); });
    for (const l of groups.values()) {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (const x of l) for (let k = 0; k < 3; k++) { if (x.box.min[k] < min[k]) min[k] = x.box.min[k]; if (x.box.max[k] > max[k]) max[k] = x.box.max[k]; }
      const h = (max[1] - base) / upm, foot = ((max[0] - min[0]) * (max[2] - min[2])) / (upm * upm);
      if (h < 3 || foot < 9) continue;
      let n = 0;
      for (const x of l) n += x.tris.length;
      const ids = new Int32Array(n);
      let o = 0;
      for (const x of l) { ids.set(x.tris, o); o += x.tris.length; }
      const st = planeStats(R.ts.t, ids, upm);
      const named = l.find((x) => x.spec && x.spec.id !== undefined);
      out.push({ name: named ? String(named.spec.id).replace(/^pl:/, '').split('_')[0] : l[0].name, x: (min[0] + max[0]) / 2, z: (min[2] + max[2]) / 2, h: r2(h), ...st });
    }
  }
  for (const x of P.near) {
    // (a fountain is a feature, not a built form: as a root part it is none either)
    if (x.kind === 'structure' && x.h >= 3 && x.w * x.d >= 9 && !x.md.types.has('fountain')) out.push({ name: x.name, x: (x.box.min[0] + x.box.max[0]) / 2, z: (x.box.min[2] + x.box.max[2]) / 2, h: r2(x.h), ...planeStats(S.tsOf(x.o).t, null, upm) });
    else if ((x.kind === 'ground' || x.kind === 'deck') && (x.box.max[1] - base) / upm >= 3) {
      // what a ground model holds above its floor (a canopy, a colonnade, a tower): one form
      const st = planeStats(S.tsOf(x.o).t, null, upm, base + 1 * upm);
      if (st.area >= 20) out.push({ name: x.name, x: (x.box.min[0] + x.box.max[0]) / 2, z: (x.box.min[2] + x.box.max[2]) / 2, h: r2((x.box.max[1] - base) / upm), ...st });
    }
  }
  for (const f of out) { f.area = r2(f.area); f.detail = r2(f.planes / Math.max(f.area / 100, 0.2)); }
  return out.sort((a, b) => b.area - a.area || (a.name < b.name ? -1 : 1));
}

/** Up-facing floor triangles: count, and the area share of each colour. root parts (floor finish, paint) and ground models. */
function floorFinish(P) {
  const { upm, S } = P, cols = new Map();
  let tris = 0, patterned = 0;
  const scan = (t, ids, n, md, off = 0) => {
    for (let i = 0; i < n; i++) {
      const k = ids ? ids[i] : i, o = k * 9;
      const ux = t[o + 3] - t[o], uy = t[o + 4] - t[o + 1], uz = t[o + 5] - t[o + 2], vx = t[o + 6] - t[o], vy = t[o + 7] - t[o + 1], vz = t[o + 8] - t[o + 2];
      const ny = uz * vx - ux * vz, L = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx);
      if (!(L > 1e-9) || ny / L < 0.85) continue;
      tris++;
      const hex = md && md.thex ? md.hexes[md.thex[k + off]] ?? '#808080' : '#808080';
      cols.set(hex, (cols.get(hex) || 0) + L / 2);
    }
  };
  for (const x of P.rp.list) {
    if (!['floor', 'paint', 'steps'].includes(x.cat)) continue;
    const t = x.t9 || (P.root.ts && P.root.ts.t);
    if (!t) continue;
    if (['paving', 'deck', 'relief'].includes(x.type)) patterned += x.w * x.d;
    scan(t, x.tris, x.tris.length, x.t9 ? x.md9 : P.root.md);
  }
  // (a ground model's own parts were read above when the place root holds them: E5 placed parts)
  const viaParts = new Set(P.rp.list.filter((x) => x.placed).map((x) => x.placed));
  for (const x of P.near) {
    if ((x.kind !== 'ground' && x.kind !== 'deck') || viaParts.has(x.name)) continue;
    const t = S.tsOf(x.o).t;
    scan(t, null, t.length / 9, x.md);
    if (x.md.types.has('paving') || x.md.types.has('deck') || x.md.types.has('relief')) patterned += 0.5 * x.w * x.d;
  }
  const total = [...cols.values()].reduce((s, a) => s + a, 0) || 1;
  return { tris, colours: [...cols.values()].filter((a) => a / total >= 0.015).length, patterned };
}

/**
 * The richness of a place. Sets P.measures.richness {score, forms: n, form_detail, cues:{..}} and returns the findings
 * (check "richness", weight 0: the score takes them through the richness factor). Needs layout() and hierarchy() to
 * have run (their measures).
 */
export function richness(P) {
  const { upm, measures: M, def } = P, out = [];
  const atM = (x, z) => [r2(P.m(x)), r2(P.m(z))];
  const floorM2 = M.floor_m2 || 0;
  const cues = {};
  // ---- forms
  const forms = builtForms(P);
  // (each form by its own detail, weighted by its surface: a worked lamp does not hide two plain boxes)
  const cueOf = (d) => clamp((Math.log2(Math.max(d, 1)) - 1.6) / 4.4); // 3 faces per 100 m2 -> 0, 64 -> 1
  const fa = forms.reduce((s, f) => s + f.area, 0);
  const detail = fa ? forms.reduce((s, f) => s + f.area * Math.min(f.detail, 200), 0) / fa : 0;
  // (no big form at all: the cue is left out; the hierarchy check asks for a large form where one is needed)
  if (forms.length) cues.forms = forms.reduce((s, f) => s + f.area * cueOf(f.detail), 0) / fa;
  const boxy = forms.filter((f) => f.detail < 6);
  // ---- floor
  const ff = floorFinish(P), levels = M.levels || 0;
  const dens = floorM2 ? ff.tris / (floorM2 / 100) : 0;
  const laid = clamp(Math.max(Math.log10(dens + 1) / 2, floorM2 ? ff.patterned / floorM2 : 0));
  cues.floor = r2((clamp((levels - 1) / 2) + laid + clamp((ff.colours - 1) / 2)) / 3);
  // ---- layers
  const rp = P.rp;
  const edge = rp.list.some((x) => x.cat === 'railing' || x.type === 'curved_wall' || x.plant === 'hedge' || x.cat === 'trim') || P.near.some((x) => x.sc && (x.sc[0] === 'railing' || x.sc[0] === 'hedge') && x.real !== false) || P.near.some((x) => (x.kind === 'ground' || x.kind === 'deck') && ['railing', 'balustrade', 'fence', 'hedge', 'kerb'].some((t) => x.md.types.has(t)));
  const mid = (M.dressing || 0) >= 3;
  const backdrop = rp.backdrop > 0 || P.objs.some((x) => x.far || x.kind === 'backdrop') || !!(def.scene?.backdrop || def.scene?.skyline);
  const landmark = (M.landmarks || 0) >= 1;
  cues.layers = (edge + mid + landmark + backdrop) / 4;
  // ---- variety, planting, life, density
  cues.variety = clamp(((M.kinds || 0) - 3) / 13);
  const trees = rp.list.filter((x) => x.plant === 'tree').reduce((s, x) => s + (x.copies || 1), 0) + P.near.filter((x) => x.sc?.[0] === 'tree' && x.real !== false).length + P.scat.filter((s) => s.kind === 'vegetation').reduce((s, c) => s + Math.min(6, c.n), 0);
  cues.planting = r2(0.5 * clamp(trees / 6) + 0.5 * clamp((M.vegetation || 0) / 0.08));
  const people = rp.figures > 0 || P.objs.some((x) => x.kind === 'figure');
  const signs = rp.list.some((x) => x.spec?.material?.emissive?.holo) || P.near.some((x) => x.sc && ['sign', 'kiosk'].includes(x.sc[0]) && x.real !== false);
  cues.life = r2((Math.min(3, Math.max(0, (M.dressing || 0) - ((M.vegetation || 0) > 0 ? 1 : 0))) + people + signs) / 5);
  cues.density = r2(clamp(((M.used || 0) - 0.15) / 0.7));
  for (const k of Object.keys(cues)) cues[k] = r2(cues[k]);
  let sw = 0, s = 0;
  for (const [k, v] of Object.entries(cues)) { sw += CUE_WEIGHT[k]; s += CUE_WEIGHT[k] * v; }
  const score = sw ? Math.round((100 * s) / sw) : 100;
  M.richness = { score, cues, forms: forms.length, ...(forms.length ? { form_detail: r2(detail) } : {}) };
  // ---- what is missing, by name
  const sev = (v) => (v < 0.34 ? 'warning' : 'info');
  const add = (kind, v, message, suggest, at) => out.push({ check: 'richness', kind, key: `richness|${kind}`, severity: sev(v), weight: 0, ...(at ? { at } : {}), message, suggest });
  if (cues.forms !== undefined && cues.forms < 0.6) {
    {
      const w = boxy[0] || forms[0];
      add('boxy', cues.forms, `${boxy.length ? `${boxy.length} of ${forms.length} big form${forms.length === 1 ? '' : 's'} ${boxy.length === 1 ? 'is a plain box' : 'are plain boxes'}` : 'the big forms are lightly worked'}: ${w.name} has ${w.detail} distinct faces per 100 m2 (a worked facade has 30 or more)`,
        'draw them as blueprint.buildings: tiers, a per_storey facade (windows, panels, fins, a canopy, a balcony), a roof with a parapet and a kit (art_help {topic:"3d", section:"building"})', [w.x, w.z]);
    }
  }
  if (cues.floor < 0.67) {
    const miss = [levels < 2 && 'one level', laid < 0.5 && 'no laid pattern (paving, deck, panels)', ff.colours < 2 && 'one floor colour, no markings'].filter(Boolean);
    add('plain_floor', cues.floor, `the floor is plain: ${miss.join('; ')}`, 'draw it in the plan: a raised level with steps or a ramp, surface:"paving"|"panels"|"deck" on the levels, marking zones (lines, a ring, dashes) and a walk in a second tone (art_help {topic:"3d", section:"place"})');
  }
  if (cues.layers < 0.75) {
    const miss = [!edge && 'no edge (railings, a low wall or a hedge along the floor edge)', !mid && 'no midground groups (seats with lights and props)', !landmark && 'no landmark', !backdrop && 'nothing beyond the floor (a skyline zone, far models)'].filter(Boolean);
    const how = [!edge && 'railing zones or a low wall along the edge', !mid && 'seating groups with a light and a planter', !landmark && 'a tall form people walk toward', !backdrop && 'a skyline behind (plan zone kind:"skyline", or far models with float:true)'].filter(Boolean);
    add('layers', cues.layers, `${miss.length} of 4 depth layers missing: ${miss.join('; ')}`, `add front to back: ${how.join('; ')}`);
  }
  if (cues.variety < 0.67 && (M.kinds || 0) >= 6) add('variety', cues.variety, `${M.kinds} kinds of things; a rich place mixes 16 or more`, 'add different things, not more of the same: planters, rocks, signs, a kiosk, crates, a hologram, people');
  if (cues.planting < 0.67 && (M.vegetation || 0) > 0) add('planting', cues.planting, `thin planting: ${trees} tree${trees === 1 ? '' : 's'}, plants on ${Math.round((M.vegetation || 0) * 100)}% of the floor`, 'six or more trees in planters of different sizes, grass and shrubs under them (8% of the floor or more)');
  if (cues.life < 0.6) {
    const miss = [!people && 'no people (a crowd zone or figures)', !signs && 'no signs, kiosks or holograms'].filter(Boolean);
    if (miss.length) add('life', cues.life, `little life: ${miss.join('; ')}`, 'plan zone kind:"crowd" where people wait, point kind:"holo" or a wayfinding totem at the ways in');
  }
  return out;
}
/** The highest score a place of a given richness (0-100) can reach: 60 at richness 0, 100 at richness 100. */
export const CAP_BASE = 60;
export const richnessCap = (score) => Math.round(CAP_BASE + (100 - CAP_BASE) * clamp(score / 100));
