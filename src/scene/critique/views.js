// Place critique (package E8), part 3: what a visitor sees and where they can walk. The eye cameras are the place
// preview's own (src/placewalk.js eyeShots on the merged scene), so the critique judges the shots `preview
// shots:["eye"]` shows. Each shot is rendered here into an id / depth / class buffer by a small deterministic
// software rasterizer (no browser): sky, ground, structure, vegetation, prop and light shares, dead shots, a focal
// point. Sightlines are rays through the preview's solids; circulation reads its walk areas (findWalkable).
import { mT } from '../../model/math.js';
import { analyse, proxyGroups, buildSolids, findWalkable, chooseFloor, eyeShots, basisOf, EYE_M, FOV } from '../../placewalk.js';
import { labOf } from '../../projectstyle.js';
import { pointInPoly, nearestOnPolyline } from '../geom.js';
import { TC } from './context.js';

const D2R = Math.PI / 180;
const r2 = (v) => +(+v).toFixed(2);
const pc = (v) => `${Math.round(v * 100)}%`;
/** Pixel classes of the id buffer. */
export const PX = { sky: 0, ground: 1, structure: 2, vegetation: 3, prop: 4, light: 5 };
const R = 96;

/** The scene as one mesh (root parts + every instance), shifted back into scene coordinates, and its markers. */
export function mergedScene(built) {
  const mesh = built.mesh.clone();
  for (const it of built.instances || []) mesh.add(it.mesh.clone().transform(it.matrix));
  const sh = built.shift || [0, 0, 0];
  if (sh.some((v) => v)) mesh.transform(mT(-sh[0], -sh[1], -sh[2]));
  const markers = (built.markers || []).map((k) => (sh.some((v) => v) && k.pos ? { ...k, pos: k.pos.map((v, q) => v - sh[q]) } : k));
  return { groups: [...mesh.groups.values()].filter((g) => g.idx.length), markers };
}

/** The view context: analysis, solids, walk areas, floor choice and the eye cameras of the place preview. */
export function viewContext(P, merged) {
  const ppm = P.upm, groups = merged.groups;
  const an = analyse(groups, ppm);
  const proxy = proxyGroups(groups, an, 30000);
  const solids = buildSolids(proxy, an, ppm);
  const W = findWalkable(groups, merged.markers, an, ppm);
  const U = (v) => +(v / ppm).toFixed(2);
  const fl = W.areas.length ? chooseFloor(W, solids, an, {}, ppm, U, 'm') : null;
  let eyes = [];
  if (fl) eyes = eyeShots({ W, an, ppm, proxy, S: solids, pool: fl.pool, interior: fl.interior, primary: fl.primary }, 3, EYE_M * ppm);
  if (!eyes.length) {
    const x = an.centre[0], z = an.box.max[1] + Math.max(2 * ppm, 0.15 * an.diag), y = an.y0 + EYE_M * ppm;
    eyes = [{ label: 'eye 1', pos: [x, y, z], look: [an.mass[0], Math.max(y - 0.3 * ppm, Math.min(an.mass[1], y + an.span[2] * 0.3)), an.mass[2]], fov: FOV.eye, outside: true }];
  }
  // node -> walk area, and cell -> nodes, for reachability
  const areaOf = new Int32Array(W.nodeY.length).fill(-1);
  W.areas.forEach((A, ai) => { for (const u of A.nodes) areaOf[u] = ai; });
  return { an, solids, W, fl, eyes, areaOf, ppm };
}

// ---------- the id buffer ----------
/**
 * Render one camera into id / depth / class / colour buffers (R x R, square, vertical fov). Every placed object,
 * scatter instance and root triangle is drawn two-sided and clipped at the near plane. ids: objects 0..n-1, then one
 * per scatter, then the root parts, then the landmark clusters.
 */
export function renderIds(P, V, cam) {
  const { S, upm } = P;
  const [xc, yc, zc] = basisOf(cam.pos, cam.look), pos = cam.pos;
  const f = 1 / Math.tan((cam.fov / 2) * D2R), near = 0.05 * upm, lim = 1 / f + 0.05;
  const N = R * R, depth = new Float32Array(N).fill(Infinity), id = new Int32Array(N).fill(-1), cls = new Uint8Array(N), col = new Int32Array(N);
  const levels = V.W.levels.length ? V.W.levels : [P.floor.base];
  const nObj = S.objects.length, nSc = S.scatters.length, rootId = nObj + nSc, clusterId = rootId + 1;
  const clusters = P.landmarks.filter((l) => l.cluster);
  const cam3 = (x, y, z) => { const qx = x - pos[0], qy = y - pos[1], qz = z - pos[2]; return [qx * xc[0] + qy * xc[1] + qz * xc[2], qx * yc[0] + qy * yc[1] + qz * yc[2], -(qx * zc[0] + qy * zc[1] + qz * zc[2])]; };
  const boxOut = (b) => {
    let behind = 0, l = 0, r = 0, u = 0, d = 0;
    for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) {
      const c = cam3(x, y, z);
      if (c[2] < near) { behind++; continue; }
      if (c[0] / c[2] < -lim) l++; if (c[0] / c[2] > lim) r++; if (c[1] / c[2] < -lim) d++; if (c[1] / c[2] > lim) u++;
    }
    return behind === 8 || l === 8 || r === 8 || u === 8 || d === 8;
  };
  const raster = (A, B, C, oid, code, rgb) => {
    // clip at the near plane (Sutherland-Hodgman), fan the polygon
    let poly = [A, B, C];
    if (A[2] < near || B[2] < near || C[2] < near) {
      const out = [];
      for (let i = 0; i < 3; i++) {
        const p = poly[i], q = poly[(i + 1) % 3], pin = p[2] >= near, qin = q[2] >= near;
        if (pin) out.push(p);
        if (pin !== qin) { const t = (near - p[2]) / (q[2] - p[2]); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, near]); }
      }
      if (out.length < 3) return;
      poly = out;
    }
    const sp = poly.map((p) => [((p[0] / p[2]) * f * 0.5 + 0.5) * R, (0.5 - (p[1] / p[2]) * f * 0.5) * R, 1 / p[2]]);
    for (let k = 1; k + 1 < sp.length; k++) {
      const a = sp[0], b = sp[k], c = sp[k + 1];
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
      if (Math.abs(area) < 1e-9) continue;
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(R - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(R - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
      for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
        const sx = px + 0.5, sy = py + 0.5;
        const w0 = ((b[0] - sx) * (c[1] - sy) - (c[0] - sx) * (b[1] - sy)) / area, w1 = ((c[0] - sx) * (a[1] - sy) - (a[0] - sx) * (c[1] - sy)) / area, w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const iz = w0 * a[2] + w1 * b[2] + w2 * c[2], z = 1 / iz, q = py * R + px;
        if (z >= depth[q]) continue;
        depth[q] = z; id[q] = oid; cls[q] = code; col[q] = rgb;
      }
    }
  };
  const rgbOf = (hex) => parseInt(hex.slice(1), 16);
  /** One triangle set: t = world corners, md = its model data, kind = the object's kind, oid = its id. */
  const drawSet = (t, md, kind, oid, floorish, topY = null, sel = null, bias = 0) => {
    const rgbs = md.hexes.map(rgbOf);
    for (let k = 0, n9 = sel ? sel.length : t.length / 9; k < n9; k++) {
      const ti = sel ? sel[k] : k, o = ti * 9;
      const A =cam3(t[o], t[o + 1], t[o + 2]), B = cam3(t[o + 3], t[o + 4], t[o + 5]), C = cam3(t[o + 6], t[o + 7], t[o + 8]);
      if (bias) { A[2] -= bias; B[2] -= bias; C[2] -= bias; } // (drawn over its own copy in a placed ground model)
      if (A[2] < near && B[2] < near && C[2] < near) continue;
      const tc = md.tcls[ti] ?? 0;
      let code, tid = oid;
      if (tc === TC.plant) code = PX.vegetation;
      else if (tc === TC.emissive) code = PX.light;
      else if (floorish) {
        const ux = t[o + 3] - t[o], uy = t[o + 4] - t[o + 1], uz = t[o + 5] - t[o + 2], vx = t[o + 6] - t[o], vy = t[o + 7] - t[o + 1], vz = t[o + 8] - t[o + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, L = Math.hypot(nx, ny, nz) || 1;
        const y = (t[o + 1] + t[o + 4] + t[o + 7]) / 3;
        if (Math.abs(ny / L) > 0.8 && ((topY !== null && Math.abs(topY - y) < 0.4 * upm) || levels.some((lv) => Math.abs(lv - y) < 0.6 * upm))) code = PX.ground;
        else code = PX.structure;
        if (code === PX.structure && clusters.length && y > P.floor.base + 3 * upm) {
          const cx = (t[o] + t[o + 3] + t[o + 6]) / 3, cz = (t[o + 2] + t[o + 5] + t[o + 8]) / 3;
          let bi = -1, bd = 8 * upm;
          clusters.forEach((cl, i) => { const d = Math.hypot(cl.x - cx, cl.z - cz); if (d < bd) { bd = d; bi = i; } });
          if (bi >= 0) tid = clusterId + bi;
        }
      } else code = kind === 'vegetation' ? PX.vegetation : kind === 'structure' ? PX.structure : PX.prop;
      raster(A, B, C, tid, code, rgbs[md.thex[ti] ?? 0] ?? 0x808080);
    }
  };
  P.objs.forEach((x, i) => {
    if (x.kind === 'backdrop' || boxOut(x.box)) return;
    drawSet(S.tsOf(x.o).t, x.md, x.kind, i, x.kind === 'ground' || x.kind === 'deck' || x.o.walkable, x.md.floorY === null ? null : x.o.M[5] * x.md.floorY + x.o.M[7]);
  });
  S.scatters.forEach((s, si) => {
    for (const q of s.inst) {
      const rec = S.info(q.model), lb = rec.lb, sc0 = Math.hypot(q.M[0], q.M[4], q.M[8]), rr = Math.max(lb.max[0] - lb.min[0], lb.max[2] - lb.min[2]) * sc0;
      if (boxOut({ min: [q.x - rr, q.M[7] + lb.min[1] * sc0, q.z - rr], max: [q.x + rr, q.M[7] + lb.max[1] * sc0, q.z + rr] })) continue;
      const md = P.mdOf(q.model), L = rec.tris, M = q.M, t = new Float64Array(L.length);
      for (let i = 0; i < L.length; i += 3) { t[i] = M[0] * L[i] + M[1] * L[i + 1] + M[2] * L[i + 2] + M[3]; t[i + 1] = M[4] * L[i] + M[5] * L[i + 1] + M[6] * L[i + 2] + M[7]; t[i + 2] = M[8] * L[i] + M[9] * L[i + 1] + M[10] * L[i + 2] + M[11]; }
      drawSet(t, md, md.plantShare >= 0.5 ? 'vegetation' : 'prop', nObj + si, s.walkable);
    }
  });
  // the root parts: the floor and the architecture as one id; plants, fountains, pools, beds, seating and props (F2) each
  // their own, so the largest of them can be the focal point of a shot
  const feats = P.rp.feats.filter((x) => x.cat !== 'water'), partId0 = clusterId + clusters.length; // (a pool or a rill is floor, not a thing to look at)
  // (E5: the features inside a placed ground model get their own ids, drawn a hair nearer than the ground object's copy)
  feats.forEach((x, j) => { if (x.t9 && x.md9) drawSet(x.t9, x.md9, x.cat === 'plant' ? 'vegetation' : x.cat === 'fountain' ? 'structure' : 'prop', partId0 + j, false, null, x.tris, 0.01 * upm); });
  if (P.root && P.root.ts) {
    const t = P.root.ts.t, isFeat = new Uint8Array(t.length / 9), rest = [];
    for (const x of feats) if (!x.t9) for (const k of x.tris) isFeat[k] = 1;
    for (let k = 0; k < isFeat.length; k++) if (!isFeat[k]) rest.push(k);
    drawSet(t, P.root.md, 'structure', rootId, true, null, feats.some((x) => !x.t9) ? rest : null);
    feats.forEach((x, j) => !x.t9 && drawSet(t, P.root.md, x.cat === 'plant' ? 'vegetation' : x.cat === 'fountain' ? 'structure' : 'prop', partId0 + j, false, null, x.tris));
  }
  return { depth, id, cls, col, nObj, nSc, rootId, clusterId, clusters, partId0, feats };
}
/** Name of an id of the buffer. */
const idName = (P, B, i) => (i < B.nObj ? P.S.objects[i].name : i < B.rootId ? P.S.scatters[i - B.nObj].name : i === B.rootId ? 'root parts' : i >= B.partId0 ? B.feats[i - B.partId0]?.name ?? '?' : B.clusters[i - B.clusterId]?.name ?? '?');

/** Shares, dead-shot reasons and the focal point of one eye shot. */
export function shotStats(P, B) {
  const N = R * R, n = [0, 0, 0, 0, 0, 0];
  let nearN = 0;
  const per = new Map();
  for (let q = 0; q < N; q++) {
    const c = B.id[q] < 0 ? PX.sky : B.cls[q];
    n[c]++;
    if (B.id[q] >= 0 && B.depth[q] < 1.5 * P.upm) nearN++;
    if (c >= PX.structure) {
      const i = B.id[q];
      const isGround = i < B.nObj && ['ground', 'deck'].includes(P.objs[i].kind);
      if (isGround || i === B.rootId) continue;
      let e = per.get(i);
      if (!e) per.set(i, (e = { n: 0, sx: 0, sy: 0, light: 0, r: 0, g: 0, b: 0 }));
      e.n++; e.sx += q % R; e.sy += Math.floor(q / R); if (c === PX.light) e.light++;
      e.r += (B.col[q] >> 16) & 255; e.g += (B.col[q] >> 8) & 255; e.b += B.col[q] & 255;
    }
  }
  const share = Object.fromEntries(Object.entries(PX).map(([k, v]) => [k, n[v] / N]));
  const things = share.structure + share.vegetation + share.prop + share.light;
  const dead = [];
  if (share.sky > 0.65) dead.push(`mostly sky (${pc(share.sky)})`);
  if (nearN / N > 0.4) dead.push(`a surface within 1.5 m fills ${pc(nearN / N)}`);
  if (things < 0.1) dead.push(`nothing but floor and sky (${pc(share.ground)} floor, ${pc(share.sky)} sky, ${pc(things)} things)`);
  const off = [];
  if (share.sky < 0.05 && !dead.length) off.push('no sky');
  if (share.ground < 0.08 && !dead.length) off.push(`little floor (${pc(share.ground)})`);
  if (things < 0.2 && !dead.length) off.push(`little to look at (${pc(things)})`);
  // focal: the element with the most pixels, standing out by size, colour or light, near the centre or a thirds point
  const ranked = [...per].sort((a, b) => b[1].n - a[1].n || a[0] - b[0]);
  let focal = null;
  if (ranked.length) {
    const [i, e] = ranked[0], s1 = e.n / N, s2 = ranked[1] ? ranked[1][1].n / N : 0;
    const u = e.sx / e.n / R, v = e.sy / e.n / R;
    const dist = Math.min(...[[1 / 3, 1 / 3], [2 / 3, 1 / 3], [1 / 3, 2 / 3], [2 / 3, 2 / 3], [0.5, 0.5]].map(([a, b]) => Math.hypot(u - a, v - b)));
    let rr = 0, gg = 0, bb = 0, m0 = 0;
    for (const [j, x] of per) if (j !== i) { rr += x.r; gg += x.g; bb += x.b; m0 += x.n; }
    let gq = 0;
    for (let q = 0; q < N; q++) if (B.id[q] >= 0 && B.cls[q] === PX.ground) { rr += (B.col[q] >> 16) & 255; gg += (B.col[q] >> 8) & 255; bb += B.col[q] & 255; gq++; }
    const own = labOf([e.r / e.n, e.g / e.n, e.b / e.n]), rest = m0 + gq ? labOf([rr / (m0 + gq), gg / (m0 + gq), bb / (m0 + gq)]) : own;
    const dE = Math.hypot(own[0] - rest[0], own[1] - rest[1], own[2] - rest[2]);
    const why = [s1 >= 1.6 * s2 ? 'size' : null, dE >= 20 ? 'colour' : null, e.light / e.n > 0.05 ? 'light' : null].filter(Boolean);
    focal = { name: idName(P, B, i), share: s1, second: s2, at: [r2(u), r2(v)], dist, dE, why, ok: s1 >= 0.03 && why.length > 0 && dist <= 0.2 };
  }
  return { share, near: nearN / N, things, dead, off, focal };
}

// ---------- the checks ----------
export function composition(P, V) {
  const out = [], shots = [];
  for (const cam of V.eyes) {
    const B = renderIds(P, V, cam);
    shots.push({ cam, ...shotStats(P, B) });
  }
  P.measures.eye = shots.map((s) => ({ shot: s.cam.label, sky: r2(s.share.sky), floor: r2(s.share.ground), things: r2(s.things), ...(s.focal?.ok ? { focal: s.focal.name } : {}) }));
  const dead = shots.filter((s) => s.dead.length);
  if (dead.length) out.push({ check: 'composition', kind: 'dead_shot', key: 'composition|dead_shot', severity: dead.length * 2 >= shots.length ? 'warning' : 'info', weight: dead.length * 2 >= shots.length ? 5 * dead.length : 0, at: [dead[0].cam.pos[0], dead[0].cam.pos[2]], message: `${dead.length} of ${shots.length} eye shots are dead: ${dead.map((s) => `${s.cam.label} ${s.dead.join(', ')}`).join('; ')}`, suggest: 'a visitor sees nothing there: bring structure and trees into the middle distance (8-25 m from where people stand), and keep walls back from the walk lines' });
  const withFocal = shots.filter((s) => s.focal?.ok);
  if (!withFocal.length) {
    const best = shots.map((s) => s.focal).filter(Boolean).sort((a, b) => b.share - a.share)[0];
    out.push({ check: 'composition', kind: 'no_focal', key: 'composition|no_focal', severity: 'warning', weight: 8, at: [V.an.mass[0], V.an.mass[2]], message: `no focal point in ${shots.length} eye shot${shots.length === 1 ? '' : 's'}: nothing near the centre or a thirds point stands out by size, colour or light${best ? ` (the largest, ${best.name}, fills ${pc(best.share)}${best.why.length ? ` and stands out by ${best.why.join(', ')}` : ', like its neighbours'})` : ''}`, suggest: `give the place one hero element where the eye shots look (around [${r2(V.an.mass[0] / P.upm)}, ${r2(V.an.mass[2] / P.upm)}]): a tower, a sweeping canopy, a large blossom tree, a lit kiosk; make it taller or brighter than its neighbours` });
  }
  const off = shots.filter((s) => s.off.length);
  if (off.length) out.push({ check: 'composition', kind: 'balance', key: 'composition|balance', severity: 'info', message: `eye-level balance: ${off.map((s) => `${s.cam.label} ${s.off.join(', ')}`).join('; ')} (a good eye shot: 5-55% sky, 10-50% floor, 25%+ things)`, suggest: 'open the view (sky) or add middle-distance things where a share is missing' });
  return out;
}

/** Can a visitor at each entrance see the landmark? Rays from 1.7 m over the floor to points of the landmark. */
export function sightlines(P, V) {
  const out = [], { upm } = P, L = P.landmarks[0];
  if (!L || !P.entrances.length) return out;
  const rad = Math.sqrt(Math.max(1, L.footprint)) * upm * 0.5;
  const res = [];
  for (const e of P.entrances) {
    const fy = floorNear(P, V, e.x, e.z);
    if (fy === null) continue;
    const eye = [e.x, fy + EYE_M * upm, e.z];
    const base = P.floor.base, tops = [Math.min(L.top, base + 0.5 * (L.top - base)), L.top - 0.15 * (L.top - base)];
    let seen = false, nearest = Infinity, hitAt = null;
    const lbox = L.cluster ? null : P.byName.get(L.of)?.box, pad = 0.5 * upm;
    for (const ty of tops) for (const dx of [0, -0.5, 0.5]) {
      const tx = L.x + (dx * rad * (L.z - e.z)) / (Math.hypot(L.x - e.x, L.z - e.z) || 1), tz = L.z - (dx * rad * (L.x - e.x)) / (Math.hypot(L.x - e.x, L.z - e.z) || 1);
      const d = [tx - eye[0], ty - eye[1], tz - eye[2]], len = Math.hypot(...d);
      const h = V.solids.trace(eye, d, len);
      if (h === Infinity || h >= len - rad - 0.5 * upm) { seen = true; break; }
      // (the landmark's own body is not a blocker: a wide tower is hit before its centre line)
      const u0 = d.map((v) => v / len), hp = [eye[0] + u0[0] * h, eye[1] + u0[1] * h, eye[2] + u0[2] * h];
      if (lbox && hp[0] >= lbox.min[0] - pad && hp[0] <= lbox.max[0] + pad && hp[2] >= lbox.min[2] - pad && hp[2] <= lbox.max[2] + pad) { seen = true; break; }
      if (h < nearest) { nearest = h; const u = d.map((v) => v / len); hitAt = [eye[0] + u[0] * h, eye[1] + u[1] * h, eye[2] + u[2] * h]; }
    }
    if (seen) { res.push({ e, seen: true }); continue; }
    const by = blockerAt(P, hitAt);
    if (by && (by === L.of || by === L.name || String(by).startsWith(`${L.of} `))) { res.push({ e, seen: true }); continue; }
    res.push({ e, seen: false, d: nearest / upm, by });
  }
  P.measures.sightlines = `${res.filter((r) => r.seen).length}/${res.length}`;
  for (const r of res) {
    if (r.seen) continue;
    out.push({ check: 'sightline', kind: 'blocked', key: `sightline|${r.e.name}`, severity: r.d <= 6 ? 'warning' : 'info', at: [r.e.x, r.e.z], measure: { from: r.e.name, blocked_at_m: r2(r.d) }, message: `from ${r.e.name} the landmark ${L.name} is hidden by ${r.by ?? 'something'} ${r2(r.d)} m ahead${r.d <= 6 ? ': the first view on arrival is a blocker' : ''}`, suggest: r.by ? `move ${r.by} out of the line from ${r.e.name} to ${L.of}, or lower it` : `clear the line from ${r.e.name} to ${L.of}` });
  }
  return out;
}
/** Floor height near (x, z): the walk areas, else the plan floor. */
function floorNear(P, V, x, z) {
  const W = V.W, g = W.grid, c = W.c;
  const ix = Math.floor((x - g.x0) / c), iz = Math.floor((z - g.z0) / c);
  let best = null, bd = Infinity;
  for (let r = 0; r <= Math.ceil((2 * P.upm) / c) && best === null; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
    const jx = ix + dx, jz = iz + dz;
    if (jx < 0 || jz < 0 || jx >= g.nx || jz >= g.nz) continue;
    const i = jz * g.nx + jx;
    for (let q = W.start[i]; q < W.start[i + 1]; q++) { const d = Math.hypot(dx, dz); if (d < bd || (d === bd && W.nodeY[q] < best)) { bd = d; best = W.nodeY[q]; } }
  }
  if (best !== null) return best;
  const F = P.floor, i = Math.floor((x - F.x0) / F.c), j = Math.floor((z - F.z0) / F.c);
  return i >= 0 && j >= 0 && i < F.nx && j < F.nz && !Number.isNaN(F.floor[j * F.nx + i]) ? F.floor[j * F.nx + i] : F.base;
}
/** The placed object whose box holds a point (the smallest one; ground last). */
function blockerAt(P, p) {
  if (!p) return null;
  const pad = 0.25 * P.upm;
  const hit = P.near.filter((x) => x.kind !== 'backdrop' && p[0] >= x.box.min[0] - pad && p[0] <= x.box.max[0] + pad && p[1] >= x.box.min[1] - pad && p[1] <= x.box.max[1] + pad && p[2] >= x.box.min[2] - pad && p[2] <= x.box.max[2] + pad);
  hit.sort((a, b) => (a.kind === 'ground') - (b.kind === 'ground') || a.w * a.d * a.h - b.w * b.d * b.h);
  if (hit.length) return hit[0].name;
  for (const sc of P.scat) for (const q of sc.s.inst) if (Math.hypot(q.x - p[0], q.z - p[2]) < q.r + pad) return `${sc.name} (scatter)`;
  return null;
}

/**
 * Walk-area node nearest (x, z) within r (internal), or -1; with y, nodes within 1.2 m of that height first (the
 * deck at a tower's foot, not the tower's own floors).
 */
function nodeNear(V, x, z, r, y = null) {
  const W = V.W, g = W.grid, c = W.c, tol = 1.2 * V.ppm;
  const n = Math.ceil(r / c), ix = Math.floor((x - g.x0) / c), iz = Math.floor((z - g.z0) / c);
  let best = -1, bd = Infinity;
  for (let dz = -n; dz <= n; dz++) for (let dx = -n; dx <= n; dx++) {
    const jx = ix + dx, jz = iz + dz;
    if (jx < 0 || jz < 0 || jx >= g.nx || jz >= g.nz) continue;
    const i = jz * g.nx + jx, d0 = Math.hypot(dx, dz) * c;
    if (d0 > r) continue;
    for (let q = W.start[i]; q < W.start[i + 1]; q++) {
      if (V.areaOf[q] < 0) continue;
      const d = d0 + (y !== null && Math.abs(W.nodeY[q] - y) > tol ? 1e6 : 0);
      if (d < bd) { bd = d; best = q; }
    }
  }
  return bd >= 1e6 ? -1 : best;
}
export function circulation(P, V) {
  const out = [], { S, upm } = P;
  if (!V.W.areas.length) {
    out.push({ check: 'circulation', kind: 'no_walk', key: 'circulation|no_walk', severity: 'error', message: 'no walkable floor found (no walk areas, no flat surface with head room)', suggest: 'stand the place on a deck: a platform (art_help {topic:"3d", section:"architecture"}) as scene.ground' });
    return out;
  }
  const ent = P.entrances.map((e) => ({ e, node: nodeNear(V, e.x, e.z, 3 * upm) })).filter((x) => x.node >= 0);
  const areaCount = new Map();
  for (const x of ent) areaCount.set(V.areaOf[x.node], (areaCount.get(V.areaOf[x.node]) || 0) + 1);
  const main = ent.length ? [...areaCount].sort((a, b) => b[1] - a[1] || V.W.areas[b[0]].area_m2 - V.W.areas[a[0]].area_m2)[0][0] : 0;
  P.measures.walk_m2 = Math.round(V.W.areas.reduce((s, a) => s + a.area_m2, 0));
  for (const x of ent) if (V.areaOf[x.node] !== main) out.push({ check: 'circulation', kind: 'cut_off', key: `circulation|cut_off|${x.e.name}`, severity: 'warning', at: [x.e.x, x.e.z], message: `${x.e.name} is cut off from the main walk area (no stair, ramp or floor joins them)`, suggest: `join it: a ramp_path or stair_path from ${x.e.name} to the main deck` });
  // targets: the landmark, seating, kiosks / signs, zones, landing pads
  const targets = [];
  const L = P.landmarks[0];
  if (L) targets.push({ name: `landmark ${L.of}`, x: L.x, z: L.z, y: L.cluster ? P.floor.base : P.byName.get(L.of)?.box.min[1] ?? P.floor.base, r: Math.sqrt(Math.max(1, L.footprint)) * 0.5 * upm + 3 * upm });
  for (const x of P.near) {
    const cls = x.sc?.[0];
    const cx = (x.box.min[0] + x.box.max[0]) / 2, cz = (x.box.min[2] + x.box.max[2]) / 2, y = x.box.min[1];
    if (cls === 'bench' || cls === 'table') targets.push({ name: x.name, x: cx, z: cz, y, r: Math.max(x.w, x.d) * 0.5 * upm + 2 * upm });
    else if (cls === 'kiosk' || cls === 'sign') targets.push({ name: x.name, x: cx, z: cz, y, r: Math.max(x.w, x.d) * 0.5 * upm + 2.5 * upm });
    else if (/landing|pad\b|dock/i.test(x.name) || /landing|pad\b|dock/i.test(x.model)) targets.push({ name: x.name, x: cx, z: cz, r: Math.max(x.w, x.d) * 0.5 * upm + 2 * upm });
  }
  for (const z0 of S.spec.zones) targets.push({ name: `zone ${z0.name}`, poly: z0.poly });
  const unreached = [], nofloor = [];
  for (const t of targets.slice(0, 200)) {
    let node = -1;
    if (t.poly) { const W = V.W; for (let u = 0; u < W.nodeY.length && node < 0; u++) { const i = W.nodeCell[u], x = W.grid.x0 + ((i % W.grid.nx) + 0.5) * W.c, z = W.grid.z0 + (Math.floor(i / W.grid.nx) + 0.5) * W.c; if (V.areaOf[u] >= 0 && pointInPoly(x, z, t.poly)) node = u; } }
    else node = nodeNear(V, t.x, t.z, t.r, t.y ?? null);
    if (node < 0) { if (!t.poly) nofloor.push(t); continue; }
    if (ent.length && V.areaOf[node] !== main) unreached.push(t);
  }
  P.measures.reach = `${targets.length - unreached.length - nofloor.length}/${targets.length}`;
  if (unreached.length) out.push({ check: 'circulation', kind: 'unreachable', key: 'circulation|unreachable', severity: 'warning', ...(unreached[0].x !== undefined ? { at: [unreached[0].x, unreached[0].z] } : {}), message: `not reachable from the entrances: ${unreached.slice(0, 5).map((t) => t.name).join(', ')}${unreached.length > 5 ? ` and ${unreached.length - 5} more` : ''}`, suggest: 'join their floor to the main one with a stair_path or ramp_path (the walk areas join where a run laps onto a deck)' });
  if (nofloor.length) out.push({ check: 'circulation', kind: 'no_floor', key: 'circulation|no_floor', severity: nofloor.length >= 3 ? 'warning' : 'info', at: [nofloor[0].x, nofloor[0].z], message: `no walkable floor next to ${nofloor.slice(0, 4).map((t) => t.name).join(', ')}${nofloor.length > 4 ? ` and ${nofloor.length - 4} more` : ''} (nobody can stand there to use it)`, suggest: 'keep seats, kiosks and signs on the deck with 1 m of floor in front of them' });
  // paths: dead ends, width against crowding, loops
  const paths = S.spec.paths.filter((p) => p.width > 0);
  const feature = (x, z) => P.near.some((o) => !['ground', 'deck'].includes(o.kind) && x >= o.box.min[0] - 4 * upm && x <= o.box.max[0] + 4 * upm && z >= o.box.min[2] - 4 * upm && z <= o.box.max[2] + 4 * upm) || P.landmarks.some((l) => Math.hypot(l.x - x, l.z - z) < 8 * upm);
  const dead = [];
  for (const pth of paths) {
    for (const [end, nb] of [[pth.pts[0], pth.pts[1]], [pth.pts[pth.pts.length - 1], pth.pts[pth.pts.length - 2]]]) {
      if (P.entrances.some((e) => Math.hypot(e.x - end[0], e.z - end[1]) < 2 * upm)) continue;
      if (paths.some((q) => q !== pth && nearestOnPolyline(end[0], end[1], q.pts).d < 2 * upm + q.width / 2)) continue;
      const dx = end[0] - nb[0], dz = end[1] - nb[1], l = Math.hypot(dx, dz) || 1;
      let edge = false;
      for (let s = 1; s <= 4 && !edge; s++) { const x = end[0] + (dx / l) * s * upm, z = end[1] + (dz / l) * s * upm, i = Math.floor((x - P.floor.x0) / P.floor.c), j = Math.floor((z - P.floor.z0) / P.floor.c); if (i < 0 || j < 0 || i >= P.floor.nx || j >= P.floor.nz || Number.isNaN(P.floor.floor[j * P.floor.nx + i])) edge = true; }
      if (edge || feature(end[0], end[1])) continue;
      dead.push({ pth, end });
    }
  }
  for (const d of dead.slice(0, 4)) out.push({ check: 'circulation', kind: 'dead_end', key: `circulation|dead_end|${d.pth.name}|${Math.round(d.end[0])},${Math.round(d.end[1])}`, severity: 'warning', at: d.end, message: `path ${d.pth.name} ends nowhere at [${r2(d.end[0] / upm)}, ${r2(d.end[1] / upm)}]: no edge, no other path, nothing to reach within 4 m`, suggest: `end it at something (a bench group, a kiosk, a view point at the deck edge) or join it to another path` });
  for (const pth of paths) {
    const w = pth.width / upm;
    let len = 0;
    for (let i = 0; i + 1 < pth.pts.length; i++) len += Math.hypot(pth.pts[i + 1][0] - pth.pts[i][0], pth.pts[i + 1][1] - pth.pts[i][1]) / upm;
    if (w < 1.5) out.push({ check: 'circulation', kind: 'narrow', key: `circulation|narrow|${pth.name}`, severity: 'warning', message: `path ${pth.name} is ${r2(w)} m wide: two people cannot pass (1.8 m at least, 3 m on a main route)`, suggest: `width:3 on ${pth.name}` });
    else if (w < 2.4 && len > 25) out.push({ check: 'circulation', kind: 'narrow', key: `circulation|narrow|${pth.name}`, severity: 'info', message: `path ${pth.name} is ${r2(w)} m wide over ${Math.round(len)} m: fine for a side path, tight for the main route (3 m)`, suggest: `width:3 if ${pth.name} is the main route` });
  }
  // loops in the path network (paths joined where an end meets another path within 2 m)
  if (paths.length) {
    const parent = paths.map((_, i) => i), find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    let joins = 0;
    for (let i = 0; i < paths.length; i++) for (let j = 0; j < paths.length; j++) {
      if (i === j) continue;
      for (const end of [paths[i].pts[0], paths[i].pts[paths[i].pts.length - 1]]) if (nearestOnPolyline(end[0], end[1], paths[j].pts).d < 2 * upm + paths[j].width / 2) { joins++; const a = find(i), b = find(j); if (a !== b) parent[a] = b; }
    }
    const closed = paths.filter((p) => Math.hypot(p.pts[0][0] - p.pts[p.pts.length - 1][0], p.pts[0][1] - p.pts[p.pts.length - 1][1]) < 2 * upm).length;
    const comps = new Set(paths.map((_, i) => find(i))).size;
    P.measures.loops = Math.max(0, Math.floor(joins / 2) - (paths.length - comps)) + closed;
  }
  // levels: stairs and ramps both where floors differ (accessibility)
  const lv = V.W.levels;
  if (lv.length > 1 && (lv[lv.length - 1] - lv[0]) / upm >= 0.5) {
    const rooms = new Set(P.floor.quads.map((q) => q.room));
    if (rooms.has('stairs') && !rooms.has('ramp')) out.push({ check: 'circulation', kind: 'no_ramp', key: 'circulation|no_ramp', severity: 'info', message: `${lv.length} levels (${r2(lv[0] / upm)} to ${r2(lv[lv.length - 1] / upm)} m) joined by stairs only: no step-free way up`, suggest: 'add a ramp_path beside the stair (art_help {topic:"3d", section:"architecture"})' });
  }
  return out;
}
