// Y3 item 4: a fitted camera view ({fit:"<form camera id>"}) keeps its reference's aspect and framing at any size.
// size:n = the longer side n px at the reference's aspect; size:[w,h] (or width + height) of another aspect = the frame
// rendered as large as it fits inside w x h and centred between bars (letterbox). The camera (vertical fov, offset as a
// fraction of the frame) is the same in every case, so every tool that takes the view frames the model identically.
import { decodePNG, encodePNG } from '../png.js';

const BAR = [12, 12, 14, 255];

/**
 * The frame of one fitted view. ref = the camera's image size [W, H]; a = the call ({size?, width?, height?, aspect?}).
 * -> null (nothing asked: the caller uses ref) | {size:[w,h], box?:[W,H] (letterbox into this)}
 */
export function fitFrame(ref, a) {
  if (!Array.isArray(ref) || ref.length !== 2 || !(ref[0] > 0 && ref[1] > 0)) return null;
  const R = ref[0] / ref[1];
  const inside = (w, h) => (w / h > R ? [Math.max(16, Math.round(h * R)), h] : [w, Math.max(16, Math.round(w / R))]);
  if (a.aspect !== undefined) return null;
  let box = null;
  if (Array.isArray(a.size)) { if (a.size.length !== 2 || !a.size.every((v) => Number(v) >= 16)) return null; box = a.size.map(Number); }
  else if (a.width !== undefined || a.height !== undefined) { const w = Number(a.width ?? a.height), h = Number(a.height ?? a.width); if (!(w >= 16 && h >= 16)) return null; box = [w, h]; }
  else if (a.size !== undefined) { const s = Number(a.size); if (!(s >= 16)) return null; return { size: inside(s, s) }; }
  else return null;
  const size = inside(box[0], box[1]);
  // within a pixel of the reference's shape: no bars
  if (Math.abs(size[0] - box[0]) <= 1 && Math.abs(size[1] - box[1]) <= 1) return { size: box };
  return { size, box };
}

/** Centre a rendered PNG inside box [W, H] between bars. -> {image, letterbox:{frame:[w,h], at:[x,y], bars}} */
export function letterboxPNG(png, box) {
  const im = decodePNG(Buffer.from(png)), [W, H] = box;
  if (im.width === W && im.height === H) return { image: png };
  const x0 = Math.max(0, Math.floor((W - im.width) / 2)), y0 = Math.max(0, Math.floor((H - im.height) / 2));
  const out = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) out.set(BAR, i * 4);
  const w = Math.min(im.width, W), h = Math.min(im.height, H);
  for (let y = 0; y < h; y++) out.set(im.data.subarray(y * im.width * 4, (y * im.width + w) * 4), ((y0 + y) * W + x0) * 4);
  return { image: encodePNG(W, H, out), letterbox: { frame: [im.width, im.height], at: [x0, y0], bars: x0 > 0 ? 'left and right' : 'top and bottom', note: `the fitted camera's frame keeps its reference's shape (${im.width} x ${im.height}) inside ${W} x ${H}; size:${Math.max(W, H)} (one number) gives it without bars` } };
}
