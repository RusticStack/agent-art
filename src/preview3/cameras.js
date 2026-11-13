// Cameras for the three.js preview, fitted in Node exactly the way the software preview fits them
// (src/raster3d.js: renderViews for contact sheets of views, makeCamera for clip sheets and placed cameras),
// then handed to the page in model units. So a three image frames the model like the software image of the
// same options: same views, same shared orthographic scale, same margins, same "game" perspective.
//
// Input positions are model px (the build's mesh groups); output is units (px / scale), the space of the .glb.
import { resolveView } from '../raster3d.js';
import { cross, dot, norm } from '../model3d.js';

const D2R = Math.PI / 180;

/** Camera axes like raster3d: zc points from the target to the eye; x right, y up. */
function axes(yaw, pitch) {
  const yr = yaw * D2R, pr = pitch * D2R;
  const zc = [Math.sin(yr) * Math.cos(pr), Math.sin(pr), Math.cos(yr) * Math.cos(pr)];
  const up = Math.abs(zc[1]) > 0.999 ? [-Math.sin(yr), 0, -Math.cos(yr)] : [0, 1, 0];
  const xc = norm(cross(up, zc));
  return [xc, cross(zc, xc), zc];
}

/** Bounds of every vertex of the groups (px): {min, max, center, radius}. */
export function boundsOf(groups) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const g of groups) for (let i = 0; i < g.pos.length; i += 3) for (let k = 0; k < 3; k++) { const v = g.pos[i + k]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
  if (min[0] === Infinity) throw new Error('model has no triangles to preview');
  const center = min.map((v, i) => (v + max[i]) / 2);
  return { min, max, center, radius: Math.max(1e-3, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2) };
}

const units = (v, s) => v.map((x) => x / s);
const isFixed = (v) => v === 'fp' || (v && typeof v === 'object' && Array.isArray(v.pos));

/**
 * A placed perspective camera (makeCamera "fp" / {pos, look, fov, up?}) in units.
 * @returns {{ cam: object, label: string }}
 */
export function fixedCam(spec, scale, b, opts = {}) {
  const pos = spec === 'fp' ? [0, 0, 0] : spec.pos.map(Number);
  const look = spec === 'fp' ? [0, 0, -1] : (spec.look || [0, 0, 0]).map(Number);
  const zc = norm([pos[0] - look[0], pos[1] - look[1], pos[2] - look[2]]);
  const up0 = spec !== 'fp' && Array.isArray(spec.up) ? norm(spec.up.map(Number)) : null; // FM1: a fitted camera's up (roll)
  const up = up0 || (Math.abs(zc[1]) > 0.999 ? [0, 0, -1] : opts.up || [0, 1, 0]);
  const xc = norm(cross(up, zc)), yc = cross(zc, xc);
  const fov = Number((spec === 'fp' ? undefined : spec.fov) ?? opts.fov ?? 60);
  const far = opts.far ?? Math.hypot(pos[0] - b.center[0], pos[1] - b.center[1], pos[2] - b.center[2]) + b.radius * 10;
  // FM1: offset [ox, oy] = the principal point shift of a fitted camera (fractions of the image): content moves right / up
  const off = spec !== 'fp' && Array.isArray(spec.offset) && opts.W ? [-Number(spec.offset[0]) * opts.W, Number(spec.offset[1]) * opts.H] : null;
  return { cam: { type: 'persp', fixed: true, basis: [xc, yc, zc], pos: units(pos, scale), fov, near: (opts.near ?? 0.5) / scale, far: far / scale, ...(off && (off[0] || off[1]) ? { offset: off } : {}) }, label: spec === 'fp' ? 'fp' : spec.label || 'camera' };
}

/**
 * Cameras of a contact sheet of views (renderViews): orthographic views share one scale (sizes compare), the
 * perspective "game" view is fitted on its own. groups in px.
 * @returns {{ cams: object[], labels: {label: string, sub: string|null}[] }}
 */
export function viewCameras(groups, views, S0, scale, opts = {}) {
  // FM1: S0 = a square size or [W, H] (a reference's aspect ratio); opts.bounds = frame on these bounds (named parts)
  const [W, H] = Array.isArray(S0) ? S0 : [S0, S0], S = Math.min(W, H);
  const b = opts.bounds ? { ...opts.bounds, center: opts.bounds.min.map((v, i) => (v + opts.bounds.max[i]) / 2), radius: Math.max(1e-3, Math.hypot(...opts.bounds.max.map((v, i) => v - opts.bounds.min[i])) / 2) } : boundsOf(groups);
  const margin = Math.max(4, Math.round(S * 0.06));
  const vs = views.map((v) => (isFixed(v) ? { fixed: v, label: v === 'fp' ? 'fp' : v.label || 'camera', perspective: true } : resolveView(v)));
  // projected box of every vertex per view (the software preview's `project`)
  const boxes = vs.map((v) => {
    if (v.fixed) return null;
    const [xc, yc, zc] = axes(v.yaw, v.pitch);
    const dist = v.perspective ? b.radius / Math.sin((v.fov / 2) * D2R) : 0;
    const eye = v.perspective ? [b.center[0] + zc[0] * dist, b.center[1] + zc[1] * dist, b.center[2] + zc[2] * dist] : b.center;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    const src = opts.bounds ? [{ pos: [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]]) }] : groups; // FM1: frame on named parts
    for (const g of src) for (let i = 0; i < g.pos.length; i += 3) {
      const q = [g.pos[i] - eye[0], g.pos[i + 1] - eye[1], g.pos[i + 2] - eye[2]];
      let x = dot(q, xc), y = dot(q, yc);
      if (v.perspective) { const zd = Math.max(1e-3, -dot(q, zc)); x /= zd; y /= zd; if (zd < z0) z0 = zd; if (zd > z1) z1 = zd; }
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return { axes: [xc, yc, zc], eye, box: [x0, x1, y0, y1], z: [z0, z1] };
  });
  const fit = (box) => Math.min((W - 2 * margin) / Math.max(1e-6, box[1] - box[0], W === H ? box[3] - box[2] : 0), (H - 2 * margin) / Math.max(1e-6, box[3] - box[2], W === H ? box[1] - box[0] : 0));
  const orthoK = Math.min(...boxes.filter((p, i) => p && !vs[i].perspective).map((p) => fit(p.box)), Infinity);
  const cams = [], labels = [];
  vs.forEach((v, i) => {
    if (v.fixed) {
      const f = fixedCam(v.fixed, scale, b, { fov: v.fixed.fov, W, H });
      cams.push(f.cam);
      labels.push({ label: f.label, sub: v.fixed === 'fp' ? '60 DEG EYE' : null });
      return;
    }
    const p = boxes[i], [x0, x1, y0, y1] = p.box, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    if (v.perspective) {
      const k = fit(p.box);   // screen px per unit of x/z
      const fov = (2 * Math.atan(H / 2 / k)) / D2R;
      cams.push({ type: 'persp', basis: p.axes, pos: units(p.eye, scale), fov, offset: [cx * k, -cy * k], near: Math.max(1e-3, p.z[0] * 0.5) / scale, far: (p.z[1] + b.radius * 10) / scale });
    } else {
      const k = Number.isFinite(orthoK) ? orthoK : fit(p.box), h = H / 2 / k, hw = W / 2 / k, D = b.radius * 4;
      const zc = p.axes[2];
      cams.push({ type: 'ortho', basis: p.axes, pos: units([b.center[0] + zc[0] * D, b.center[1] + zc[1] * D, b.center[2] + zc[2] * D], scale), left: (cx - hw) / scale, right: (cx + hw) / scale, top: (cy + h) / scale, bottom: (cy - h) / scale, near: (b.radius * 0.01) / scale, far: (D + b.radius * 10) / scale });
    }
    labels.push({ label: v.label, sub: v.perspective ? `${v.pitch} DEG PERSP` : v.label === 'iso' ? 'ORTHO 3/4' : null });
  });
  return { cams, labels };
}

/**
 * One camera for every frame of a clip sheet / a placed camera (makeCamera): spec "fp" | {pos, look, fov} | a view
 * name fitted to `fit` points (px; ortho with margin max(2, 6 %), "game" at the bounding-sphere distance).
 * @returns {{ cam: object, label: string }}
 */
export function frameCamera(spec, W, H, fit, scale, opts = {}) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of fit) for (let k = 0; k < 3; k++) { if (p[k] < min[k]) min[k] = p[k]; if (p[k] > max[k]) max[k] = p[k]; }
  if (min[0] === Infinity) { min.fill(-16); max.fill(16); }
  const center = min.map((x, i) => (x + max[i]) / 2);
  const radius = Math.max(1e-3, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2);
  const b = { center, radius };
  if (spec === 'fp' || spec === undefined || spec === null) return fixedCam('fp', scale, b, { fov: opts.fov });
  if (typeof spec === 'object' && Array.isArray(spec.pos)) return fixedCam(spec, scale, b, { W, H });
  const v = resolveView(spec);
  const [xc, yc, zc] = axes(v.yaw, v.pitch);
  if (v.perspective) {
    const fov = Number.isFinite(Number(opts.fov)) && Number(opts.fov) > 0 ? Number(opts.fov) : v.fov;
    const dist = opts.zoom ? H / 2 / Math.tan((fov / 2) * D2R) / Number(opts.zoom) : radius / Math.sin((fov / 2) * D2R);
    const pos = [center[0] + zc[0] * dist, center[1] + zc[1] * dist, center[2] + zc[2] * dist];
    return { cam: { type: 'persp', basis: [xc, yc, zc], pos: units(pos, scale), fov, near: Math.max(1e-3, dist - radius * 1.5) / scale * 0.5, far: (dist + radius * 10) / scale }, label: v.label };
  }
  const margin = opts.margin ?? Math.max(2, Math.round(Math.min(W, H) * 0.06));
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of fit) {
    const q = [p[0] - center[0], p[1] - center[1], p[2] - center[2]], x = dot(q, xc), y = dot(q, yc);
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  if (x0 === Infinity) { x0 = y0 = -16; x1 = y1 = 16; }
  const k = opts.zoom ? Number(opts.zoom) : Math.min((W - 2 * margin) / Math.max(1e-6, x1 - x0), (H - 2 * margin) / Math.max(1e-6, y1 - y0));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, hw = W / 2 / k, hh = H / 2 / k, D = radius * 4;
  return { cam: { type: 'ortho', basis: [xc, yc, zc], pos: units([center[0] + zc[0] * D, center[1] + zc[1] * D, center[2] + zc[2] * D], scale), left: (cx - hw) / scale, right: (cx + hw) / scale, top: (cy + hh) / scale, bottom: (cy - hh) / scale, near: (radius * 0.01) / scale, far: (D + radius * 10) / scale }, label: v.label };
}
