// X5 item 1: what wear a built form mass really carries. The reply's surface line says what was asked; this reads the
// finished mesh (which faces sample a grime / edge / cavity / streak / dust / flank / painted-wear texture, and at what
// tile size) so a key that draws nothing, or a texture tiled so finely that it renders as a flat colour, is reported.
import { curTexelScale, UNITS_PER_METRE } from './style.js';
import { grimeAmount } from './grimestyle.js';

const KIND = {
  // X9: grime and scuffs are layered under streaks, dust and flank (those textures carry them too)
  grime: /:(grime|grime\+streak|dust|flank)(\||$)/, scuffs: /:(grime|grime\+streak|dust|flank)(\||$)/, edges: /:edgewear(\||$)/, cavity: /:(cavity|cavramp)(\||$)/,
  streaks: /:(streak|grime\+streak)(\||$)/, dust: /:dust(\||$)/, flank: /:flank(\||$)/, amount: /\|wear:[^|]*:f(\||$)/,
};
const WHY = {
  edges: 'no narrow faces between convex creases: add a bevel strip or a chamfer face',
  cavity: 'no concave creases on this mass',
  streaks: 'no upright faces',
  dust: 'no faces looking up',
  flank: 'no upright faces in the lowest third',
  grime: 'every face took another wear texture', scuffs: 'every face took another wear texture', amount: 'no plain faces',
};
const TILED = new Set(['grime', 'scuffs', 'dust', 'flank', 'amount']);

/** Texels per internal unit along a face (median over its triangle edges), or null. */
function density(g, f) {
  const r = [];
  for (let t = f.i; t < f.i + f.ic; t += 3) for (let e = 0; e < 3; e++) {
    const a = g.idx[t + e], b = g.idx[t + (e + 1) % 3];
    const dp = Math.hypot(g.pos[b * 3] - g.pos[a * 3], g.pos[b * 3 + 1] - g.pos[a * 3 + 1], g.pos[b * 3 + 2] - g.pos[a * 3 + 2]);
    const du = Math.hypot((g.uv[b * 2] - g.uv[a * 2]) * g.tex.width, (g.uv[b * 2 + 1] - g.uv[a * 2 + 1]) * g.tex.height);
    if (dp > 1e-6) r.push(du / dp);
  }
  r.sort((x, y) => x - y);
  return r.length ? r[r.length >> 1] : null;
}

/**
 * Audit the wear of one finished mass. wear = the asked wear record(s) (several materials: the union of keys, max value).
 * -> {line:"grime 1 on 6 faces (0.5 m tiles), ..", warnings:[..], drawn:{key: faces}} or null without wear.
 */
export function wearAudit(mesh, wears) {
  const asked = {};
  let style = null;
  for (const w of wears) if (w) for (const k of Object.keys(KIND)) { const v = k === 'grime' ? grimeAmount(w[k]) : Number(w[k]); if (v > 0) { asked[k] = Math.max(asked[k] ?? 0, v); if (k === 'grime' && w[k] && typeof w[k] === 'object') style = w[k].style; } }
  const keys = Object.keys(asked);
  if (!keys.length) return null;
  const drawn = Object.fromEntries(keys.map((k) => [k, 0]));
  const bad = new Set(), styles = new Map();
  const ts = curTexelScale();
  let tileM = null;
  for (const g of mesh.groups.values()) {
    if (g.overlay || !g.faces || !g.tex) continue;
    const key = String(g.tex.key ?? '');
    for (const k of keys) {
      const hit = KIND[k].test(key) || (k === 'edges' && g.tex.wornEdge);
      if (!hit) continue;
      drawn[k] += g.faces.length;
      // Y7: the grime style actually drawn (from the texture), with its measured mean darkening and coverage
      if (k === 'grime' && g.tex.grimeStat) { const st = g.tex.grimeStat, e = styles.get(st.style) ?? styles.set(st.style, { faces: 0, mean: 0, cov: 0, n: 0 }).get(st.style); e.faces += g.faces.length; if (st.mean !== undefined) { e.mean += st.mean * g.faces.length; e.cov += st.coverage * g.faces.length; e.n += g.faces.length; } }
      if (!TILED.has(k) || g.tex.width < 8) continue;
      // the texture must repeat at the size it was made for (texel scale), not hundreds of times per metre
      for (const f of g.faces.slice(0, 4)) {
        const d = density(g, f);
        if (d === null) continue;
        const want = (ts * g.tex.width) / (g.tex.uvW ?? g.tex.width);   // X12: a large grime tile spans uvW model texels
        if (d > want * 1.5 || d < want / 1.5) bad.add(k);
        else if (tileM === null) tileM = (g.tex.uvW ?? g.tex.width) / ts / UNITS_PER_METRE;
      }
    }
  }
  const warnings = [];
  for (const k of keys) if (bad.has(k)) warnings.push(`wear ${k} ${asked[k]}: its texture is tiled at the wrong size and renders as a flat colour (report this as a tool bug)`);
  const under = drawn.grime || drawn.dust || drawn.flank;
  const one = (k) => {
    const nm = k === 'amount' ? 'wear' : k;
    // Y7: the grime style is read from the textures drawn (it was the last material's, whatever the faces took)
    if (k === 'grime' && drawn[k] && styles.size) return [...styles].map(([st, e], q) => `${q ? '' : 'grime '}${st} ${asked[k]} on ${styles.size > 1 ? e.faces : drawn[k]} faces`).join(' + ');
    if (drawn[k]) return `${nm}${k === 'grime' && style ? ` ${style}` : ''} ${asked[k]} on ${drawn[k]} faces`;
    return k === 'amount' && under ? `${nm} ${asked[k]} under the grime` : `${nm} ${asked[k]} on 0 faces (${WHY[k]})`;
  };
  const r2 = (x) => Math.round(x * 100) / 100;
  const line = keys.filter((k) => !bad.has(k)).map(one).join(', ') + (tileM ? `; ${r2(tileM)} m tiles` : '')
  const measured = [...styles].filter(([, e]) => e.n).map(([st, e]) => `grime ${st}: mean darkening ${Math.round((100 * e.mean) / e.n)} %, covers ${Math.round((100 * e.cov) / e.n)} %`).join('; ');
  return { line: measured ? `${line}; ${measured}` : line, warnings, drawn };
}
