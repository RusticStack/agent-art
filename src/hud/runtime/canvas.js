// HUD runtime: canvas 2D backend for the display list. Works with any CanvasRenderingContext2D
// (browser, OffscreenCanvas, node-canvas) and nothing else.
import { css } from './util.js';
import { buildHud } from './build.js';

/** Draw a display list. images: {src: CanvasImageSource} for portrait images. */
export function drawDisplayList(ctx, dl, { images = {} } = {}) {
  for (const p of dl) {
    ctx.save();
    if (p.clip) { ctx.beginPath(); ctx.rect(p.clip[0], p.clip[1], p.clip[2] - p.clip[0], p.clip[3] - p.clip[1]); ctx.clip(); }
    if (p.glow) { ctx.shadowColor = css([p.c[0], p.c[1], p.c[2], Math.min(1, p.c[3] * p.glow.a * 1.6)]); ctx.shadowBlur = p.glow.r * 1.7; }
    if (p.t === 'fill') {
      ctx.beginPath();
      for (const l of p.loops) { l.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); }
      if (p.grad) { const g = ctx.createLinearGradient(p.grad.x0, p.grad.y0, p.grad.x1, p.grad.y1); g.addColorStop(0, css(p.grad.c0)); g.addColorStop(1, css(p.grad.c1)); ctx.fillStyle = g; } else ctx.fillStyle = css(p.c);
      ctx.fill(p.rule === 'evenodd' ? 'evenodd' : 'nonzero');
    } else if (p.t === 'stroke') {
      ctx.strokeStyle = css(p.c); ctx.lineWidth = p.w; ctx.lineJoin = p.join; ctx.lineCap = p.cap; ctx.miterLimit = 4;
      ctx.beginPath();
      for (const q of p.paths) { q.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); if (q.closed) ctx.closePath(); }
      ctx.stroke();
    } else if (p.t === 'image') {
      const im = images[p.src];
      if (im) {
        const iw = im.width || im.naturalWidth, ih = im.height || im.naturalHeight, k = Math.max(p.w / iw, p.h / ih), sw = p.w / k, sh = p.h / k;
        ctx.beginPath(); ctx.rect(p.x, p.y, p.w, p.h); ctx.clip();
        ctx.drawImage(im, (iw - sw) / 2, (ih - sh) / 2, sw, sh, p.x, p.y, p.w, p.h);
      }
    } else if (p.t === 'ctext') {
      ctx.fillStyle = css(p.c); ctx.font = `${p.weight === 'bold' ? 'bold ' : ''}${p.size}px ${p.font}`; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
      ctx.fillText(p.str, p.x, p.y);
    }
    ctx.restore();
  }
}

/**
 * Draw a HUD document on a canvas 2D context. opts: {width, height (default ctx.canvas size, else the
 * reference canvas), data (live values by path, e.g. {ammo: {current: 12}}), images, clear (default true)}.
 * Returns the build result ({dl, layout, report}) so a game can read element boxes.
 */
export function drawHud(ctx, doc, opts = {}) {
  const cv = ctx.canvas || {};
  const width = opts.width || cv.width, height = opts.height || cv.height;
  const r = buildHud(doc, { ...opts, width, height });
  if (opts.clear !== false && ctx.clearRect) ctx.clearRect(0, 0, r.W, r.H);
  drawDisplayList(ctx, r.dl, opts);
  return r;
}
