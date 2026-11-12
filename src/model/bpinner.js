// T2 (D3): from_image inner edges as layer candidates, and one silhouette split into masses.
// - innerEdges: Sobel edges on luma inside the object (the silhouette rim left out), thinned (non-maximum along the
//   gradient), linked into pixel chains, simplified; each chain is a candidate seam (open line) or panel (closed loop).
// - splitMasses: one solid mask split at its narrow necks (a morphological opening: what a disc of radius r fits in
//   is the main mass, the rest are attached masses such as fins, arms, pods), or by hint boxes (every solid pixel goes
//   to the box it lies in, else the nearest box).
const luma = (d, o) => 0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2];

/** Chamfer (3-4) distance in px from every pixel to the nearest pixel where M is 0 (inside) -> Float32Array. */
export function distanceIn(M, W, H) {
  const D = new Float32Array(W * H), INF = 1e9;
  for (let q = 0; q < W * H; q++) D[q] = M[q] ? INF : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : D[y * W + x]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = y * W + x; if (!D[q]) continue; D[q] = Math.min(D[q], at(x - 1, y) + 3, at(x, y - 1) + 3, at(x - 1, y - 1) + 4, at(x + 1, y - 1) + 4); }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const q = y * W + x; if (!D[q]) continue; D[q] = Math.min(D[q], at(x + 1, y) + 3, at(x, y + 1) + 3, at(x + 1, y + 1) + 4, at(x - 1, y + 1) + 4); }
  for (let q = 0; q < W * H; q++) D[q] /= 3;
  return D;
}
/** 4-connected components of a mask -> {label Int32Array (-1 = none), sizes []}. */
export function components(M, W, H) {
  const label = new Int32Array(W * H).fill(-1), sizes = [];
  for (let s = 0; s < W * H; s++) {
    if (!M[s] || label[s] >= 0) continue;
    const id = sizes.length, st = [s]; label[s] = id; let n = 0;
    while (st.length) {
      const q = st.pop(); n++;
      const x = q % W, y = (q - x) / W;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) { if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const r = ny * W + nx; if (M[r] && label[r] < 0) { label[r] = id; st.push(r); } }
    }
    sizes.push(n);
  }
  return { label, sizes };
}

/**
 * Split a solid mask into masses. opts {neck?: px (necks narrower than 2 x neck split; default half the thickest
 * radius), boxes?: [[x0,y0,x1,y1],..] px, min_px?: 40}. -> [Uint8Array mask per mass], biggest first.
 */
export function splitMasses(M, W, H, { neck, boxes, min_px = 40 } = {}) {
  const solid = Uint8Array.from(M);
  if (Array.isArray(boxes) && boxes.length) {
    const out = boxes.map(() => new Uint8Array(W * H)), cen = boxes.map((b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]);
    for (let q = 0; q < W * H; q++) {
      if (!solid[q]) continue;
      const x = q % W, y = (q - x) / W;
      let k = boxes.findIndex((b) => x >= b[0] && x < b[2] && y >= b[1] && y < b[3]);
      if (k < 0) { let bd = Infinity; cen.forEach((c, i) => { const d = (c[0] - x) ** 2 + (c[1] - y) ** 2; if (d < bd) { bd = d; k = i; } }); }
      out[k][q] = 1;
    }
    return out.filter((m) => m.reduce((s, v) => s + v, 0) >= min_px);
  }
  const D = distanceIn(solid, W, H);
  let maxD = 0; for (let q = 0; q < W * H; q++) if (D[q] > maxD) maxD = D[q];
  const r = Number.isFinite(neck) && neck > 0 ? neck : Math.max(2, maxD * 0.5);
  // opening: the core (deeper than r) grown back by r
  const core = new Uint8Array(W * H); for (let q = 0; q < W * H; q++) core[q] = D[q] > r ? 1 : 0;
  const notCore = new Uint8Array(W * H); for (let q = 0; q < W * H; q++) notCore[q] = core[q] ? 0 : 1;
  const Dc = distanceIn(notCore, W, H); // distance to the core
  const opened = new Uint8Array(W * H); for (let q = 0; q < W * H; q++) opened[q] = solid[q] && Dc[q] <= r + 0.5 ? 1 : 0;
  const rest = new Uint8Array(W * H); for (let q = 0; q < W * H; q++) rest[q] = solid[q] && !opened[q] ? 1 : 0;
  const A = components(opened, W, H), B = components(rest, W, H);
  const masses = A.sizes.map(() => new Uint8Array(W * H));
  for (let q = 0; q < W * H; q++) if (A.label[q] >= 0) masses[A.label[q]][q] = 1;
  // leftovers: one that sticks out more than 1.5 r past the opened shape (a fin, an arm, a pod) is its own mass;
  // corners and necks the disc did not reach join the main mass they touch
  const adj = B.sizes.map(() => -1), reach = B.sizes.map(() => 0);
  for (let q = 0; q < W * H; q++) {
    const b = B.label[q];
    if (b < 0) continue;
    reach[b] = Math.max(reach[b], Dc[q]);
    if (adj[b] >= 0) continue;
    const x = q % W, y = (q - x) / W;
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) if (nx >= 0 && ny >= 0 && nx < W && ny < H && A.label[ny * W + nx] >= 0) { adj[b] = A.label[ny * W + nx]; break; }
  }
  const extra = B.sizes.map((n, b) => ((reach[b] > 2.5 * r || adj[b] < 0) && n >= min_px ? new Uint8Array(W * H) : null));
  for (let q = 0; q < W * H; q++) {
    const b = B.label[q];
    if (b < 0) continue;
    if (extra[b]) extra[b][q] = 1; else if (adj[b] >= 0) masses[adj[b]][q] = 1;
  }
  return [...masses, ...extra.filter(Boolean)].filter((m) => m.reduce((s, v) => s + v, 0) >= min_px).sort((a, b) => b.reduce((s, v) => s + v, 0) - a.reduce((s, v) => s + v, 0));
}

/** Ramer-Douglas-Peucker on an open polyline. */
function rdp(P, eps) {
  if (P.length < 3) return P.slice();
  const a = P[0], b = P[P.length - 1], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
  let im = -1, dm = 0;
  for (let i = 1; i < P.length - 1; i++) { const d = l > 1e-9 ? Math.abs((P[i][0] - a[0]) * dy - (P[i][1] - a[1]) * dx) / l : Math.hypot(P[i][0] - a[0], P[i][1] - a[1]); if (d > dm) { dm = d; im = i; } }
  if (dm <= eps) return [a, b];
  return [...rdp(P.slice(0, im + 1), eps).slice(0, -1), ...rdp(P.slice(im), eps)];
}

/**
 * Inner edges of the object in mask M. opts {threshold? (Sobel magnitude; default the 85th percentile inside, at
 * least 24), min_px?: 10 (shortest chain), simplify_px?: 1.5, rim_px?: 2 (the silhouette band left out), max?: 32}.
 * -> [{pts:[[x,y],..] px, closed, strength (mean magnitude), len (px)}], longest first.
 */
export function innerEdges(img, M, { threshold, min_px = 10, simplify_px = 1.5, rim_px = 2, max = 32 } = {}) {
  const { width: W, height: H, data } = img;
  const D = distanceIn(M, W, H);
  const G = new Float32Array(W * H), DIR = new Uint8Array(W * H), vals = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const q = y * W + x;
    if (!(D[q] > rim_px)) continue;
    const L = (dx, dy) => luma(data, ((y + dy) * W + x + dx) * 4);
    const gx = L(1, -1) + 2 * L(1, 0) + L(1, 1) - L(-1, -1) - 2 * L(-1, 0) - L(-1, 1), gy = L(-1, 1) + 2 * L(0, 1) + L(1, 1) - L(-1, -1) - 2 * L(0, -1) - L(1, -1);
    G[q] = Math.hypot(gx, gy) / 4;
    const a = ((Math.atan2(gy, gx) * 180) / Math.PI + 180) % 180;
    DIR[q] = a < 22.5 || a >= 157.5 ? 0 : a < 67.5 ? 1 : a < 112.5 ? 2 : 3;
    vals.push(G[q]);
  }
  if (!vals.length) return [];
  vals.sort((a, b) => a - b);
  const th = Number.isFinite(threshold) ? threshold : Math.max(24, vals[Math.floor(vals.length * 0.85)]);
  const OFF = [[1, 0], [1, 1], [0, 1], [-1, 1]];
  const E = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const q = y * W + x, g = G[q];
    if (g < th) continue;
    const [dx, dy] = OFF[DIR[q]];
    if (g >= G[q + dy * W + dx] && g > G[q - dy * W - dx]) E[q] = 1; // one pixel per edge (a tie keeps the far side)
  }
  // link into chains (8-neighbours), from end points first
  const nb = (q) => { const x = q % W, y = (q - x) / W, out = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { if (!dx && !dy) continue; const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < W && ny < H && E[ny * W + nx]) out.push(ny * W + nx); } return out; };
  const seen = new Uint8Array(W * H), chains = [];
  const order = [];
  for (let q = 0; q < W * H; q++) if (E[q]) order.push([nb(q).length === 1 ? 0 : 1, q]);
  order.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [, s] of order) {
    if (seen[s]) continue;
    const chain = [s]; seen[s] = 1;
    let q = s;
    for (;;) {
      const nx = nb(q).filter((r) => !seen[r]);
      if (!nx.length) break;
      // prefer the 4-neighbour (a straighter chain)
      nx.sort((a, b) => Math.abs(a - q) - Math.abs(b - q));
      q = nx[0]; seen[q] = 1; chain.push(q);
    }
    if (chain.length < min_px) continue;
    const P = chain.map((r) => [r % W + 0.5, Math.floor(r / W) + 0.5]);
    const closed = chain.length > 12 && Math.hypot(P[0][0] - P[P.length - 1][0], P[0][1] - P[P.length - 1][1]) <= 2.5;
    let S = rdp(P, simplify_px);
    if (closed && S.length > 2 && Math.hypot(S[0][0] - S[S.length - 1][0], S[0][1] - S[S.length - 1][1]) < 3) S = S.slice(0, -1);
    if (closed && S.length < 3) continue;
    // both sides of a thin line (a seam a few px wide) close into a sliver: return its centre line instead
    if (closed) {
      const bx = [Math.min(...S.map((p) => p[0])), Math.min(...S.map((p) => p[1])), Math.max(...S.map((p) => p[0])), Math.max(...S.map((p) => p[1]))];
      const w = bx[2] - bx[0], h = bx[3] - bx[1];
      if (Math.min(w, h) <= 5 && Math.max(w, h) >= 3 * Math.max(1, Math.min(w, h))) {
        const cx = (bx[0] + bx[2]) / 2, cy = (bx[1] + bx[3]) / 2;
        chains.push({ pts: w >= h ? [[bx[0], cy], [bx[2], cy]] : [[cx, bx[1]], [cx, bx[3]]], closed: false, strength: +(chain.reduce((s, r) => s + G[r], 0) / chain.length).toFixed(1), len: chain.length });
        continue;
      }
    }
    chains.push({ pts: S, closed, strength: +(chain.reduce((s, r) => s + G[r], 0) / chain.length).toFixed(1), len: chain.length });
  }
  return chains.sort((a, b) => b.len - a.len).slice(0, max);
}
