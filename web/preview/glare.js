// @ts-check
// X11: the per-render highlight guard. After a shot with extra lights, the model's meshes are drawn once more in flat
// id colours; for each mesh the share of its pixels that clipped to white in the shot is counted. A mesh over
// GLARE_SHARE gets a warning naming the light that sends it the most light (point / spot / pool: intensity over the
// squared distance to the mesh's box; directional: its intensity). Nothing is changed: ordinary highlights stay.
import { Box3, Color, MeshBasicMaterial, NoToneMapping, Vector3, WebGLRenderTarget } from 'three';

export const GLARE_SHARE = 0.04, CLIP = 250, MIN_PX = 60;
/** @type {WebGLRenderTarget | null} */
let target = null;

/**
 * @param {import('three').WebGLRenderer} r @param {import('three').Scene} scene @param {import('three').Camera} camera
 * @param {number} W @param {number} H @param {import('three').Object3D[]} roots The model roots.
 * @param {import('three').Object3D[]} hide Everything that is not the model (set, sky, catcher..).
 * @param {Uint8Array} px The shot (RGBA, read from the default framebuffer). @param {any} rig The light rig (lights, params).
 * @returns {{ mesh: string, share: number, pixels: number, light: string | null, kind: string | null, near: number | null, material?: string, at?: number[] }[]}
 */
export function glareGuard(r, scene, camera, W, H, roots, hide, px, rig) {
  /** @type {any[]} */
  const meshes = [];
  for (const o of roots) o.traverse((m) => { if (/** @type {any} */ (m).isMesh && m.visible && !m.userData.helper) meshes.push(m); });
  if (!meshes.length || meshes.length > 65000) return [];
  if (!target || target.width !== W || target.height !== H) { target?.dispose(); target = new WebGLRenderTarget(W, H); }
  const mats = meshes.map((m) => m.material), ids = meshes.map((_, i) => new MeshBasicMaterial({ color: new Color(((i + 1) >> 8) / 255, ((i + 1) & 255) / 255, 0) }));
  const vis = hide.map((o) => o.visible), fog = scene.fog, tm = r.toneMapping, prev = r.getRenderTarget(), bg = scene.background;
  hide.forEach((o) => { o.visible = false; });
  meshes.forEach((m, i) => { m.material = ids[i]; });
  scene.fog = null; scene.background = null; r.toneMapping = NoToneMapping;
  const cc = r.getClearColor(new Color()), ca = r.getClearAlpha();
  r.setRenderTarget(target); r.setClearColor(0x000000, 0); r.clear(); r.render(scene, camera);
  const idp = new Uint8Array(W * H * 4);
  r.readRenderTargetPixels(target, 0, 0, W, H, idp);
  r.setRenderTarget(prev); r.setClearColor(cc, ca);
  meshes.forEach((m, i) => { m.material = mats[i]; ids[i].dispose(); });
  hide.forEach((o, i) => { o.visible = vis[i]; });
  scene.fog = fog; scene.background = bg; r.toneMapping = tm;
  const count = new Map(), clip = new Map();
  for (let k = 0; k < idp.length; k += 4) {
    const id = idp[k] * 256 + idp[k + 1];
    if (!id || idp[k + 3] < 128) continue;
    count.set(id, (count.get(id) ?? 0) + 1);
    if (px[k] >= CLIP && px[k + 1] >= CLIP && px[k + 2] >= CLIP) clip.set(id, (clip.get(id) ?? 0) + 1);
  }
  const out = [];
  for (const [id, n] of count) {
    const c = clip.get(id) ?? 0;
    if (n < MIN_PX || c / n <= GLARE_SHARE) continue;
    const m = meshes[id - 1], box = new Box3().setFromObject(m);
    let best = null, bi = -Infinity;
    (rig?.params ?? []).forEach((/** @type {any} */ l, /** @type {number} */ i) => {
      const L = rig.lights[i];
      if (!L) return;
      let irr = L.intensity, near = null;
      if (l.kind !== 'directional') { const p = L.getWorldPosition(new Vector3()); near = box.distanceToPoint(p); irr = L.intensity / Math.max(0.05, near) ** 2; }
      if (irr > bi) { bi = irr; best = { light: l.name, kind: l.kind, near: near === null ? null : +near.toFixed(3) }; }
    });
    // Y4: say where it is: the material role of the mesh and the middle of its box (a mesh index alone finds nothing)
    const mid = box.getCenter(new Vector3()), mn = /** @type {any} */ ([]).concat(m.material)[0]?.name;
    out.push({ mesh: m.name || `mesh ${id}`, share: +(c / n).toFixed(3), pixels: n, light: best ? best.light : null, kind: best ? best.kind : null, near: best ? best.near : null, ...(mn ? { material: String(mn) } : {}), at: [+mid.x.toFixed(3), +mid.y.toFixed(3), +mid.z.toFixed(3)] });
  }
  return out.sort((a, b) => b.share - a.share).slice(0, 6);
}
