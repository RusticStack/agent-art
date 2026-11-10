// Shared argument helpers of the part builders (moved from model3d.js).

// ---------- builders ----------
const num = (v, d, name) => {
  const x = Number(v ?? d);
  if (!Number.isFinite(x)) throw new Error(`"${name}" must be a number`);
  return x;
};
const pos = (v, d, name) => { const x = num(v, d, name); if (x <= 0) throw new Error(`"${name}" must be > 0`); return x; };

/** extrude/lathe pivot:[x,y] = canvas pixel; a 3-element pivot is the part rotation pivot instead. */
const canvasPivot = (a) => (Array.isArray(a.pivot) && a.pivot.length === 2 ? a.pivot.map(Number) : null);

function imageRef(a) {
  if (a.canvas) return { canvas: a.canvas, frame: a.frame, layer: a.layer, region: a.region, overlay: a.overlay };
  if (a.texture) return a.texture;
  throw new Error('needs "canvas" (the pixel art to use)');
}

function texSize(a, ctx) {
  const ref = a.texture ?? a.faces?.front;
  if (!ref || (typeof ref === 'string' && ref.startsWith('#')) || ref.color) return null;
  const t = ctx.tex(ref);
  return t.ctm ? { width: t.ctm.tile, height: t.ctm.tile } : t;
}
const isVoxel = (a) => a.style === 'voxel' || a.voxel === true;

export { num, pos, canvasPivot, imageRef, texSize, isVoxel };
