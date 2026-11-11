// In-page scenarios for the environment module (E6), driven by packages/three/scripts/browser-tests.mjs. Each returns
// plain measurements (pixel statistics, timings); the Node side asserts on them. A small procedural place stands in for
// an Agent Art scene: a deck, white / teal / orange blocks, an emissive sign, a far tower for the haze.
import * as THREE from 'three';
import * as rt0 from '@rusticstack/agent-art-three';
import { createEnvironment } from '@rusticstack/agent-art-three/environment';
import { ENV_NAMES, ENV_PRESETS } from '@rusticstack/agent-art-three/envpresets';

const rt = { ...rt0, createEnvironment, ENV_NAMES, ENV_PRESETS };

const raf = (n = 1) => new Promise((r) => { const f = () => (--n <= 0 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });

function mkCanvas(w, h) {
  document.querySelectorAll('canvas').forEach((c) => c.remove());
  const c = document.createElement('canvas');
  c.width = w; c.height = h; c.style.width = w + 'px'; c.style.height = h + 'px';
  document.body.prepend(c);
  return c;
}
function snap(canvas) {
  const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height;
  const g = c.getContext('2d'); g.drawImage(canvas, 0, 0);
  return g.getImageData(0, 0, c.width, c.height);
}
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
/** Mean colour of a rectangle (x0, y0, x1, y1 in px). */
function mean(img, x0, y0, x1, y1) {
  const s = [0, 0, 0]; let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * img.width + x) * 4; s[0] += img.data[i]; s[1] += img.data[i + 1]; s[2] += img.data[i + 2]; n++; }
  return s.map((v) => +(v / Math.max(1, n)).toFixed(1));
}
const hexRGB = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * The test place. tris: approximate triangle budget of the blocks (the perf scenario asks for 100k).
 * Returns { root, sign, tower, block }.
 */
function place({ tris = 4000 } = {}) {
  const root = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.6 });
  const teal = new THREE.MeshStandardMaterial({ color: 0x2bb3b1, roughness: 0.5 });
  const orange = new THREE.MeshStandardMaterial({ color: 0xf08a3c, roughness: 0.5 });
  const deck = new THREE.Mesh(new THREE.BoxGeometry(60, 1, 60), white);
  deck.position.y = -0.5; deck.name = 'deck';
  root.add(deck);
  const block = new THREE.Mesh(new THREE.BoxGeometry(4, 6, 4), teal);
  block.position.set(0, 3, 0); block.name = 'block';
  root.add(block);
  // blocks with enough segments to reach the triangle budget (each cylinder: radial * height * 2 + caps)
  const n = Math.max(4, Math.round(tris / 2000));
  const radial = 40, hseg = Math.max(1, Math.round((tris / n - radial * 2) / (radial * 2)));
  const cyl = new THREE.CylinderGeometry(1, 1.2, 5, radial, hseg);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, r = 12 + (i % 3) * 5;
    const m = new THREE.Mesh(cyl, i % 2 ? white : orange);
    m.position.set(Math.cos(a) * r, 2.5, Math.sin(a) * r);
    root.add(m);
  }
  const sign = new THREE.Mesh(new THREE.BoxGeometry(5, 1.6, 0.3), new THREE.MeshStandardMaterial({ color: 0x101418, emissive: 0x47e0ff, emissiveIntensity: 1 }));
  sign.position.set(-8, 4, 8); sign.name = 'sign';
  root.add(sign);
  const tower = new THREE.Mesh(new THREE.BoxGeometry(14, 60, 14), white);
  tower.position.set(30, 30, -170); tower.name = 'tower';
  root.add(tower);
  return { root, sign, tower, block, deck };
}

/** Renderer + place + environment (+ PostFX with bloom). */
async function setup({ preset = 'noon', overrides = {}, tier = 'medium', postfx = false, bloom = false, w = 320, h = 240, tris = 4000, cam = 'eye' } = {}) {
  const canvas = mkCanvas(w, h);
  const renderer = await rt.createRenderer({ canvas, preserveDrawingBuffer: true, pixelRatio: 1, antialias: false });
  let shaderErrors = 0;
  renderer.debug.onShaderError = () => { shaderErrors++; };
  renderer.setSize(w, h, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, w / h, 0.1, 1200);
  if (cam === 'eye') { camera.position.set(-14, 1.7, 22); camera.lookAt(6, 4, -20); }
  else { camera.position.set(-30, 26, 34); camera.lookAt(0, 0, 0); }
  camera.updateMatrixWorld();
  const p = place({ tris });
  scene.add(p.root);
  const env = rt.createEnvironment(typeof preset === 'string' ? { preset, ...overrides } : preset, { tier });
  env.apply(scene, renderer, camera, { shadowCasters: p.root });
  env.fit(new THREE.Box3().setFromObject(p.deck).expandByObject(p.block));
  const fx = postfx ? rt.createPostFX({ renderer, scene, camera, ao: false, width: w, height: h, pixelRatio: 1 }) : null;
  if (fx && bloom) await env.attachBloom(fx);
  const draw = () => { if (fx) fx.render(); else renderer.render(scene, camera); };
  const project = (obj) => { const v = obj.getWorldPosition(new THREE.Vector3()).project(camera); return [Math.round((v.x * 0.5 + 0.5) * w), Math.round((0.5 - v.y * 0.5) * h)]; };
  return { canvas, renderer, scene, camera, env, fx, p, draw, project, errors: () => shaderErrors, dispose() { fx?.dispose(); env.dispose(); rt.disposeRenderer(renderer); canvas.remove(); } };
}

/** Set up, draw and read; a blank frame (SwiftShader sometimes loses a fresh context) is retried once on a new renderer. */
async function shoot(opts) {
  for (let k = 0; ; k++) {
    const h = await setup(opts);
    h.draw();
    const img = snap(h.canvas);
    let any = false;
    for (let i = 0; i < img.data.length && !any; i += 4) any = img.data[i] + img.data[i + 1] + img.data[i + 2] > 0;
    if (any || k >= 1) return { h, img, retried: k };
    h.dispose();
  }
}

/** One run of the node-material haze comparison (envNodeHaze). */
async function nodeHazeOnce() {
  const W = 320, H = 160;
  const { MeshStandardNodeMaterial } = await import('three/webgpu');
  const { mountNodeHaze } = await import('@rusticstack/agent-art-three/envhaze');
  const canvas = mkCanvas(W, H);
  const renderer = await rt.createRenderer({ canvas, nodes: true, preserveDrawingBuffer: true, pixelRatio: 1, antialias: false });
  renderer.setSize(W, H, false);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 1000);
  camera.position.set(0, 2, 0); camera.lookAt(0, 2, -60); camera.updateMatrixWorld();
  const std = new THREE.Mesh(new THREE.BoxGeometry(6, 6, 6), new THREE.MeshStandardMaterial({ color: 0x2bb3b1, roughness: 0.8 }));
  const nm = new MeshStandardNodeMaterial(); nm.color.set(0x2bb3b1); nm.roughness = 0.8;
  const node = new THREE.Mesh(new THREE.BoxGeometry(6, 6, 6), nm);
  std.position.set(-8, 2, -60); node.position.set(8, 2, -60);
  scene.add(std, node);
  const env = createEnvironment({ preset: 'noon', sky: { horizon: '#c0d0e0' }, haze: { density: 0.012, start: 10, scatter: 0.3 }, shadow: { on: false }, cloud_sea: { on: false } });
  env.apply(scene, renderer, camera);
  // through a PostFX (the preview's path): built-in materials haze before tone mapping there, as node materials always do
  // (drawn straight to the canvas, three's built-in fog mixes after tone mapping, so the two cannot match there)
  const fx = rt.createPostFX({ renderer, scene, camera, ao: false, width: W, height: H, pixelRatio: 1 });
  const read = () => { fx.render(); const img = snap(canvas); const p = (o) => { const v = o.position.clone().project(camera); const x = Math.round((v.x * 0.5 + 0.5) * W), y = Math.round((0.5 - v.y * 0.5) * H); return mean(img, x - 2, y - 2, x + 3, y + 3); }; return { std: p(std), node: p(node) }; };
  const plain = read();
  const undo = mountNodeHaze(env, renderer, [scene]);
  const hazed = read();
  undo();
  const none = (() => { env.set({ haze: { density: 0 } }); return read(); })();
  fx.dispose(); env.dispose(); rt.disposeRenderer(renderer); canvas.remove();
  return { plain, hazed, none, diffPlain: +dist(plain.std, plain.node).toFixed(1), diffMounted: +dist(hazed.std, hazed.node).toFixed(1), hazeAmount: +dist(hazed.std, none.std).toFixed(1) };
}

export const envScenarios = {
  /** Every preset renders without shader errors and is not blank; returns a data URL for a look when asked. */
  async envPresets({ png = false } = {}) {
    const out = {};
    { const w = await setup({ preset: 'noon' }); w.draw(); w.dispose(); }   // warm-up: SwiftShader may lose its first context
    for (const preset of rt.ENV_NAMES) {
      const { h, img } = await shoot({ preset, postfx: true, bloom: true });
      let s = 0, s2 = 0; const n = img.width * img.height;
      for (let i = 0; i < img.data.length; i += 4) { const l = lum(img.data, i); s += l; s2 += l * l; }
      const sky = mean(img, 150, 4, 170, 14);
      out[preset] = { errors: h.errors(), mean: +(s / n).toFixed(1), sd: +Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2)).toFixed(1), sky, info: h.env.info(), ...(png ? { png: h.canvas.toDataURL('image/png') } : {}) };
      h.dispose();
    }
    return out;
  },

  /** The sun's shadow: pixels the shadow darkens, shadow on against shadow off (noon, aerial view of the block). */
  async envShadow() {
    const read = async (on) => { const { h, img } = await shoot({ preset: 'noon', overrides: { shadow: { on } }, cam: 'aerial' }); const e = h.errors(); h.dispose(); return { img, e }; };
    const a = await read(true), b = await read(false);
    let darker = 0;
    for (let i = 0; i < a.img.data.length; i += 4) if (lum(b.img.data, i) - lum(a.img.data, i) > 25) darker++;
    return { darker, errors: a.e + b.e };
  },

  /** Haze: the far tower moves toward the haze colour; a near block barely changes. */
  async envHaze() {
    const read = async (density) => {
      const { h, img } = await shoot({ preset: 'noon', overrides: { haze: { density }, cloud_sea: { on: false } } });
      const [tx, ty] = h.project(h.p.tower), [bx, by] = h.project(h.p.block);
      const r = { tower: mean(img, tx - 2, ty - 2, tx + 3, ty + 3), block: mean(img, bx - 2, by - 2, bx + 3, by + 3), errors: h.errors() };
      h.dispose();
      return r;
    };
    const haze = hexRGB(rt.ENV_PRESETS.noon.haze.color);
    const on = await read(rt.ENV_PRESETS.noon.haze.density), off = await read(0);
    return { on, off, haze, towerToHaze: [dist(off.tower, haze), dist(on.tower, haze)].map((v) => +v.toFixed(1)), blockChange: +dist(on.block, off.block).toFixed(1) };
  },

  /** Haze start: within haze.start nothing is hazed; past it, it is (review 9). */
  async envHazeStart() {
    const read = async (haze) => {
      const { h, img } = await shoot({ preset: 'noon', overrides: { haze, cloud_sea: { on: false }, shadow: { on: false } } });
      const [bx, by] = h.project(h.p.block), d = h.p.block.getWorldPosition(new THREE.Vector3()).distanceTo(h.camera.position);
      const r = { block: mean(img, bx - 2, by - 2, bx + 3, by + 3), dist: +d.toFixed(1) };
      h.dispose();
      return r;
    };
    const none = await read({ density: 0 }), late = await read({ density: 0.05, start: 60 }), early = await read({ density: 0.05, start: 0 });
    return { none, late, early, lateChange: +dist(late.block, none.block).toFixed(1), earlyChange: +dist(early.block, none.block).toFixed(1) };
  },

  /** Shadow bias: a low-poly box on a plane under a low sun; the lit plane has no acne, the shadow touches the box (review 9). */
  async envBias() {
    const W = 320, H = 240;
    const make = async (on) => {
      const canvas = mkCanvas(W, H);
      const renderer = await rt.createRenderer({ canvas, preserveDrawingBuffer: true, pixelRatio: 1, antialias: false });
      renderer.setSize(W, H, false);
      const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 500);
      // a double-sided ground plane (glTF doubleSided): both faces go into the shadow map, the case where bias matters
      // (a closed FrontSide mesh is drawn into it by its back faces and never shows acne)
      const mat = new THREE.MeshStandardMaterial({ color: 0xe8e4dc, roughness: 0.9, side: THREE.DoubleSide });
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), mat); plane.rotation.x = -Math.PI / 2;
      const box = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), new THREE.MeshStandardMaterial({ color: 0x2bb3b1 })); box.position.y = 2;
      scene.add(plane, box);
      // the sun from +x (azimuth 90) at 15 degrees: a long shadow toward -x along a grazing-lit plane
      const env = createEnvironment({ preset: 'noon', sun: { azimuth: 90, elevation: 15 }, shadow: { on, softness: 1 }, haze: { density: 0 }, cloud_sea: { on: false } });
      camera.position.set(6, 14, 22); camera.lookAt(-6, 0, 0); camera.updateMatrixWorld();
      env.apply(scene, renderer, camera, { shadowCasters: scene.children.filter((o) => o.isMesh) });
      env.fit(new THREE.Box3().setFromObject(plane));
      renderer.render(scene, camera);
      const img = snap(canvas);
      const project = (x, y, z) => { const v = new THREE.Vector3(x, y, z).project(camera); return [Math.round((v.x * 0.5 + 0.5) * W), Math.round((0.5 - v.y * 0.5) * H)]; };
      env.dispose(); rt.disposeRenderer(renderer); canvas.remove();
      return { img, project };
    };
    const a = await make(true), b = await make(false);
    // lit plane (the sun side, beyond the box's shadow): no pixel darker with shadows on
    let acne = 0, n = 0;
    const [x0, y0] = a.project(6, 0, -8), [x1, y1] = a.project(16, 0, 8);
    for (let y = Math.min(y0, y1); y < Math.max(y0, y1); y++) for (let x = Math.min(x0, x1); x < Math.max(x0, x1); x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const i = (y * W + x) * 4; n++;
      if (lum(b.img.data, i) - lum(a.img.data, i) > 8) acne++;
    }
    // contact: the plane 0.4 m from the box's shadow-side foot (a spot the camera sees past the box) is in shadow
    const [cx, cy] = a.project(-2.4, 0, 1.6);
    const contact = +(0.2126 * (mean(b.img, cx - 1, cy - 1, cx + 2, cy + 2)[0] - mean(a.img, cx - 1, cy - 1, cx + 2, cy + 2)[0]) + 0.7152 * (mean(b.img, cx - 1, cy - 1, cx + 2, cy + 2)[1] - mean(a.img, cx - 1, cy - 1, cx + 2, cy + 2)[1])).toFixed(1);
    return { acne, litPixels: n, contactDarkening: contact };
  },

  /** Node materials get the same haze as built-in ones through mountNodeHaze (review 8). */
  async envNodeHaze() {
    for (let k = 0; ; k++) {   // SwiftShader may lose a fresh context (a blank read): one more try on a new renderer
      const r = await nodeHazeOnce();
      if (k >= 1 || r.plain.std.some((v) => v > 0)) return { ...r, attempts: k + 1 };
    }
  },

  /** Night: the emissive boost brightens the sign; bloom spreads light around it. */
  async envEmissive() {
    const read = async (o) => {
      const { h, img } = await shoot({ preset: 'night', postfx: true, bloom: o.bloom, overrides: o.emissive ? { emissive: o.emissive } : {} });
      const [sx, sy] = h.project(h.p.sign);
      const r = { sign: mean(img, sx - 3, sy - 2, sx + 4, sy + 3), ring: mean(img, sx - 40, sy - 26, sx - 30, sy - 18), bloom: h.env.info().bloom, errors: h.errors() };
      h.dispose();
      return r;
    };
    const plain = await read({ emissive: 1, bloom: false }), boosted = await read({ bloom: false }), bloomed = await read({ bloom: true });
    const L = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return { plain, boosted, bloomed, signGain: +(L(boosted.sign) - L(plain.sign)).toFixed(1), ringGain: +(L(bloomed.ring) - L(boosted.ring)).toFixed(1) };
  },

  /** Frame cost per tier on a ~100k-triangle place: median of synced frames (readPixels of one pixel after each). */
  async envPerf({ frames = 20, w = 1280, h = 720 } = {}) {
    const out = { triangles: 0, gl: '' };
    const time = async (hh) => {
      const gl = hh.renderer.getContext();
      const px = new Uint8Array(4);
      for (let i = 0; i < 3; i++) { hh.draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
      const t = [];
      for (let i = 0; i < frames; i++) { const t0 = performance.now(); hh.env?.update(1 / 60, hh.camera); hh.draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); t.push(performance.now() - t0); }
      t.sort((a, b) => a - b);
      return +t[Math.floor(t.length / 2)].toFixed(2);
    };
    {
      // baseline: the exterior_day rig, no environment
      const canvas = mkCanvas(w, h);
      const renderer = await rt.createRenderer({ canvas, pixelRatio: 1, antialias: true });
      renderer.setSize(w, h, false);
      const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, w / h, 0.1, 1200);
      camera.position.set(-14, 1.7, 22); camera.lookAt(6, 4, -20);
      const p = place({ tris: 100000 }); scene.add(p.root);
      const rig = rt.createLightingRig('exterior_day', { renderer, scene, shadowCasters: p.root });
      rig.update(p.root); rig.apply();
      renderer.info.autoReset = true;
      renderer.render(scene, camera);
      p.root.traverse((o) => { if (o.isMesh) out.triangles += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; });
      const g = renderer.getContext(), ext = g.getExtension('WEBGL_debug_renderer_info');
      out.gl = String(g.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : g.RENDERER));
      out.baseline = await time({ renderer, draw: () => renderer.render(scene, camera) });
      rig.dispose(); rt.disposeRenderer(renderer); canvas.remove();
    }
    for (const tier of ['low', 'medium', 'high']) {
      for (let k = 0; k < 3; k++) {   // a context SwiftShader lost at start times as 0 ms: build it again
        const hh = await setup({ preset: 'pink_dusk', tier, postfx: true, bloom: true, w, h, tris: 100000 });
        hh.fx.setSize(w, h, 1);
        const ms = await time(hh);
        const lost = hh.renderer.getContext().isContextLost();
        out[tier] = { ms, info: hh.env.info(), errors: hh.errors(), lost, attempts: k + 1 };
        hh.dispose();
        if (!lost && ms > 0) break;
      }
    }
    return out;
  },
};
