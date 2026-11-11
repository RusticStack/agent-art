// In-page scenarios for the vista (E7), driven by packages/three/scripts/browser-tests.mjs: renders at three times of
// day with and without a vista (shader errors, the far view changes the horizon, dispose gives the picture back, the
// same seed gives the same pixels) and the frame cost per tier on a ~100k-triangle place.
import * as THREE from 'three';
import * as rt from '@rusticstack/agent-art-three';
import { createEnvironment } from '@rusticstack/agent-art-three/environment';
import { createVista } from '@rusticstack/agent-art-three/vista';

function mkCanvas(w, h) {
  document.querySelectorAll('canvas').forEach((c) => c.remove());
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  document.body.prepend(c);
  return c;
}
/** A deck with blocks (tris: triangle budget) as the place. */
function place(tris = 4000) {
  const root = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.6 }), teal = new THREE.MeshStandardMaterial({ color: 0x2bb3b1, roughness: 0.5 });
  const deck = new THREE.Mesh(new THREE.BoxGeometry(60, 1, 60), white); deck.position.y = -0.5; root.add(deck);
  const n = Math.max(4, Math.round(tris / 2000)), radial = 40, hseg = Math.max(1, Math.round((tris / n - radial * 2) / (radial * 2)));
  const cyl = new THREE.CylinderGeometry(1, 1.2, 5, radial, hseg);
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, m = new THREE.Mesh(cyl, i % 2 ? white : teal); m.position.set(Math.cos(a) * 14, 2.5, Math.sin(a) * 14); root.add(m); }
  return root;
}
async function stage({ preset, w = 320, h = 240, tris = 4000, postfx = false }) {
  const canvas = mkCanvas(w, h);
  const renderer = await rt.createRenderer({ canvas, preserveDrawingBuffer: true, pixelRatio: 1, antialias: false });
  let errors = 0;
  renderer.debug.onShaderError = () => { errors++; };
  renderer.setSize(w, h, false);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(65, w / h, 0.1, 3000);
  camera.position.set(0, 1.7, 26); camera.lookAt(0, 6, 200); camera.updateMatrixWorld();
  const root = place(tris); scene.add(root);
  const env = createEnvironment(preset, { tier: 'medium' });
  env.apply(scene, renderer, camera, { shadowCasters: root });
  env.fit(new THREE.Box3().setFromObject(root));
  const fx = postfx ? rt.createPostFX({ renderer, scene, camera, ao: false, width: w, height: h, pixelRatio: 1 }) : null;
  if (fx) await env.attachBloom(fx);
  const draw = () => { env.update(0, camera); if (fx) fx.render(); else renderer.render(scene, camera); };
  const read = () => { draw(); const gl = renderer.getContext(), px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
  return { canvas, renderer, scene, camera, env, root, fx, draw, read, errors: () => errors, dispose() { fx?.dispose(); env.dispose(); rt.disposeRenderer(renderer); canvas.remove(); } };
}
const diff = (a, b) => { let n = 0, max = 0; for (let i = 0; i < a.length; i += 4) { const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])); if (d > 12) n++; if (d > max) max = d; } return { n, max }; };
const hash = (px) => { let h = 2166136261; for (let i = 0; i < px.length; i++) h = Math.imul(h ^ px[i], 16777619); return h >>> 0; };

export const vistaScenarios = {
  /** Each time of day: plain, with a vista, after dispose; and the same seed twice. */
  async vistaRender() {
    const out = {};
    for (const preset of ['noon', 'pink_dusk', 'night']) {
      for (let k = 0; ; k++) {   // SwiftShader may lose a fresh context: one retry
        const s = await stage({ preset });
        const plain = s.read();
        const kids = s.scene.children.length;
        const v = createVista(s.scene, s.env, { seed: 3, bounds: s.root });
        const a = s.read(), info = v.info();
        v.dispose();
        const after = s.read();
        const v2 = createVista(s.scene, s.env, { seed: 3, bounds: s.root });
        const b = s.read();
        v2.dispose();
        const r = { errors: s.errors(), changed: diff(plain, a).n, restored: diff(plain, after).max, same: hash(a) === hash(b), childrenBack: s.scene.children.length === kids, info, lost: s.renderer.getContext().isContextLost() };
        s.dispose();
        if (!r.lost || k >= 1) { out[preset] = r; break; }
      }
    }
    return out;
  },

  /**
   * Depth fighting at distance: a narrow camera (near 0.1, far 2500) on a structure about 1 km away, two frames 3 cm apart
   * (no visible parallax at that range). Coplanar accents would flicker between the frames in patches.
   */
  async vistaDepth({ dx = 0.03, save = false } = {}) {
    const out = [];
    for (const preset of ['pink_dusk', 'night']) {
      const s = await stage({ preset, w: 480, h: 360 });
      s.camera.near = 0.1; s.camera.far = 2500; s.camera.fov = 9; s.camera.updateProjectionMatrix();
      const v = createVista(s.scene, s.env, { seed: 3, bounds: s.root, traffic: false });
      const eye = new THREE.Vector3(0, 1.7, 26);
      const pickD = (it) => Math.abs(Math.hypot(it.x - eye.x, it.z - eye.z) - 1000);
      const target = [...v.layout.skyline].filter((it) => it.kind !== 'spire').sort((a, b) => pickD(a) - pickD(b))[0];
      const aim = new THREE.Vector3(target.x, target.y + target.s * 0.6, target.z);
      const frame = (dx) => { s.camera.position.copy(eye).add(new THREE.Vector3(dx, 0, 0)); s.camera.lookAt(aim.clone().add(new THREE.Vector3(dx, 0, 0))); s.camera.updateMatrixWorld(); return s.read(); };
      const a = frame(0), b = frame(dx);
      // changed pixels, and patch pixels (changed with all four neighbours changed): an edge stepping by a fraction of a pixel
      // changes thin lines; depth fighting changes blotches
      const W = 480, H = 360, ch = new Uint8Array(W * H);
      let changed = 0, patch = 0, covered = 0;
      for (let i = 0; i < a.length; i += 4) { if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 60) { changed++; ch[i / 4] = 1; } }
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const k = y * W + x; if (ch[k] && ch[k - 1] && ch[k + 1] && ch[k - W] && ch[k + W]) patch++; }
      const plain = (() => { v.group.visible = false; const p = frame(0); v.group.visible = true; return p; })();
      for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - plain[i]) + Math.abs(a[i + 1] - plain[i + 1]) + Math.abs(a[i + 2] - plain[i + 2]) > 20) covered++;
      if (save) { const c = document.createElement('canvas'); c.width = 480; c.height = 360; const g = c.getContext('2d'), im = g.createImageData(480, 360); for (let i = 0; i < a.length; i += 4) { const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 60; const y = 359 - Math.floor(i / 4 / 480), x = (i / 4) % 480, j = (y * 480 + x) * 4; im.data[j] = d ? 255 : a[i]; im.data[j + 1] = d ? 0 : a[i + 1]; im.data[j + 2] = d ? 0 : a[i + 2]; im.data[j + 3] = 255; } g.putImageData(im, 0, 0); out.push({ png: c.toDataURL() }); }
      out.push({ preset, kind: target.kind, distance: Math.round(Math.hypot(target.x - eye.x, target.z - eye.z)), covered, changed, patch, errors: s.errors() });
      v.dispose(); s.dispose();
    }
    return out;
  },

  /** Frame cost: pink_dusk + PostFX + bloom on the 100k place, without a vista and with one per tier (median of synced frames). */
  async vistaPerf({ frames = 20, w = 1280, h = 720 } = {}) {
    const out = { gl: '', triangles: 0 };
    const time = async (s, v) => {
      const gl = s.renderer.getContext(), px = new Uint8Array(4);
      for (let i = 0; i < 3; i++) { v?.update(1 / 60); s.draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
      const t = [];
      for (let i = 0; i < frames; i++) { const t0 = performance.now(); v?.update(1 / 60); s.draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); t.push(performance.now() - t0); }
      t.sort((x, y) => x - y);
      return +t[Math.floor(t.length / 2)].toFixed(2);
    };
    for (const tier of ['none', 'low', 'medium', 'high']) {
      for (let k = 0; k < 3; k++) {
        const s = await stage({ preset: 'pink_dusk', w, h, tris: 100000, postfx: true });
        if (!out.gl) { const g = s.renderer.getContext(), ext = g.getExtension('WEBGL_debug_renderer_info'); out.gl = String((ext && g.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || g.getParameter(g.RENDERER) || 'unknown GL'); s.root.traverse((o) => { if (o.isMesh) out.triangles += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; }); }
        const v = tier === 'none' ? null : createVista(s.scene, s.env, { tier, bounds: s.root });
        const ms = await time(s, v);
        const lost = s.renderer.getContext().isContextLost();
        out[tier] = { ms, info: v?.info() ?? null, errors: s.errors(), lost };
        v?.dispose(); s.dispose();
        if (!lost && ms > 0) break;
      }
    }
    return out;
  },
};
