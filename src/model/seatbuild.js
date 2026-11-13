// Y5: seats and bridges of a model, run on the placed parts (model space) before booleans and body joins (build.js).
import { limb } from './limb.js';
import { seatInto, SEAT_HELP } from './seat.js';
import { unitsPerMetre } from './style.js';
import { applyMaterial, applySurface, partForSpec } from './surfaces.js';

const unionB = (A, B) => (A ? { min: A.min.map((v, k) => Math.min(v, B.min[k])), max: A.max.map((v, k) => Math.max(v, B.max[k])) } : B);

export function seatsAndBridges({ def, placed, parts, partBounds, bodies, ctx, smooth, nested }) {
  const k = smooth ? unitsPerMetre(def) : 1, unit = smooth ? 'm' : 'px', r5 = (v) => +(v / k).toFixed(5);
  const names = () => def.parts.filter((q) => q && (q.id ?? q.name) !== undefined).map((q) => q.id ?? q.name).slice(0, 14).join(', ') || 'none have an id';
  /** Placed part indices named by an id / name / index; a body names its members. */
  const find = (key, self) => {
    const out = [];
    def.parts.forEach((q, j) => {
      if (!q || j === self) return;
      const hit = q.id === key || q.name === key || j === key || (typeof q.id === 'string' && q.id.replace(/^bp:/, '') === key);
      if (!hit) return;
      if (q.type === 'body') { for (const m of bodies.get(j) ?? []) if (!out.includes(m)) out.push(m); } else if (!out.includes(j)) out.push(j);
    });
    return out.filter((j) => placed[j] && placed[j].triangles > 0 && !def.parts[j].boolean);
  };
  def.parts.forEach((p0, i) => {
    if (!p0 || p0.hidden) return;
    const rec = parts.find((x) => x.i === i);
    if (p0.type === 'web') {
      const p = p0.material !== undefined ? partForSpec(p0) : p0;
      try {
        const ends = ['from', 'to'].map((key) => {
          const at = p[`${key}_at`];
          if (Array.isArray(at) && at.length === 3 && at.every((v) => Number.isFinite(Number(v)))) return at.map(Number);
          if (p[key] === undefined) throw new Error(`needs ${key}:"<part id>" (or ${key}_at:[x,y,z])`);
          const L = find(p[key], i);
          if (!L.length) throw new Error(`${key} "${p[key]}" is not a placed part (parts: ${names()})`);
          const b = L.map((j) => placed[j].bounds()).reduce(unionB, null);
          return b.min.map((v, q) => (v + b.max[q]) / 2);
        });
        const m = limb({ path: ends, w: p.w, h: p.h ?? p.w, chamfer: p.chamfer, shape: p.shape, sides: p.sides, up: p.up, color: p.color, blend: 'sharp' }, ctx);
        applyMaterial(m, p, ctx); applySurface(m, p, ctx);
        m.tagFaces({ tag: p.ctm_tag ?? p.tag ?? p.id });
        if (!nested) for (const { f } of m.faces) f.pi = i;
        placed[i] = m; partBounds[i] = m.bounds();
        if (rec) { rec.triangles = m.triangles; rec.web = { from: p.from ?? 'from_at', to: p.to ?? 'to_at', [`length_${unit}`]: r5(Math.hypot(...ends[1].map((v, q) => v - ends[0][q]))), closed: m.limbStats?.closed ?? true, next: 'list it in a body with both parts for one closed solid' }; }
      } catch (e) { throw new Error(`part ${i} (web): ${e.message}\nusage: web {from:"<part id>", to:"<part id>", w, h, chamfer?, shape?, from_at?, to_at?}`); }
    }
    if (p0.seat !== undefined && p0.seat !== null && p0.seat !== false) {
      const s = p0.seat;
      try {
        if (typeof s !== 'object' || s.into === undefined) throw new Error('seat needs into:"<part or body id>"');
        if (!placed[i] || !placed[i].triangles) throw new Error('the part has no geometry to seat');
        const H = find(s.into, i);
        if (!H.length) throw new Error(`into "${s.into}" is not a placed part or body (parts: ${names()})`);
        const g0 = [...placed[H[0]].groups.values()].filter((g) => !g.overlay && g.idx.length).sort((a, b) => b.idx.length - a.idx.length)[0];
        const r = seatInto(placed[i], H.map((j) => placed[j]), { ...s, lipTex: g0?.tex });
        placed[i] = r.part; partBounds[i] = r.part.bounds();
        H.forEach((j, q) => { if (r.hosts[q] !== placed[j]) { placed[j] = r.hosts[q]; partBounds[j] = placed[j].bounds(); const hr = parts.find((x) => x.i === j); if (hr) hr.triangles = placed[j].triangles; } });
        const R = r.report;
        if (rec) rec.seat = { into: R.into, dir: R.dir, [`depth_${unit}`]: r5(R.depth), [`gap_${unit}`]: r5(R.gap), ...(R.lip !== undefined ? { [`lip_${unit}`]: r5(R.lip) } : {}), ...(R.moved ? { [`moved_${unit}`]: r5(R.moved) } : {}), pockets: R.pockets, ...(R.notes ? { notes: R.notes } : {}) };
      } catch (e) { throw new Error(`part ${i} (${p0.type}) seat: ${e.message}\nusage: ${SEAT_HELP}`); }
    }
  });
}
