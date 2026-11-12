// Software rasterizer for model previews: z-buffer, nearest texture sampling, alpha test (0.5),
// alpha BLEND for translucent parts (drawn last, no depth write), backface culling (not on double_sided), Lambert light from the top-left plus ambient, emissive. Orthographic views
// share one scale (sizes compare across views); "game" is a 38° pitch perspective 3/4 camera.
import { packImages } from './sheet.js';
import { cross, dot, norm } from './model3d.js';
import { wantsShade2, makeShade2 } from './shade2.js';

const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

export const VIEWS = {
  front: { yaw: 0, pitch: 0 }, back: { yaw: 180, pitch: 0 }, side: { yaw: 90, pitch: 0 }, right: { yaw: 90, pitch: 0 }, left: { yaw: -90, pitch: 0 },
  top: { yaw: 0, pitch: 90 }, iso: { yaw: 45, pitch: 30 }, game: { yaw: 0, pitch: 38, perspective: true, fov: 30 },
};
const LIGHT = norm([-0.5, 0.8, 0.45]);
const BG = [30, 33, 40];

export function resolveView(v) {
  const o = typeof v === 'string' ? (VIEWS[v] ? { ...VIEWS[v], label: v } : null) : { ...(VIEWS[v.view] || {}), ...v, label: v.label || v.view || 'custom' };
  if (!o) throw new Error(`Unknown view "${v}". Views: ${Object.keys(VIEWS).join(', ')} or {yaw, pitch, perspective?, fov?}`);
  return { yaw: Number(o.yaw ?? 0), pitch: Number(o.pitch ?? 0), perspective: !!o.perspective, fov: Number(o.fov ?? 30), label: o.label };
}

/** Project every vertex of every group: sx, sy (unscaled), depth (bigger = closer), w (1/dist or 1). */
function project(groups, v, center, radius) {
  const yr = (v.yaw * Math.PI) / 180, pr = (v.pitch * Math.PI) / 180;
  const zc = [Math.sin(yr) * Math.cos(pr), Math.sin(pr), Math.cos(yr) * Math.cos(pr)];
  const up = Math.abs(zc[1]) > 0.999 ? [-Math.sin(yr), 0, -Math.cos(yr)] : [0, 1, 0];
  const xc = norm(cross(up, zc)), yc = cross(zc, xc);
  const dist = v.perspective ? radius / Math.sin(((v.fov / 2) * Math.PI) / 180) : 0;
  const cam = [center[0] + zc[0] * dist, center[1] + zc[1] * dist, center[2] + zc[2] * dist];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const out = groups.map((g) => {
    const n = g.pos.length / 3, X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n), W = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const q = [g.pos[i * 3] - (v.perspective ? cam : center)[0], g.pos[i * 3 + 1] - (v.perspective ? cam : center)[1], g.pos[i * 3 + 2] - (v.perspective ? cam : center)[2]];
      let x = dot(q, xc), y = dot(q, yc);
      if (v.perspective) { const zd = Math.max(1e-3, -dot(q, zc)); x /= zd; y /= zd; W[i] = Z[i] = 1 / zd; } else { Z[i] = dot(q, zc); W[i] = 1; }
      X[i] = x; Y[i] = y;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    return { X, Y, Z, W };
  });
  return { out, box: [minX, maxX, minY, maxY], view: zc, eye: v.perspective ? cam : [center[0] + zc[0] * 1e6, center[1] + zc[1] * 1e6, center[2] + zc[2] * 1e6] };
}

function raster(groups, proj, k, cx, cy, S0, view, extra) {
  const [SW, SH] = Array.isArray(S0) ? S0 : [S0, S0];
  const screen = proj.map(({ X, Y, Z, W }) => {
    const n = X.length, sx = new Float32Array(n), sy = new Float32Array(n);
    for (let i = 0; i < n; i++) { sx[i] = SW / 2 + (X[i] - cx) * k; sy[i] = SH / 2 - (Y[i] - cy) * k; }
    return { sx, sy, Z, W };
  });
  return rasterCore(groups, screen, SW, SH, extra ? { ...extra, ...(view ? { view } : {}) } : view ? { view } : {});
}

/**
 * Rasterize projected groups into a W x H RGBA image. screen[gi] = {sx, sy (screen px), Z (bigger
 * = closer), W (perspective 1/depth or 1), clip? (1 = vertex behind the near plane: its triangles
 * are skipped)}. opts: bg (RGB, default the preview grey; null = transparent), light (unit vector
 * toward the light), ambient (0..1), color ([r,g,b] 0..1 light tint), view (unit vector toward the
 * camera, for specular), aux ({normal, depth: RGBA buffers, zmin, zmax} filled per opaque pixel:
 * impostor bakes).
 * Surface shading (only for groups whose texture has PBR factors / maps, a normal map, or baked
 * AO): per-pixel normal-mapped Lambert + Blinn-Phong specular from roughness, metals tint their
 * highlight and darken their diffuse, AO multiplies.
 */
export function rasterCore(groups, screen, IW, IH, opts = {}) {
  const bg = opts.bg === undefined ? BG : opts.bg;
  // fog {color:[r,g,b], kind:'linear'|'exp2', start, end | density}: perspective cameras only (the callers gate it)
  const FOG = opts.fog || null;
  const fogF = FOG ? (d) => {
    if (FOG.kind === 'exp2') { const q = FOG.density * d; return 1 - Math.exp(-q * q); }
    const t = Math.min(1, Math.max(0, (d - FOG.start) / Math.max(1e-6, FOG.end - FOG.start)));
    return t * t * (3 - 2 * t); // smoothstep, like three.js Fog
  } : null;
  const PCAO = !!opts.pcAO; // perspective-correct vertex AO (the place previews only: other outputs keep the screen-space blend)
  const L = opts.light || LIGHT, amb = opts.ambient ?? 0.45, lc = opts.color || null;
  const img = new Uint8ClampedArray(IW * IH * 4);
  if (bg) for (let i = 0; i < IW * IH; i++) img.set(bg, i * 4), (img[i * 4 + 3] = 255);
  if (bg && opts.bgImage) img.set(opts.bgImage); // a ready background (the camera-following sky of the place previews)
  // mood sky: vertical gradient top -> horizon (at horizon_y of the height) -> ground (preview only)
  const sky = bg && !opts.bgImage && opts.sky;
  if (sky) {
    const hy = Math.max(0.05, Math.min(0.95, Number(sky.horizon_y ?? 0.55))) * IH;
    for (let y = 0; y < IH; y++) {
      const [a, b, f] = y < hy ? [sky.top, sky.horizon, (y / hy) ** 1.4] : [sky.horizon, sky.ground, Math.min(1, ((y - hy) / (IH - hy)) * 3) ** 0.7];
      const c = [0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * f));
      for (let x = 0; x < IW; x++) img.set(c, (y * IW + x) * 4);
    }
  }
  const zbuf = new Float32Array(IW * IH).fill(-Infinity);
  let drawn = 0;
  // coloured point lights (mood previews): per-vertex RGB light, replaces the scalar Lambert term
  const PL = opts.lights && opts.lights.length ? opts.lights : null;
  const ambC = opts.ambient_color || [amb, amb, amb];
  const vertexLight = (g) => {
    const n = g.pos.length / 3, out = new Float32Array(n * 3);
    const dirC = lc || [1, 1, 1], dk = opts.light_strength ?? (1 - amb);
    for (let i = 0; i < n; i++) {
      const nx = g.nrm[i * 3], ny = g.nrm[i * 3 + 1], nz = g.nrm[i * 3 + 2];
      const d0 = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]) * dk;
      let r = ambC[0] + d0 * dirC[0], gg = ambC[1] + d0 * dirC[1], b = ambC[2] + d0 * dirC[2];
      const px = g.pos[i * 3], py = g.pos[i * 3 + 1], pz = g.pos[i * 3 + 2];
      for (const l of PL) {
        const dx = l.pos[0] - px, dy = l.pos[1] - py, dz = l.pos[2] - pz, d = Math.hypot(dx, dy, dz) || 1;
        if (d >= l.range) continue;
        const f = (1 - d / l.range) ** 2 * l.intensity * Math.max(0, (nx * dx + ny * dy + nz * dz) / d * 0.8 + 0.2);
        r += l.color[0] * f; gg += l.color[1] * f; b += l.color[2] * f;
      }
      out[i * 3] = r; out[i * 3 + 1] = gg; out[i * 3 + 2] = b;
    }
    return out;
  };
  // mood: point lights that reach a group's bounds (strongest first, capped), rim light, key colour
  const MOOD = !!opts.mood;
  const RIM = opts.rim || null, KC = lc || [1, 1, 1], KS = opts.light_strength ?? (1 - amb), MAXL = opts.max_lights ?? 12;
  const FILL = opts.fill || null, FD = FILL ? norm(FILL.dir) : null;
  const V0 = opts.view || [0, 0, 1], RD = RIM ? (RIM.dir ? norm(RIM.dir) : norm([-V0[0], 0.9 - V0[1], -V0[2]])) : null; // rim: from behind the model, above
  const groupLights = (g) => {
    if (!PL) return [];
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < g.pos.length; i += 3) for (let k = 0; k < 3; k++) { const v = g.pos[i + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; }
    const near = [];
    for (const l of PL) {
      let d2 = 0;
      for (let k = 0; k < 3; k++) { const v = l.pos[k] < mn[k] ? mn[k] - l.pos[k] : l.pos[k] > mx[k] ? l.pos[k] - mx[k] : 0; d2 += v * v; }
      if (d2 < l.range * l.range) near.push(l);
    }
    return near.length > MAXL ? near.sort((x, y) => y.intensity * y.range - x.intensity * x.range).slice(0, MAXL) : near;
  };
  // opaque / alpha-tested groups first, then translucent ones (opacity, glass) blended over them
  const late = (g) => (g.tex.material?.blend || g.tex.v2?.transmission ? 1 : 0);
  const order = groups.map((g, gi) => gi).sort((a, b) => late(groups[a]) - late(groups[b]));
  const glow = opts.glow || null;
  for (const gi of order) {
    const g = groups[gi];
    const { sx, sy, Z, W, clip } = screen[gi];
    // materials v2 shading (lightmap, extensions, detail, parallax, channel views): only when asked for
    const sh2 = wantsShade2(g, opts) ? makeShade2(g, opts) : null;
    const mat = g.tex.material, blend = !!mat?.blend || !!sh2?.transmissive, twoSided = !!mat?.double_sided, opacity = sh2?.transmissive ? Math.min(mat?.blend ? mat.opacity : 1, sh2.opacity) : blend ? mat.opacity : 1, additive = !!mat?.additive;
    const VC = PL && !g.overlay && !MOOD ? vertexLight(g) : null;
    const t = g.tex, tw = t.width, th = t.height, td = t.data, te = t.emissive;
    const { idx, uv, nrm } = g, al = g.alpha; // overlay shells: per-vertex strength
    // mood previews light every opaque surface per pixel (normal maps, specular, AO, point lights, rim)
    const lit = MOOD ? !g.overlay : !VC && !g.overlay && !!(t.pbr || t.mr || t.normal || g.ao || g.aoTex);
    const GL = MOOD && lit ? groupLights(g) : null, gp = g.pos;
    const aux = opts.aux || null;
    const V = opts.view || [0, 0, 1];
    const tn = lit ? t.normal : null, tmr = lit ? t.mr : null, aoT = lit ? g.aoTex : null, uv1 = g.uv1, gao = lit ? g.ao : null;
    const pm = t.pbr ? t.pbr.metal : 0, pr = t.pbr ? t.pbr.rough : 1;
    const Hh = norm([L[0] + V[0], L[1] + V[1], L[2] + V[2]]);
    for (let f = 0; f < idx.length; f += 3) {
      const a = idx[f], b = idx[f + 1], c = idx[f + 2];
      if (clip && (clip[a] || clip[b] || clip[c])) continue;
      const area = (sx[b] - sx[a]) * (sy[c] - sy[a]) - (sx[c] - sx[a]) * (sy[b] - sy[a]);
      if (Math.abs(area) < 1e-9 || (area > 0 && !twoSided)) continue; // degenerate or back-facing
      const x0 = Math.max(0, Math.floor(Math.min(sx[a], sx[b], sx[c]))), x1 = Math.min(IW - 1, Math.ceil(Math.max(sx[a], sx[b], sx[c])));
      const y0 = Math.max(0, Math.floor(Math.min(sy[a], sy[b], sy[c]))), y1 = Math.min(IH - 1, Math.ceil(Math.max(sy[a], sy[b], sy[c])));
      if (x0 > x1 || y0 > y1) continue;
      const wa = W[a], wb = W[b], wc = W[c];
      const ua = uv[a * 2] * wa, va = uv[a * 2 + 1] * wa, ub = uv[b * 2] * wb, vb = uv[b * 2 + 1] * wb, uc = uv[c * 2] * wc, vc = uv[c * 2 + 1] * wc;
      // Gouraud: Lambert per vertex (flat faces have equal normals, so they stay flat)
      const sh = (i) => amb + (1 - amb) * Math.max(0, nrm[i * 3] * L[0] + nrm[i * 3 + 1] * L[1] + nrm[i * 3 + 2] * L[2]);
      const sa = sh(a), sb = sh(b), sc = sh(c);
      const inv = 1 / area;
      // tangent frame for normal maps: T = +u, Bu = image up (-v) on the surface (glTF: green = up)
      let TT = null, BU = null;
      if (tn || sh2) {
        const P = (i) => [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]];
        const p0 = P(a), e1 = sub3(P(b), p0), e2 = sub3(P(c), p0);
        const du1 = uv[b * 2] - uv[a * 2], dv1 = uv[b * 2 + 1] - uv[a * 2 + 1], du2 = uv[c * 2] - uv[a * 2], dv2 = uv[c * 2 + 1] - uv[a * 2 + 1];
        const r = du1 * dv2 - du2 * dv1;
        if (Math.abs(r) > 1e-12) {
          TT = norm([(e1[0] * dv2 - e2[0] * dv1) / r, (e1[1] * dv2 - e2[1] * dv1) / r, (e1[2] * dv2 - e2[2] * dv1) / r]);
          const bv = norm([(e2[0] * du1 - e1[0] * du2) / r, (e2[1] * du1 - e1[1] * du2) / r, (e2[2] * du1 - e1[2] * du2) / r]);
          BU = [-bv[0], -bv[1], -bv[2]];
        }
      }
      const u1a = aoT && uv1 ? uv1[a * 2] * wa : 0, v1a = aoT && uv1 ? uv1[a * 2 + 1] * wa : 0, u1b = aoT && uv1 ? uv1[b * 2] * wb : 0, v1b = aoT && uv1 ? uv1[b * 2 + 1] * wb : 0, u1c = aoT && uv1 ? uv1[c * 2] * wc : 0, v1c = aoT && uv1 ? uv1[c * 2 + 1] * wc : 0;
      for (let py = y0; py <= y1; py++) {
        const qy = py + 0.5;
        for (let px = x0; px <= x1; px++) {
          const qx = px + 0.5;
          const l0 = ((sx[c] - sx[b]) * (qy - sy[b]) - (sy[c] - sy[b]) * (qx - sx[b])) * inv;
          const l1 = ((sx[a] - sx[c]) * (qy - sy[c]) - (sy[a] - sy[c]) * (qx - sx[c])) * inv;
          const l2 = 1 - l0 - l1;
          if (l0 < 0 || l1 < 0 || l2 < 0) continue;
          const z = l0 * Z[a] + l1 * Z[b] + l2 * Z[c], o = py * IW + px;
          if (z <= zbuf[o]) continue;
          const iw = l0 * wa + l1 * wb + l2 * wc;
          let u = (l0 * ua + l1 * ub + l2 * uc) / iw, v = (l0 * va + l1 * vb + l2 * vc) / iw;
          let n2 = null, Pw = null;
          if (sh2 && opts.eye) Pw = [0, 1, 2].map((k2) => (l0 * g.pos[a * 3 + k2] * wa + l1 * g.pos[b * 3 + k2] * wb + l2 * g.pos[c * 3 + k2] * wc) / iw);
          if (sh2 && sh2.pom) {
            const P = Pw || [0, 1, 2].map((k2) => (l0 * g.pos[a * 3 + k2] * wa + l1 * g.pos[b * 3 + k2] * wb + l2 * g.pos[c * 3 + k2] * wc) / iw);
            n2 = norm([l0 * nrm[a * 3] + l1 * nrm[b * 3] + l2 * nrm[c * 3], l0 * nrm[a * 3 + 1] + l1 * nrm[b * 3 + 1] + l2 * nrm[c * 3 + 1], l0 * nrm[a * 3 + 2] + l1 * nrm[b * 3 + 2] + l2 * nrm[c * 3 + 2]]);
            [u, v] = sh2.pom(u, v, P, n2, TT, BU);
          }
          let tx = Math.floor(u * tw) % tw, ty = Math.floor(v * th) % th;
          if (tx < 0) tx += tw;
          if (ty < 0) ty += th;
          const p = (ty * tw + tx) * 4;
          const k = al ? (l0 * al[a] * wa + l1 * al[b] * wb + l2 * al[c] * wc) / iw : 1;
          const shade = l0 * sa + l1 * sb + l2 * sc;
          let r = td[p] * shade, gg = td[p + 1] * shade, bb = td[p + 2] * shade;
          if (VC) {
            const cr = (l0 * VC[a * 3] * wa + l1 * VC[b * 3] * wb + l2 * VC[c * 3] * wc) / iw, cg = (l0 * VC[a * 3 + 1] * wa + l1 * VC[b * 3 + 1] * wb + l2 * VC[c * 3 + 1] * wc) / iw, cb = (l0 * VC[a * 3 + 2] * wa + l1 * VC[b * 3 + 2] * wb + l2 * VC[c * 3 + 2] * wc) / iw;
            r = td[p] * cr; gg = td[p + 1] * cg; bb = td[p + 2] * cb;
          }
          if (lit) {
            let n = norm([l0 * nrm[a * 3] + l1 * nrm[b * 3] + l2 * nrm[c * 3], l0 * nrm[a * 3 + 1] + l1 * nrm[b * 3 + 1] + l2 * nrm[c * 3 + 1], l0 * nrm[a * 3 + 2] + l1 * nrm[b * 3 + 2] + l2 * nrm[c * 3 + 2]]);
            if (tn && TT) {
              const nx = tn[p] / 127.5 - 1, ny = tn[p + 1] / 127.5 - 1, nz = tn[p + 2] / 127.5 - 1;
              n = norm([TT[0] * nx + BU[0] * ny + n[0] * nz, TT[1] * nx + BU[1] * ny + n[1] * nz, TT[2] * nx + BU[2] * ny + n[2] * nz]);
            }
            const metal = tmr ? tmr[p + 2] / 255 : pm, rough = tmr ? tmr[p + 1] / 255 : pr;
            const ndl = Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]);
            if (MOOD) {
              const al2 = Math.max(0.03, rough * rough), shin = Math.max(0, 2 / (al2 * al2) - 2), sk = shin > 0 ? (shin + 2) / 8 : 0;
              const ndh = Math.max(0, n[0] * Hh[0] + n[1] * Hh[1] + n[2] * Hh[2]);
              const ks = sk ? Math.min(1.5, sk * Math.pow(ndh, shin)) * ndl * KS : 0;
              let dr = ambC[0] + ndl * KS * KC[0], dg = ambC[1] + ndl * KS * KC[1], db = ambC[2] + ndl * KS * KC[2];
              let sr = ks * KC[0], sg = ks * KC[1], sb = ks * KC[2];
              if (FILL) { const fl = Math.max(0, n[0] * FD[0] + n[1] * FD[1] + n[2] * FD[2]) * FILL.strength; dr += FILL.color[0] * fl; dg += FILL.color[1] * fl; db += FILL.color[2] * fl; }
              if (GL.length) {
                const wx = (l0 * gp[a * 3] * wa + l1 * gp[b * 3] * wb + l2 * gp[c * 3] * wc) / iw, wy = (l0 * gp[a * 3 + 1] * wa + l1 * gp[b * 3 + 1] * wb + l2 * gp[c * 3 + 1] * wc) / iw, wz = (l0 * gp[a * 3 + 2] * wa + l1 * gp[b * 3 + 2] * wb + l2 * gp[c * 3 + 2] * wc) / iw;
                for (const pl of GL) {
                  let lx = pl.pos[0] - wx, ly = pl.pos[1] - wy, lz = pl.pos[2] - wz;
                  const d = Math.hypot(lx, ly, lz) || 1;
                  if (d >= pl.range) continue;
                  lx /= d; ly /= d; lz /= d;
                  const att = (1 - d / pl.range) ** 2 * pl.intensity, nl = n[0] * lx + n[1] * ly + n[2] * lz;
                  const f = att * Math.max(0, nl * 0.85 + 0.15);
                  dr += pl.color[0] * f; dg += pl.color[1] * f; db += pl.color[2] * f;
                  if (sk && nl > 0) {
                    const hx = lx + V[0], hy = ly + V[1], hz = lz + V[2], hl = Math.hypot(hx, hy, hz) || 1;
                    const sp = Math.min(1.5, sk * Math.pow(Math.max(0, (n[0] * hx + n[1] * hy + n[2] * hz) / hl), shin)) * nl * att;
                    sr += pl.color[0] * sp; sg += pl.color[1] * sp; sb += pl.color[2] * sp;
                  }
                }
              }
              if (RIM) {
                const nv = Math.max(0, n[0] * V[0] + n[1] * V[1] + n[2] * V[2]), nr = n[0] * RD[0] + n[1] * RD[1] + n[2] * RD[2];
                if (nr > 0) { const rk = nr * (1 - nv) ** 2 * RIM.strength; dr += RIM.color[0] * rk; dg += RIM.color[1] * rk; db += RIM.color[2] * rk; }
              }
              let ao = 1;
              if (gao) ao *= PCAO ? (l0 * gao[a] * wa + l1 * gao[b] * wb + l2 * gao[c] * wc) / iw : l0 * gao[a] + l1 * gao[b] + l2 * gao[c];
              if (aoT && uv1) {
                const qu = (l0 * u1a + l1 * u1b + l2 * u1c) / iw, qv = (l0 * v1a + l1 * v1b + l2 * v1c) / iw;
                const ax = Math.min(aoT.width - 1, Math.max(0, Math.floor(qu * aoT.width))), ay = Math.min(aoT.height - 1, Math.max(0, Math.floor(qv * aoT.height)));
                ao *= aoT.data[(ay * aoT.width + ax) * 4] / 255;
              }
              const kd = 1 - metal * 0.6, f0 = 0.04 * (1 - metal) * 255;
              r = (td[p] * dr * kd + (f0 + td[p] * metal) * sr) * ao;
              gg = (td[p + 1] * dg * kd + (f0 + td[p + 1] * metal) * sg) * ao;
              bb = (td[p + 2] * db * kd + (f0 + td[p + 2] * metal) * sb) * ao;
            } else {
            const diff = amb + (1 - amb) * ndl;
            const al2 = Math.max(0.03, rough * rough), shin = Math.max(0, 2 / (al2 * al2) - 2);
            const ndh = Math.max(0, n[0] * Hh[0] + n[1] * Hh[1] + n[2] * Hh[2]);
            const spec = shin > 0 ? Math.min(1.5, ((shin + 2) / 8) * Math.pow(ndh, shin)) * ndl : 0;
            let ao = 1;
            if (gao) ao *= PCAO ? (l0 * gao[a] * wa + l1 * gao[b] * wb + l2 * gao[c] * wc) / iw : l0 * gao[a] + l1 * gao[b] + l2 * gao[c];
            if (aoT && uv1) {
              const qu = (l0 * u1a + l1 * u1b + l2 * u1c) / iw, qv = (l0 * v1a + l1 * v1b + l2 * v1c) / iw;
              const ax = Math.min(aoT.width - 1, Math.max(0, Math.floor(qu * aoT.width))), ay = Math.min(aoT.height - 1, Math.max(0, Math.floor(qv * aoT.height)));
              ao *= aoT.data[(ay * aoT.width + ax) * 4] / 255;
            }
            const kd = (1 - metal) * diff + metal * (amb * 0.55 + 0.35 * ndl);
            const f0 = 0.04 * (1 - metal);
            r = (td[p] * kd + (f0 * 255 + td[p] * metal) * spec) * ao;
            gg = (td[p + 1] * kd + (f0 * 255 + td[p + 1] * metal) * spec) * ao;
            bb = (td[p + 2] * kd + (f0 * 255 + td[p + 2] * metal) * spec) * ao;
            }
          }
          if (sh2) {
            const n = n2 || norm([l0 * nrm[a * 3] + l1 * nrm[b * 3] + l2 * nrm[c * 3], l0 * nrm[a * 3 + 1] + l1 * nrm[b * 3 + 1] + l2 * nrm[c * 3 + 1], l0 * nrm[a * 3 + 2] + l1 * nrm[b * 3 + 2] + l2 * nrm[c * 3 + 2]]);
            const q1 = uv1 ? [(l0 * uv1[a * 2] * wa + l1 * uv1[b * 2] * wb + l2 * uv1[c * 2] * wc) / iw, (l0 * uv1[a * 2 + 1] * wa + l1 * uv1[b * 2 + 1] * wb + l2 * uv1[c * 2 + 1] * wc) / iw] : null;
            const Vp = Pw ? norm([opts.eye[0] - Pw[0], opts.eye[1] - Pw[1], opts.eye[2] - Pw[2]]) : V; // per-pixel view vector (perspective)
            const col = sh2.color({ p, u, v, n, TT, BU, L, V: Vp, amb, uv1: q1, aoV: g.ao ? (PCAO ? (l0 * g.ao[a] * wa + l1 * g.ao[b] * wb + l2 * g.ao[c] * wc) / iw : l0 * g.ao[a] + l1 * g.ao[b] + l2 * g.ao[c]) : 1 });
            r = col[0]; gg = col[1]; bb = col[2];
            if (glow && !blend && td[p + 3] * k >= 128 && z > zbuf[o]) { glow[o * 3] = Math.max(0, r - 255); glow[o * 3 + 1] = Math.max(0, gg - 255); glow[o * 3 + 2] = Math.max(0, bb - 255); }
          }
          if (lc && !VC && !MOOD) { r *= lc[0]; gg *= lc[1]; bb *= lc[2]; }
          if (te && te[p + 3] && !sh2) { const ea = te[p + 3] / 255; r += te[p] * ea; gg += te[p + 1] * ea; bb += te[p + 2] * ea; }
          let fk = 0;
          if (fogF) { fk = fogF(1 / z); r += (FOG.color[0] - r) * fk; gg += (FOG.color[1] - gg) * fk; bb += (FOG.color[2] - bb) * fk; }
          if (blend) {
            // BLEND: alpha = texel alpha x opacity, no depth write (like glTF BLEND in engines)
            const a = (td[p + 3] / 255) * opacity;
            if (a <= 0) continue;
            const da = img[o * 4 + 3] / 255;
            if (additive) {
              // additive (fog cards, god rays, holograms): adds light, never darkens
              const ec = te ? 1 : shade, ak = a * (1 - fk); // fog hides far light
              img[o * 4] = Math.min(255, img[o * 4] + (te ? te[p] : td[p] * ec) * ak); img[o * 4 + 1] = Math.min(255, img[o * 4 + 1] + (te ? te[p + 1] : td[p + 1] * ec) * ak); img[o * 4 + 2] = Math.min(255, img[o * 4 + 2] + (te ? te[p + 2] : td[p + 2] * ec) * ak);
              if (da < 1) img[o * 4 + 3] = Math.min(255, img[o * 4 + 3] + a * 255);
              drawn++;
              continue;
            }
            if (da >= 1) { img[o * 4] = img[o * 4] * (1 - a) + r * a; img[o * 4 + 1] = img[o * 4 + 1] * (1 - a) + gg * a; img[o * 4 + 2] = img[o * 4 + 2] * (1 - a) + bb * a; }
            else {
              // over a transparent background (sprite renders): "over" compositing
              const oa = a + da * (1 - a);
              img[o * 4] = (r * a + img[o * 4] * da * (1 - a)) / oa; img[o * 4 + 1] = (gg * a + img[o * 4 + 1] * da * (1 - a)) / oa; img[o * 4 + 2] = (bb * a + img[o * 4 + 2] * da * (1 - a)) / oa;
              img[o * 4 + 3] = oa * 255;
            }
            drawn++;
            continue;
          }
          if (td[p + 3] * k < 128) continue; // alpha test (MASK 0.5; overlays x COLOR_0 alpha)
          zbuf[o] = z;
          if (aux) {
            const n = norm([l0 * nrm[a * 3] + l1 * nrm[b * 3] + l2 * nrm[c * 3], l0 * nrm[a * 3 + 1] + l1 * nrm[b * 3 + 1] + l2 * nrm[c * 3 + 1], l0 * nrm[a * 3 + 2] + l1 * nrm[b * 3 + 2] + l2 * nrm[c * 3 + 2]]);
            aux.normal[o * 4] = Math.round((n[0] * 0.5 + 0.5) * 255); aux.normal[o * 4 + 1] = Math.round((n[1] * 0.5 + 0.5) * 255); aux.normal[o * 4 + 2] = Math.round((n[2] * 0.5 + 0.5) * 255); aux.normal[o * 4 + 3] = 255;
            const dz = Math.round(Math.max(0, Math.min(1, (z - aux.zmin) / (aux.zmax - aux.zmin || 1))) * 255);
            aux.depth[o * 4] = dz; aux.depth[o * 4 + 1] = dz; aux.depth[o * 4 + 2] = dz; aux.depth[o * 4 + 3] = 255;
          }
          img[o * 4] = r; img[o * 4 + 1] = gg; img[o * 4 + 2] = bb; img[o * 4 + 3] = 255;
          drawn++;
        }
      }
    }
  }
  return { width: IW, height: IH, data: img, drawn };
}

// ---------- cameras for sprite renders (art_model render / clip previews) ----------
const D2R = Math.PI / 180;
/**
 * A camera for a W x H image. spec: "fp" (eye at the model origin looking down -Z, 60° vertical
 * fov), a VIEWS name (orthographic, fitted to `fit` points; "game" = fitted perspective), or
 * {pos:[x,y,z], look:[x,y,z], fov?:60, up?} (perspective, px). zoom = screen px per model px
 * (orthographic views; "game": at the model centre) (default: fit); fov also sets "game"'s. -> {project(p) -> [sx, sy, Z, W, behind], perspective, label}
 */
export function makeCamera(spec, IW, IH, fit = [], opts = {}) {
  const margin = opts.margin ?? Math.max(2, Math.round(Math.min(IW, IH) * 0.06));
  const persp = (pos, zc, fov, label, up0 = null, off = null) => {
    // FM1: up (roll) and offset [ox, oy] (principal point shift, fractions of the image) of a fitted camera
    const up = Math.abs(zc[1]) > 0.999 && !up0 ? [0, 0, -1] : up0 || opts.up || [0, 1, 0];
    const xc = norm(cross(up, zc)), yc = cross(zc, xc), f = IH / 2 / Math.tan((fov / 2) * D2R), near = opts.near ?? 0.5;
    const cx = IW / 2 + (off ? Number(off[0]) * IW : 0), cy = IH / 2 - (off ? Number(off[1]) * IH : 0);
    const hx = Math.max(cx, IW - cx), hy = Math.max(cy, IH - cy);
    return {
      perspective: true, label, pos, basis: [xc, yc, zc], near, fov, focal: f, half: [hx / f, hy / f],
      project(p) {
        const q = [p[0] - pos[0], p[1] - pos[1], p[2] - pos[2]], zd = -dot(q, zc);
        const z = Math.max(1e-3, zd);
        return [cx + (dot(q, xc) / z) * f, cy - (dot(q, yc) / z) * f, 1 / z, 1 / z, zd < near];
      },
    };
  };
  if (spec === 'fp' || spec === undefined || spec === null) return persp([0, 0, 0], [0, 0, 1], Number(opts.fov ?? 60), 'fp');
  if (typeof spec === 'object' && Array.isArray(spec.pos)) {
    const pos = spec.pos.map(Number), look = (spec.look || [0, 0, 0]).map(Number);
    const zc = norm([pos[0] - look[0], pos[1] - look[1], pos[2] - look[2]]);
    return persp(pos, zc, Number(spec.fov ?? 60), spec.label || 'camera', Array.isArray(spec.up) ? norm(spec.up.map(Number)) : null, Array.isArray(spec.offset) ? spec.offset : null);
  }
  const v = resolveView(spec);
  const yr = v.yaw * D2R, pr = v.pitch * D2R;
  const zc = [Math.sin(yr) * Math.cos(pr), Math.sin(pr), Math.cos(yr) * Math.cos(pr)];
  const up = Math.abs(zc[1]) > 0.999 ? [-Math.sin(yr), 0, -Math.cos(yr)] : [0, 1, 0];
  const xc = norm(cross(up, zc)), yc = cross(zc, xc);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of fit) for (let k = 0; k < 3; k++) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k]; }
  if (min[0] === Infinity) { min.fill(-16); max.fill(16); }
  const center = min.map((x, i) => (x + max[i]) / 2);
  if (v.perspective) {
    // fov / zoom apply here too (zoom = screen px per model px at the model centre; default: the
    // bounding sphere fits the frame)
    const fov = Number.isFinite(Number(opts.fov)) && Number(opts.fov) > 0 ? Number(opts.fov) : v.fov;
    const radius = Math.max(1e-3, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2);
    const dist = opts.zoom ? IH / 2 / Math.tan((fov / 2) * D2R) / Number(opts.zoom) : radius / Math.sin((fov / 2) * D2R);
    return persp([center[0] + zc[0] * dist, center[1] + zc[1] * dist, center[2] + zc[2] * dist], zc, fov, v.label);
  }
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of fit) {
    const q = [p[0] - center[0], p[1] - center[1], p[2] - center[2]], x = dot(q, xc), y = dot(q, yc);
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x0 === Infinity) { x0 = y0 = -16; x1 = y1 = 16; }
  const k = opts.zoom ? Number(opts.zoom) : Math.min((IW - 2 * margin) / Math.max(1e-6, x1 - x0), (IH - 2 * margin) / Math.max(1e-6, y1 - y0));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return {
    perspective: false, label: v.label, basis: [xc, yc, zc], zoom: k,
    project(p) {
      const q = [p[0] - center[0], p[1] - center[1], p[2] - center[2]];
      return [IW / 2 + (dot(q, xc) - cx) * k, IH / 2 - (dot(q, yc) - cy) * k, dot(q, zc), 1, false];
    },
  };
}

/** How far outside the frame (in half-frames) a clipped triangle may reach: a guard band that keeps screen coordinates small. */
const GUARD = 3;

/**
 * Clip a group's triangles against the camera's near plane (view depth >= near) and a guard band around the frame
 * (|x| <= GUARD x half width x depth, likewise y): a triangle inside all of them is kept as it is, one fully outside
 * one of them is dropped, a straddling one is cut and its new vertices get interpolated attributes (position,
 * normal, uv, uv1, uv0, alpha, ao). The guard band matters for huge planes (a sea, a ground) that reach behind the
 * camera: their near cut projects millions of pixels away, where float precision no longer interpolates depth and
 * uv. Returns the SAME group when nothing is behind the near plane (so such cameras render exactly as before), else
 * a shallow copy with longer arrays.
 */
export function clipGroupNear(g, cam) {
  const near = cam.near * 1.0001, [xc, yc, zc] = cam.basis, o = cam.pos, P = g.pos, n = P.length / 3;
  let behind = 0;
  for (let i = 0; i < n; i++) if (-((P[i * 3] - o[0]) * zc[0] + (P[i * 3 + 1] - o[1]) * zc[1] + (P[i * 3 + 2] - o[2]) * zc[2]) < cam.near) behind++;
  if (!behind) return g;
  const attrs = [['pos', 3], ['nrm', 3], ['uv', 2], ['uv1', 2], ['uv0', 2], ['alpha', 1], ['ao', 1]].filter(([k]) => g[k] && g[k].length);
  const extra = Object.fromEntries(attrs.map(([k]) => [k, []]));
  const planes = cam.half ? 5 : 1, hx = cam.half ? cam.half[0] * GUARD : 0, hy = cam.half ? cam.half[1] * GUARD : 0;
  let count = n;
  const at = (i, c) => (i < n ? P[i * 3 + c] : extra.pos[(i - n) * 3 + c]);
  // signed distance-like value of vertex i to plane k (>= 0 is inside): 0 near, 1 / 2 right / left, 3 / 4 top / bottom
  const dist = (k, i) => {
    const qx = at(i, 0) - o[0], qy = at(i, 1) - o[1], qz = at(i, 2) - o[2], zd = -(qx * zc[0] + qy * zc[1] + qz * zc[2]);
    if (k === 0) return zd - near;
    if (k < 3) { const x = qx * xc[0] + qy * xc[1] + qz * xc[2]; return k === 1 ? hx * zd - x : hx * zd + x; }
    const y = qx * yc[0] + qy * yc[1] + qz * yc[2];
    return k === 3 ? hy * zd - y : hy * zd + y;
  };
  const cut = new Map();
  const cutAt = (k, i, j) => {
    const a = i < j ? i : j, b = i < j ? j : i, key = `${k}|${a},${b}`;
    let v = cut.get(key);
    if (v !== undefined) return v;
    const da = dist(k, a), db = dist(k, b), t = da / (da - db);
    for (const [name, s] of attrs) {
      const e = extra[name], vals = [];
      for (let c = 0; c < s; c++) {
        const va = name === 'pos' ? at(a, c) : a < n ? g[name][a * s + c] : extra[name][(a - n) * s + c];
        const vb = name === 'pos' ? at(b, c) : b < n ? g[name][b * s + c] : extra[name][(b - n) * s + c];
        vals.push(va + (vb - va) * t);
      }
      if (name === 'nrm') { const l = Math.hypot(vals[0], vals[1], vals[2]) || 1; vals[0] /= l; vals[1] /= l; vals[2] /= l; }
      e.push(...vals);
    }
    v = count++;
    cut.set(key, v);
    return v;
  };
  // which planes each original vertex is outside of (one pass over the vertices, so a triangle inside all planes costs three lookups)
  const out5 = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const qx = P[i * 3] - o[0], qy = P[i * 3 + 1] - o[1], qz = P[i * 3 + 2] - o[2], zd = -(qx * zc[0] + qy * zc[1] + qz * zc[2]);
    let m = zd - near < 0 ? 1 : 0;
    if (planes > 1) {
      const x = qx * xc[0] + qy * xc[1] + qz * xc[2], y = qx * yc[0] + qy * yc[1] + qz * yc[2];
      if (hx * zd - x < 0) m |= 2;
      if (hx * zd + x < 0) m |= 4;
      if (hy * zd - y < 0) m |= 8;
      if (hy * zd + y < 0) m |= 16;
    }
    out5[i] = m;
  }
  const kept = new Uint32Array(g.idx.length), fresh = [];
  let kn = 0;
  for (let f = 0; f < g.idx.length; f += 3) {
    const t = [g.idx[f], g.idx[f + 1], g.idx[f + 2]];
    if (!(out5[t[0]] | out5[t[1]] | out5[t[2]])) { kept[kn++] = t[0]; kept[kn++] = t[1]; kept[kn++] = t[2]; continue; }
    // Sutherland-Hodgman against one plane at a time keeps the winding: inside -> inside, crossing edges add the cut vertex
    let poly = t;
    for (let k = 0; k < planes && poly.length; k++) {
      const next = [];
      for (let e = 0; e < poly.length; e++) {
        const a = poly[e], b = poly[(e + 1) % poly.length], ia = dist(k, a) >= 0, ib = dist(k, b) >= 0;
        if (ia) next.push(a);
        if (ia !== ib) next.push(cutAt(k, a, b));
      }
      poly = next;
    }
    for (let m = 1; m + 1 < poly.length; m++) fresh.push(poly[0], poly[m], poly[m + 1]);
  }
  const grow = (arr, add) => {
    if (Array.isArray(arr)) return arr.concat(add);
    const out = new arr.constructor(arr.length + add.length);
    out.set(arr); out.set(add, arr.length);
    return out;
  };
  const idx = new Uint32Array(kn + fresh.length);
  idx.set(kept.subarray(0, kn));
  idx.set(fresh, kn);
  const out = { ...g, idx: Array.isArray(g.idx) ? Array.from(idx) : idx, cutFrom: n }; // vertices from cutFrom on lie on the near plane (never flagged as behind it)
  for (const [k] of attrs) out[k] = grow(g[k], extra[k]);
  return out;
}

/** Render groups (px, world) through a camera from makeCamera into a W x H image (rasterCore opts). */
export function renderCamera(groups0, cam, IW, IH, opts0 = {}) {
  const groups = cam.perspective && cam.near ? groups0.map((g) => clipGroupNear(g, cam)) : groups0;
  let opts = cam.pos && !opts0.eye ? { ...opts0, eye: cam.pos } : opts0;
  if (opts.fog && !cam.perspective) opts = { ...opts, fog: null }; // fog is a depth effect: orthographic views have none
  const screen = groups.map((g) => {
    const n = g.pos.length / 3, sx = new Float32Array(n), sy = new Float32Array(n), Z = new Float32Array(n), W = new Float32Array(n), clip = cam.perspective ? new Uint8Array(n) : null;
    for (let i = 0; i < n; i++) {
      const r = cam.project([g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]]);
      sx[i] = r[0]; sy[i] = r[1]; Z[i] = r[2]; W[i] = r[3];
      if (clip && r[4] && !(g.cutFrom !== undefined && i >= g.cutFrom)) clip[i] = 1;
    }
    return { sx, sy, Z, W, clip };
  });
  return rasterCore(groups, screen, IW, IH, cam.basis && !opts.view ? { ...opts, view: cam.basis[2] } : opts);
}

/**
 * Contact sheet of views. groups: [{tex:{width,height,data,emissive?}, pos, nrm, uv, idx}] in px.
 * -> { width, height, data, views:[{label, pixels}] }
 */
export function renderViews(groups, o = {}) {
  const { items } = renderViewItems(groups, o);
  const labels = o.labels ?? true;
  const sheet = items.length === 1 && !labels ? items[0].img : packImages(items, { labels, checker: false, columns: Math.min(items.length, 3) });
  return { width: sheet.width, height: sheet.height, data: sheet.data, views: items.map((it) => ({ view: it.label, pixels: it.img.drawn })) };
}

/** Elevation (degrees above the horizon) of a camera's optical axis: basis[2] points from the target to the eye. */
export const cameraPitch = (zc) => Math.asin(Math.max(-1, Math.min(1, -zc[1]))) / D2R;

/**
 * A sky background that follows the camera: a W x H RGBA buffer whose horizon row is where the camera sees
 * elevation 0 (so it moves with the camera's pitch), top colour overhead, ground colour below the horizon.
 * sky: {top, horizon, ground} as [r, g, b] 0..255; cam: {pitch (deg, up positive), fov (deg, vertical)}.
 */
export function skyImage(IW, IH, sky, cam = {}) {
  const f = IH / 2 / Math.tan(((cam.fov ?? 60) * D2R) / 2), out = new Uint8ClampedArray(IW * IH * 4);
  for (let y = 0; y < IH; y++) {
    const e = (cam.pitch ?? 0) + Math.atan((IH / 2 - (y + 0.5)) / f) / D2R;
    const [a, t] = e >= 0 ? [sky.top, Math.min(1, (e / 70) ** 0.65)] : [sky.ground, Math.min(1, (-e / 22) ** 0.8)];
    for (let x = 0; x < IW; x++) {
      const o = (y * IW + x) * 4;
      out[o] = sky.horizon[0] + (a[0] - sky.horizon[0]) * t; out[o + 1] = sky.horizon[1] + (a[1] - sky.horizon[1]) * t; out[o + 2] = sky.horizon[2] + (a[2] - sky.horizon[2]) * t; out[o + 3] = 255;
    }
  }
  return out;
}

/**
 * The views of renderViews as separate images: {items:[{img, label, sub}], S}. views entries: a name, {yaw, pitch, ...} or a
 * placed camera {pos, look, fov}. fog ({color, kind, start, end | density}, units of the model) and sky ({top,
 * horizon, ground}, follows the camera) apply to perspective views only; without them the images are the
 * same bytes as before.
 */
export function renderViewItems(groups, { views = ['game', 'front', 'side', 'top', 'iso'], size = 192, raster: extra0 = null, render = null, fog = null, sky = null, bounds = null } = {}) {
  // raster options: materials v2 (raster: channel / lightmap shading) and ships & structures (render: mood lights, sky)
  const extra = extra0 || render ? { ...(render || {}), ...(extra0 || {}) } : null;
  // FM1: size:[w, h] renders every view at that aspect ratio (a reference image's); a number keeps the square
  const IW = Math.max(32, Math.min(2048, Math.round(Array.isArray(size) ? size[0] : size))), IH = Math.max(32, Math.min(2048, Math.round(Array.isArray(size) ? size[1] : size)));
  const S = Math.min(1024, Math.min(IW, IH));
  // "fp" / {pos, look, fov}: a placed camera (first-person viewmodels), not fitted to the model
  const isCam = (v) => v === 'fp' || (v && typeof v === 'object' && Array.isArray(v.pos));
  const vs = views.map((v) => (isCam(v) ? { cam: v, label: v === 'fp' ? 'fp' : v.label || 'camera', perspective: true } : resolveView(v)));
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  // the bounds only frame the fitted (named) views: placed cameras skip the pass over every vertex
  if (bounds) { for (let k = 0; k < 3; k++) { min[k] = bounds.min[k]; max[k] = bounds.max[k]; } } // FM1: frame on named parts
  else if (vs.some((v) => !v.cam)) for (const g of groups) for (let i = 0; i < g.pos.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], g.pos[i + k]); max[k] = Math.max(max[k], g.pos[i + k]); }
  else if (groups.some((g) => g.pos.length)) min.fill(0), max.fill(0);
  if (min[0] === Infinity) throw new Error('model has no triangles to preview');
  const center = min.map((v, i) => (v + max[i]) / 2);
  const radius = Math.max(1e-3, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2);
  const margin = Math.max(4, Math.round(S * 0.06));
  const cornerG = bounds ? [{ pos: [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]) }] : null;
  const projs = vs.map((v) => { if (v.cam) return null; const p = project(groups, v, center, radius); if (cornerG) p.box = project(cornerG, v, center, radius).box; return p; }); // FM1: frame = the named parts' box
  const fit = (box) => Math.min((IW - 2 * margin) / Math.max(1e-6, box[1] - box[0], IW === IH ? box[3] - box[2] : 0), (IH - 2 * margin) / Math.max(1e-6, box[3] - box[2], IW === IH ? box[1] - box[0] : 0));
  const orthoK = Math.min(...projs.filter((_, i) => !vs[i].perspective).map((p) => fit(p.box)), Infinity);
  // fog and the following sky go to perspective views only; with neither, the options are passed on untouched
  const withAtmosphere = (opts, zc, fov) => {
    if (!fog && !sky) return opts;
    return { ...(opts || {}), ...(fog ? { fog } : {}), ...(sky && (!opts || opts.bg !== null) ? { bgImage: skyImage(IW, IH, sky, { pitch: cameraPitch(zc), fov }) } : {}) };
  };
  const items = vs.map((v, i) => {
    if (v.cam) {
      const cam = makeCamera(v.cam, IW, IH, [], { fov: v.cam.fov });
      return { img: renderCamera(groups, cam, IW, IH, withAtmosphere(extra || {}, cam.basis[2], cam.fov)), label: v.label, sub: v.cam === 'fp' ? '60 DEG EYE' : null };
    }
    const { out, box } = projs[i];
    const k = v.perspective || !Number.isFinite(orthoK) ? fit(box) : orthoK;
    const o = extra ? { ...extra, eye: projs[i].eye } : null;
    const img = raster(groups, out, k, (box[0] + box[1]) / 2, (box[2] + box[3]) / 2, [IW, IH], projs[i].view, v.perspective ? withAtmosphere(o, projs[i].view, v.fov) : o);
    return { img, label: v.label, sub: v.perspective ? `${v.pitch} DEG PERSP` : v.label === 'iso' ? 'ORTHO 3/4' : null };
  });
  return { items, S };
}
