// The studio page's mask numbers (src/core3d/look/page/studio.js, removed in package B6c), kept
// verbatim as the oracle of test/3d/look/raster-identity.test.ts: outlineOf, edt and largestGap.
function outlineOf(mask, w, h) {
  const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      if (
        x === 0 ||
        y === 0 ||
        x === w - 1 ||
        y === h - 1 ||
        !mask[i - 1] ||
        !mask[i + 1] ||
        !mask[i - w] ||
        !mask[i + w]
      )
        o[i] = 1;
    }
  return o;
}

// Exact Euclidean distance transform (squared), Felzenszwalb and Huttenlocher.
function edt(feature, w, h) {
  const INF = 1e20;
  const d = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = feature[i] ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float64Array(n),
    out = new Float64Array(n),
    v = new Int32Array(n),
    z = new Float64Array(n + 1);
  const pass = (len) => {
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      out[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  };
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = d[y * w + x];
    pass(h);
    for (let y = 0; y < h; y++) d[y * w + x] = out[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = d[y * w + x];
    pass(w);
    for (let x = 0; x < w; x++) d[y * w + x] = out[x];
  }
  return d;
}

/** Largest distance from any outline pixel of one mask to the other's outline, both ways. */
function largestGap(a, b, w, h) {
  const oa = outlineOf(a, w, h),
    ob = outlineOf(b, w, h);
  const da = edt(oa, w, h),
    db = edt(ob, w, h);
  let best = { px: 0, at: [0, 0], side: "model" };
  let anyA = false,
    anyB = false;
  for (let i = 0; i < w * h; i++) {
    if (oa[i]) {
      anyA = true;
      if (db[i] > best.px * best.px)
        best = {
          px: Math.sqrt(db[i]),
          at: [i % w, (i / w) | 0],
          side: "model",
        };
    }
    if (ob[i]) {
      anyB = true;
      if (da[i] > best.px * best.px)
        best = {
          px: Math.sqrt(da[i]),
          at: [i % w, (i / w) | 0],
          side: "reference",
        };
    }
  }
  if (!anyA || !anyB) return null;
  return { ...best, outline: oa };
}

export { outlineOf, edt, largestGap };
