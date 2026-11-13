// X6: a light aimed in image terms through a fitted camera, so an author never guesses the sign of a model axis.
//   from_view:{cam?:"<form camera id>", shadow:{tip:[u,v], base:[u,v], top?:[u,v]}}   a shadow seen in the image: its
//        tip and the point where the object meets the ground (top = the image point of the object's top over base:
//        gives the elevation; else elevation, default 45)
//   from_view:{cam?, toward:[u,v], elevation?}   the light comes from the image point toward (on the ground)
//   from_view:{cam?, from:"upper left"|"top"|"right"|..., elevation?}   the light comes from that side of the frame
// Pixels are the camera image's pixels (its size). The ground is the model's ground parts (ground:true, or ground:
// "<ids>"), else the horizontal plane through the model's lowest point. -> {dir (unit, toward the light, model
// metres), azimuth, elevation, echo}
import { camOf } from '../model/formcam.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]); if (!(l > 1e-12)) throw new Error('from_view: the two image points land on the same ground point: pick points further apart'); return [v[0] / l, v[1] / l, v[2] / l]; };
const D2R = Math.PI / 180;
const SIDES = { 'upper left': [0.08, 0.08], 'top left': [0.08, 0.08], top: [0.5, 0.05], 'upper right': [0.92, 0.08], 'top right': [0.92, 0.08], right: [0.95, 0.5], 'lower right': [0.92, 0.92], 'bottom right': [0.92, 0.92], bottom: [0.5, 0.95], 'lower left': [0.08, 0.92], 'bottom left': [0.08, 0.92], left: [0.05, 0.5] };
export const FROM_SIDES = Object.keys(SIDES);

/** A pixel on the ground plane {n, d} through the camera. -> point | throws */
function onGround(cam, uv, pl, what) {
  if (!Array.isArray(uv) || uv.length !== 2 || !uv.every(Number.isFinite)) throw new Error(`from_view ${what} must be [u, v] image pixels`);
  const r = cam.ray(uv[0], uv[1]), den = dot(pl.n, r), t = (pl.d - dot(pl.n, cam.pos)) / den;
  if (!(Math.abs(den) > 1e-9) || !(t > 0)) throw new Error(`from_view ${what} [${uv}] does not land on the ground plane in this camera (it looks above the horizon): pick a point on the ground`);
  return [cam.pos[0] + r[0] * t, cam.pos[1] + r[1] * t, cam.pos[2] + r[2] * t];
}
const fmt = (v) => v.map((x) => +x.toFixed(3));
const elOf = (v, dflt = 45) => { if (v === undefined || v === null) return dflt; const e = Number(v); if (!(e > 0 && e < 90)) throw new Error('from_view elevation must be 1..89 degrees above the ground'); return e; };

/**
 * The light direction of a from_view spec. camera = {pos, look, fov, up?, offset?, size:[W,H]} (metres), plane =
 * {n, d} the ground (n toward the camera's side). -> {dir, azimuth, elevation, echo}
 */
export function aimFromView(spec, camera, plane) {
  if (!spec || typeof spec !== 'object') throw new Error('from_view must be {cam, shadow:{tip, base, top?}} | {cam, toward:[u,v], elevation?} | {cam, from:"upper left", elevation?}');
  const cam = camOf(camera), n = plane.n;
  const [W, H] = [cam.W, cam.H];
  let h, el, how;
  if (spec.shadow) {
    const s = spec.shadow, tip = onGround(cam, s.tip, plane, 'shadow.tip'), base = onGround(cam, s.base, plane, 'shadow.base');
    const along = sub(base, tip), L = Math.hypot(...along);
    h = unit(along);
    if (s.top !== undefined) {
      // the object's top lies on the normal through base: the point of that line nearest the top pixel's ray
      const r = cam.ray(s.top[0], s.top[1]), w0 = sub(base, cam.pos), b = dot(n, r), dd = dot(n, w0), e = dot(r, w0), den = 1 - b * b;
      if (!(den > 1e-6)) throw new Error('from_view shadow.top: the camera looks straight along the ground normal; give elevation instead');
      const height = (b * e - dd) / den;
      if (!(height > 0)) throw new Error('from_view shadow.top must be the image point of the object top above shadow.base');
      el = Math.atan2(height, L) / D2R; how = `shadow tip [${s.tip}] -> base [${s.base}], top [${s.top}] (height ${height.toFixed(3)} m, shadow ${L.toFixed(3)} m)`;
    } else { el = elOf(spec.elevation ?? s.elevation); how = `shadow tip [${s.tip}] -> base [${s.base}], elevation ${el} deg (given; shadow.top measures it)`; }
  } else if (spec.toward !== undefined || spec.from !== undefined) {
    let uv = spec.toward, side = null;
    if (uv === undefined) { side = String(spec.from).toLowerCase().replace(/[-_]/g, ' ').replace(/ of (the )?frame$/, '').trim(); const f = SIDES[side]; if (!f) throw new Error(`from_view from must be one of ${FROM_SIDES.join(', ')}`); uv = [f[0] * W, f[1] * H]; }
    const c = onGround(cam, [cam.cx, Math.max(cam.cy, H * 0.5)], plane, 'image centre');
    let p;
    try { p = onGround(cam, uv, plane, side ? `from "${side}"` : 'toward'); } catch {
      // above the horizon: the ground point under that image direction, far away
      const r = cam.ray(uv[0], uv[1]), fl = sub(r, n.map((x) => x * dot(r, n)));
      p = [c[0] + fl[0] * 100, c[1] + fl[1] * 100, c[2] + fl[2] * 100];
    }
    h = unit(sub(p, c)); el = elOf(spec.elevation);
    how = side ? `from the ${side} of the frame, elevation ${el} deg` : `toward image [${uv.map((x) => Math.round(x))}], elevation ${el} deg`;
  } else throw new Error('from_view needs shadow:{tip, base, top?}, toward:[u,v] or from:"upper left" (with the camera: cam:"<form camera id>")');
  const ce = Math.cos(el * D2R), se = Math.sin(el * D2R);
  const dir = unit([h[0] * ce + n[0] * se, h[1] * ce + n[1] * se, h[2] * ce + n[2] * se]);
  const azimuth = +((((Math.atan2(dir[0], dir[2]) / D2R) % 360) + 360) % 360).toFixed(1), elevation = +(Math.asin(Math.max(-1, Math.min(1, dir[1]))) / D2R).toFixed(1);
  // where the shadows fall in the image: from a ground point, along -h
  const g = onGround(cam, [cam.cx, Math.max(cam.cy, H * 0.5)], plane, 'image centre'), a = cam.project(g), b = cam.project(sub(g, h.map((x) => x * 0.05)));
  const fall = a && b ? wordsOf(b[0] - a[0], b[1] - a[1]) : null;
  return { dir: fmt(dir), azimuth, elevation, echo: `${how}: dir [${fmt(dir)}] in model space (azimuth ${azimuth}, elevation ${elevation} deg, ${+(Math.asin(Math.max(-1, Math.min(1, dot(dir, n)))) / D2R).toFixed(1)} deg above the ground)${fall ? `; shadows fall toward the ${fall} of the frame` : ''}` };
}
/**
 * Every light of a call given in image terms, turned into model directions: light (one or a list) and env.sun, on the
 * call or inside presentation. ctx = {aimCamera(spec) -> camera, aimPlane(camera) -> {n, d}}. -> {a, aimed:[echo]} (a is
 * unchanged when nothing is aimed).
 */
export function aimLights(a, ctx) {
  const hasFV = (l) => l && typeof l === 'object' && !Array.isArray(l) && l.from_view !== undefined;
  const aimed = [];
  const one = (l, label) => {
    if (!hasFV(l)) return l;
    const cam = ctx.aimCamera(l.from_view);
    const r = aimFromView(l.from_view, cam, ctx.aimPlane(cam));
    const { from_view: _f, azimuth: _a, elevation: _e, ...rest } = l;
    aimed.push(`${label}: ${r.echo}`);
    return label.endsWith('sun') ? { ...rest, azimuth: r.azimuth, elevation: r.elevation } : { ...rest, dir: r.dir };
  };
  const fix = (o, pre) => {
    if (!o || typeof o !== 'object') return o;
    let out = o;
    if (o.light !== undefined) { const L = Array.isArray(o.light) ? o.light.map((l, i) => one(l, `${pre}light[${i}]${l && l.name ? ` ${l.name}` : ''}`)) : one(o.light, `${pre}light`); out = { ...out, light: L }; }
    if (o.env && typeof o.env === 'object' && hasFV(o.env.sun)) out = { ...out, env: { ...o.env, sun: one(o.env.sun, `${pre}env.sun`) } };
    return out;
  };
  let out = fix(a, '');
  if (a.presentation && typeof a.presentation === 'object') out = { ...out, presentation: fix(a.presentation, 'presentation.') };
  // Y4: presentation {patch:{light:{<name>:{from_view}, add:[{from_view}]}, env:{sun:{from_view}}}} is aimed the same way
  const pp = out.presentation && typeof out.presentation === 'object' ? out.presentation.patch : null;
  if (pp && typeof pp === 'object' && !Array.isArray(pp)) {
    let patch = fix(Array.isArray(pp.light) || hasFV(pp.light) ? pp : { ...pp, light: undefined }, 'presentation.patch.');
    if (patch.light === undefined) { patch = { ...patch }; delete patch.light; }
    const L = pp.light;
    if (L && typeof L === 'object' && !Array.isArray(L) && !hasFV(L)) {
      const m = {};
      for (const [k, v] of Object.entries(L)) m[k] = k === 'add' ? (Array.isArray(v) ? v.map((l, i) => one(l, `presentation.patch.light.add[${i}]${l && l.name ? ` ${l.name}` : ''}`)) : one(v, 'presentation.patch.light.add')) : one(v, `presentation.patch.light.${k}`);
      patch = { ...patch, light: m };
    }
    out = { ...out, presentation: { ...out.presentation, patch } };
  }
  return aimed.length ? { a: out, aimed } : { a, aimed };
}
const WORDS = ['right', 'lower right', 'bottom', 'lower left', 'left', 'upper left', 'top', 'upper right'];
const wordsOf = (dx, dy) => WORDS[Math.round((((Math.atan2(dy, dx) / D2R) % 360) + 360) % 360 / 45) % 8];
