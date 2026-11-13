// X3: compare a render against a full-frame photo inside the model's silhouette (the fitted camera's view of the model),
// so a reference whose background fills the frame still gets numbers. Pure image maths (unit-tested on made-up images):
// - tone per region: the silhouette's box split 4 x 3, mean colour of reference and render inside the mask per cell;
// - edges inside the silhouette: luminance edges of both, matched within 1 px (precision / recall / f1);
// - placement: the silhouette's outline against the reference's edges (share within 2 px), and the shift (px) that
//   would line them up best;
// - worst regions: boxes in reference image pixels around the pixels that differ most (tone and edges), largest first.
const lumOf = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

/** Luminance edges of an image: Sobel magnitude over a threshold relative to the image's strong edges. */
function edgesOf(img, mask = null) {
  const W = img.width, H = img.height, L = new Float32Array(W * H), E = new Uint8Array(W * H), M = new Float32Array(W * H);
  for (let k = 0; k < W * H; k++) L[k] = lumOf(img.data, k * 4);
  const mags = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const k = y * W + x;
    const gx = L[k - W + 1] + 2 * L[k + 1] + L[k + W + 1] - L[k - W - 1] - 2 * L[k - 1] - L[k + W - 1];
    const gy = L[k + W - 1] + 2 * L[k + W] + L[k + W + 1] - L[k - W - 1] - 2 * L[k - W] - L[k - W + 1];
    M[k] = Math.hypot(gx, gy); if (!mask || mask[k]) mags.push(M[k]);
  }
  mags.sort((a, b) => a - b);
  const thr = Math.max(40, (mags[Math.floor(mags.length * 0.9)] ?? 0) * 0.5);
  for (let k = 0; k < W * H; k++) if (M[k] > thr) E[k] = 1;
  return E;
}
/** Pixels of a binary map grown by r (square). */
function dilate(B, W, H, r) {
  const O = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!B[y * W + x]) continue;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H) O[Y * W + X] = 1; }
  }
  return O;
}
const hex = (c) => `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

/**
 * ref and img: same size (W x H, RGBA); mask: Uint8Array W*H, 1 = the model covers the pixel; refSize = [w, h] of the
 * original reference (boxes are given in its pixels). -> the scores (see the header), or {why} when the mask is empty.
 */
export function photoCompare(ref, img, mask, refSize = [ref.width, ref.height]) {
  const W = img.width, H = img.height, sx = refSize[0] / W, sy = refSize[1] / H;
  let n = 0, x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (mask[y * W + x]) { n++; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  if (n < 50) return { why: `the model covers ${n} px of the frame: nothing to compare` };
  // per-pixel difference inside the mask (colour distance, 0..441)
  const D = new Float32Array(W * H);
  for (let k = 0; k < W * H; k++) if (mask[k]) { const i = k * 4; D[k] = Math.hypot(ref.data[i] - img.data[i], ref.data[i + 1] - img.data[i + 1], ref.data[i + 2] - img.data[i + 2]); }
  // edges inside the mask
  const inner = new Uint8Array(W * H), out = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const k = y * W + x; if (!mask[k]) continue; if (mask[k - 1] && mask[k + 1] && mask[k - W] && mask[k + W]) inner[k] = 1; else out[k] = 1; }
  for (let x = 0; x < W; x++) { if (mask[x]) out[x] = 1; if (mask[(H - 1) * W + x]) out[(H - 1) * W + x] = 1; }
  for (let y = 0; y < H; y++) { if (mask[y * W]) out[y * W] = 1; if (mask[y * W + W - 1]) out[y * W + W - 1] = 1; }
  const innerCore = new Uint8Array(W * H); { const g = dilate(out, W, H, 2); for (let k = 0; k < W * H; k++) innerCore[k] = inner[k] && !g[k] ? 1 : 0; }
  const Er = edgesOf(ref, innerCore), Ei = edgesOf(img, innerCore), Erd = dilate(Er, W, H, 1), Eid = dilate(Ei, W, H, 1);
  let ei = 0, eiHit = 0, er = 0, erHit = 0;
  for (let k = 0; k < W * H; k++) { if (!innerCore[k]) continue; if (Ei[k]) { ei++; if (Erd[k]) eiHit++; } if (Er[k]) { er++; if (Eid[k]) erHit++; } }
  const precision = ei ? eiHit / ei : 0, recall = er ? erHit / er : 0, f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  // placement: the outline against the reference's edges (whole frame), and the best shift within 16 steps (1 px per 400 px of the image's long side)
  const ErAll = edgesOf(ref), ErAllD = dilate(ErAll, W, H, 2), outPts = [];
  for (let k = 0; k < W * H; k++) if (out[k]) outPts.push(k);
  const onAt = (dx, dy, D2) => { let h = 0, c = 0; for (const k of outPts) { const x = (k % W) + dx, y = Math.floor(k / W) + dy; if (x < 0 || y < 0 || x >= W || y >= H) continue; c++; if (D2[y * W + x]) h++; } return c ? h / c : 0; };
  const on = onAt(0, 0, ErAllD);
  let best = { dx: 0, dy: 0, s: on };
  const step = Math.max(1, Math.round(Math.max(W, H) / 400));
  for (let dy = -16 * step; dy <= 16 * step; dy += step) for (let dx = -16 * step; dx <= 16 * step; dx += step) { const s = onAt(dx, dy, ErAllD); if (s > best.s + 0.02) best = { dx, dy, s }; }
  // tone per region: 4 x 3 cells over the silhouette's box
  const regions = [], gw = 4, gh = 3;
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const cx0 = x0 + Math.floor(((x1 - x0 + 1) * gx) / gw), cx1 = x0 + Math.floor(((x1 - x0 + 1) * (gx + 1)) / gw), cy0 = y0 + Math.floor(((y1 - y0 + 1) * gy) / gh), cy1 = y0 + Math.floor(((y1 - y0 + 1) * (gy + 1)) / gh);
    const a = [0, 0, 0], b = [0, 0, 0]; let c = 0, dsum = 0, e1 = 0, e2 = 0, eh = 0;
    for (let y = cy0; y < cy1; y++) for (let x = cx0; x < cx1; x++) {
      const k = y * W + x; if (!mask[k]) continue; const i = k * 4; c++; dsum += D[k];
      for (let q = 0; q < 3; q++) { a[q] += ref.data[i + q]; b[q] += img.data[i + q]; }
      if (innerCore[k]) { if (Er[k]) { e1++; if (Eid[k]) eh++; } if (Ei[k] && !Erd[k]) e2++; }
    }
    if (c < 20) continue;
    const ra = a.map((v) => v / c), rb = b.map((v) => v / c);
    regions.push({ cell: [gx, gy], px: c, ref: hex(ra), img: hex(rb), tone_diff: +Math.hypot(ra[0] - rb[0], ra[1] - rb[1], ra[2] - rb[2]).toFixed(1), pixel_diff: +(dsum / c).toFixed(1), edges_missing: e1 - eh, edges_extra: e2, rect: [cx0, cy0, cx1, cy1] });
  }
  // worst regions: per cell, the box of its pixels whose difference is in the top quarter of the mask's differences
  const ds = []; for (let k = 0; k < W * H; k++) if (mask[k]) ds.push(D[k]); ds.sort((p, q) => p - q);
  const hot = Math.max(30, ds[Math.floor(ds.length * 0.75)]);
  const score = (r) => r.pixel_diff + 0.5 * r.tone_diff + (20 * (r.edges_missing + r.edges_extra)) / Math.max(1, Math.sqrt(r.px));
  const worst = [...regions].sort((p, q) => score(q) - score(p)).slice(0, 3).map((r) => {
    let bx0 = Infinity, by0 = Infinity, bx1 = -1, by1 = -1, h = 0;
    for (let y = r.rect[1]; y < r.rect[3]; y++) for (let x = r.rect[0]; x < r.rect[2]; x++) { const k = y * W + x; if (mask[k] && D[k] >= hot) { h++; bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); } }
    const box = h >= 6 ? [bx0, by0, bx1 + 1, by1 + 1] : r.rect;
    const why = [r.tone_diff > 25 ? `tone ${r.ref} in the reference, ${r.img} in the render` : null, r.edges_missing > 8 ? `${r.edges_missing} px of reference edges have no edge in the render (missing detail)` : null, r.edges_extra > 8 ? `${r.edges_extra} px of render edges are not in the reference` : null].filter(Boolean);
    return { box: [Math.round(box[0] * sx), Math.round(box[1] * sy), Math.round(box[2] * sx), Math.round(box[3] * sy)], tone_diff: r.tone_diff, pixel_diff: r.pixel_diff, hot_px: h, why: why.length ? why.join('; ') : 'small differences spread over the region' };
  });
  return {
    mask_px: n, mask_share: +(n / (W * H)).toFixed(3),
    tone: { mean_diff: +(ds.reduce((s, v) => s + v, 0) / ds.length).toFixed(1), regions: regions.length },
    edges: { precision: +precision.toFixed(3), recall: +recall.toFixed(3), f1: +f1.toFixed(3) },
    placement: { outline_on_ref_edges: +on.toFixed(3), best_shift_px: [Math.round(best.dx * sx), Math.round(best.dy * sy)], ...(best.dx || best.dy ? { outline_on_ref_edges_shifted: +best.s.toFixed(3) } : {}), search_px: [Math.round(16 * step * sx), Math.round(16 * step * sy)], ...(Math.abs(best.dx) >= 16 * step || Math.abs(best.dy) >= 16 * step ? { at_search_limit: true, note: `the best shift is at the edge of the search (+-${Math.round(16 * step * sx)} px): the model may be off by more; refit the camera rather than trusting this shift` } : {}) },
    worst,
  };
}
