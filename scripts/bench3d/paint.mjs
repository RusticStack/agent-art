// Painted markings: regions of a clearly different colour on a canvas that a part of the model uses as its
// texture (`faces`, `texture`, `side` ... naming a canvas of the workspace). The exported atlas cannot tell a
// painted stripe from the engine's own bevels and rivets, but a canvas the author drew is exactly what was
// painted, so that is what is measured. A flat-coloured canvas has no regions; a canvas with a stripe, a label
// or a stencil on it has one per painted area. (Markings painted straight into an unwrap atlas are not
// recognised: they are for the visual review.)
import fs from 'node:fs';
import path from 'node:path';

/**
 * Regions of a canvas that differ clearly from its dominant colour. rgba: RGBA bytes of width x height.
 * min_area: smallest region as a share of the opaque pixels; dist: RGB distance from the dominant colour.
 * -> {regions, covered}
 */
export function regionsOfRGBA(rgba, width, height, { min_area = 0.02, dist = 60 } = {}) {
  const w = width, h = height;
  const hist = new Map();
  let n = 0;
  const opaque = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (rgba[i * 4 + 3] < 128) continue;
    opaque[i] = 1; n++;
    const key = ((rgba[i * 4] >> 4) << 8) | ((rgba[i * 4 + 1] >> 4) << 4) | (rgba[i * 4 + 2] >> 4);
    hist.set(key, (hist.get(key) || 0) + 1);
  }
  if (n < 16) return { regions: 0, covered: 0 };
  let best = -1, bestN = 0;
  for (const [k, c] of hist) if (c > bestN || (c === bestN && k < best)) { best = k; bestN = c; }
  const dom = [((best >> 8) & 15) * 16 + 8, ((best >> 4) & 15) * 16 + 8, (best & 15) * 16 + 8];
  const diff = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (opaque[i] && Math.hypot(rgba[i * 4] - dom[0], rgba[i * 4 + 1] - dom[1], rgba[i * 4 + 2] - dom[2]) > dist) diff[i] = 1;
  const seen = new Uint8Array(w * h);
  const need = Math.max(4, min_area * n);
  let regions = 0, covered = 0;
  for (let s = 0; s < w * h; s++) {
    if (!diff[s] || seen[s]) continue;
    let cnt = 0;
    const stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const i = stack.pop();
      cnt++;
      const x = i % w, y = (i - x) / w;
      if (x > 0 && diff[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack.push(i - 1); }
      if (x < w - 1 && diff[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack.push(i + 1); }
      if (y > 0 && diff[i - w] && !seen[i - w]) { seen[i - w] = 1; stack.push(i - w); }
      if (y < h - 1 && diff[i + w] && !seen[i + w]) { seen[i + w] = 1; stack.push(i + w); }
    }
    if (cnt >= need) { regions++; covered += cnt; }
  }
  return { regions, covered: Math.round((covered / n) * 1000) / 1000 };
}

/** Every string value of a part definition that could name a canvas (not its own name, parent or type). */
function referenced(part) {
  const out = [];
  const walk = (v, key) => {
    if (typeof v === 'string') { if (!['name', 'parent', 'type', 'color'].includes(key)) out.push(v); }
    else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(part, '');
  return out;
}

/**
 * Painted canvases used by the parts of a model in a workspace (the scorer's snapshot):
 * -> [{canvas, parts:[name], regions, covered}] for canvases with at least one painted region.
 */
export function paintedCanvases(engine, home, modelName) {
  let def;
  try { def = JSON.parse(fs.readFileSync(path.join(home, 'models', `${modelName}.json`), 'utf8')); } catch { return []; }
  const byCanvas = new Map();
  for (const part of def.parts || []) {
    if (!part || typeof part !== 'object') continue;
    for (const v of referenced(part)) {
      if (!engine.docs?.has?.(v) || v === `${modelName}_uv`) continue;
      if (!byCanvas.has(v)) byCanvas.set(v, new Set());
      if (part.name) byCanvas.get(v).add(part.name);
    }
  }
  const out = [];
  for (const [canvas, parts] of byCanvas) {
    let doc;
    try { doc = engine.get(canvas); } catch { continue; }
    const fh = doc.frameHeight || doc.height;
    const r = regionsOfRGBA(doc.frameData(0), doc.width, fh);
    if (r.regions) out.push({ canvas, parts: [...parts].sort(), regions: r.regions, covered: r.covered });
  }
  return out.sort((a, b) => (a.canvas < b.canvas ? -1 : 1));
}
