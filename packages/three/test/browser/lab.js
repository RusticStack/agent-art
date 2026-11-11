// In-page scenarios for packages/three/scripts/browser-tests.mjs. Each returns plain measurements; the Node side
// asserts on them. They exercise the package the way a game or the headless preview does: createRenderer, loadAsset,
// a lighting rig, optional PostFX, an on-demand render loop, whenIdle. Software GL (SwiftShader), real WebGL.
import * as THREE from 'three';
import * as rt from '@rusticstack/agent-art-three';

const W = 320, H = 240;
const raf = (n = 1) => new Promise((r) => { const f = () => (--n <= 0 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });
const msg = (e) => String((e && e.message) || e).slice(0, 200);

function mkCanvas() {
  document.querySelectorAll('canvas').forEach((c) => c.remove());
  const c = document.createElement('canvas');
  c.width = W; c.height = H; c.style.width = W + 'px'; c.style.height = H + 'px';
  document.body.prepend(c);
  return c;
}
/** Copy the canvas into a 2D canvas in the same task (needs preserveDrawingBuffer or the same task as the render). */
function snap(canvas) {
  const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height;
  const g = c.getContext('2d'); g.drawImage(canvas, 0, 0);
  return g.getImageData(0, 0, c.width, c.height);
}
function diff(a, b) {
  let max = 0, n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const d = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
    if (d > max) max = d;
    if (d) n++;
  }
  return { max, n };
}
const px = (img, x, y) => { const i = (y * img.width + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
const hash = (img) => { let h = 2166136261; for (let i = 0; i < img.data.length; i++) { h ^= img.data[i]; h = Math.imul(h, 16777619) >>> 0; } return h.toString(16); };

/** Renderer + asset + rig (+ PostFX) + an on-demand loop: what a game does. */
async function setup({ rig = 'studio', url = '/__box.glb', postfx = false, ao = true, deterministic = false, clearSpace, casters = false, nodes = false, view = 'iso', clearColor } = {}) {
  const canvas = mkCanvas();
  const renderer = await rt.createRenderer({ canvas, nodes, preserveDrawingBuffer: true, pixelRatio: 1, antialias: false, ...(clearColor !== undefined ? { clearColor } : {}) });
  renderer.setSize(W, H, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, W / H);
  const asset = await rt.loadAsset(url, { renderer });
  scene.add(asset.scene);
  const lights = rt.createLightingRig(rig, { renderer, scene, ...(casters ? { shadowCasters: asset.scene } : {}) });
  lights.update(new THREE.Box3().setFromObject(asset.scene));
  lights.apply();
  rt.frameObject(camera, asset.scene, { view });
  const fx = postfx ? rt.createPostFX({ renderer, scene, camera, ao, deterministic, ...(clearSpace ? { clearSpace } : {}) }) : null;
  let dirty = true, stop = false;
  const redraw = () => { dirty = true; };
  rt.onContextRestored(renderer, () => { lights.apply(); redraw(); });   // the owner's part of a restore: the rig is rebuilt on the next apply()
  const unbusy = rt.registerBusy(renderer, () => dirty, 'lab');
  const loop = () => {
    if (stop) return;
    if (dirty && !rt.contextState(renderer).lost) { dirty = false; if (fx) fx.render(); else renderer.render(scene, camera); rt.markFrame(renderer); }
    requestAnimationFrame(loop);
  };
  loop();
  const h = { canvas, renderer, scene, camera, asset, rig: lights, fx, redraw, dispose() { stop = true; unbusy(); fx?.dispose(); lights.dispose(); asset.dispose(); rt.disposeRenderer(renderer); canvas.remove(); } };
  window.H = h;
  return h;
}

export const scenarios = {
  /** Lose and restore the context with PostFX alive (README recipe: re-apply the rig, redraw, warm frames). */
  async contextLoss({ rig, postfx, ao }) {
    const h = await setup({ rig, postfx, ao, deterministic: true, casters: true });
    rt.onContextRestored(h.renderer, () => { h.rig.apply(); h.redraw(); rt.warmFrames(h.renderer, 4, h.redraw); });
    await rt.whenIdle(h.renderer, { timeout: 15000 });
    await raf(2);
    const a = snap(h.canvas);
    const ext = h.renderer.getContext().getExtension('WEBGL_lose_context');
    ext.loseContext(); await raf(3);
    const lost = rt.contextState(h.renderer).lost;
    ext.restoreContext();
    await new Promise((r) => setTimeout(r, 50));
    await rt.whenIdle(h.renderer, { timeout: 15000 });
    await raf(3);
    const b = snap(h.canvas);
    const out = { lost, losses: rt.contextState(h.renderer).losses, diff: diff(a, b), bgBefore: px(a, 4, 4), bgAfter: px(b, 4, 4), info: h.rig.info() };
    h.dispose();
    return out;
  },

  /** Background colour: direct clear vs through PostFX, frame by frame (the RenderPass stale-clear-colour finding). */
  async background() {
    const out = {};
    const bgOf = (h) => px(snap(h.canvas), 4, 4);
    {
      const h = await setup({ clearColor: 0x15171c });
      await rt.whenIdle(h.renderer, { timeout: 15000 });
      await raf(2);
      out.plain = bgOf(h);
      h.dispose();
    }
    for (const [name, opts] of [['screenNoAO', { postfx: true, ao: false }], ['screenAO', { postfx: true, ao: true, deterministic: true }], ['linearNoAO', { postfx: true, ao: false, clearSpace: 'linear' }], ['linearAO', { postfx: true, ao: true, deterministic: true, clearSpace: 'linear' }]]) {
      const h = await setup({ clearColor: 0x15171c, ...opts });
      await rt.whenIdle(h.renderer, { timeout: 15000 });
      await raf(2);
      // frames drawn by hand, in the same task (the drawing buffer is kept): frame 1 must equal frame 2 and frame 5
      const frames = [];
      for (let k = 0; k < 5; k++) { h.fx.render(); frames.push(bgOf(h)); if (k === 1) await raf(1); }
      out[name] = frames;
      h.dispose();
    }
    // Neutral tone mapping of a colour, then sRGB (what the OutputPass does)
    const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const enc = (v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
    const neutral = (c) => { const x = Math.min(...c), off = x < 0.08 ? x - 6.25 * x * x : 0.04; return c.map((v) => enc(v - off)); };
    out.expectedLinear = neutral([21, 23, 28].map(lin));             // the colour-managed clear, tone-mapped
    out.expectedScreen = neutral([21, 23, 28].map((v) => v / 255));  // the sRGB numbers taken as linear, tone-mapped
    return out;
  },

  /** Node-material output must be right for the screen and for a render target, whichever is drawn first, with or without a PostFX alive. */
  async nodeOutput() {
    const { MeshBasicNodeMaterial } = await import('three/webgpu');
    const tsl = await import('three/tsl');
    const out = {};
    const make = async () => {
      const canvas = mkCanvas();
      const renderer = await rt.createRenderer({ canvas, nodes: true, preserveDrawingBuffer: true, pixelRatio: 1, antialias: false });
      renderer.setSize(W, H, false);
      const scene = new THREE.Scene();
      const camera = new THREE.OrthographicCamera(-2, 2, 1.5, -1.5, 0.1, 10); camera.position.z = 5;
      const std = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(0.5, 0.25, 0.1) }));
      std.position.x = -1;
      const nm = new MeshBasicNodeMaterial(); nm.colorNode = tsl.vec3(0.5, 0.25, 0.1);
      const node = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), nm); node.position.x = 1;
      scene.add(std, node);
      const read = () => { const i = snap(canvas); return { std: px(i, 80, 120), node: px(i, 240, 120) }; };
      return { renderer, scene, camera, read };
    };
    {   // the screen first, then a PostFX
      const { renderer, scene, camera, read } = await make();
      renderer.render(scene, camera); out.screenFirst = read();
      const fx = rt.createPostFX({ renderer, scene, camera, ao: false });
      renderer.render(scene, camera); out.screenFirst_plainWhileFxAlive = read();
      fx.render(); out.screenFirst_fxRender = read();
      renderer.render(scene, camera); out.screenFirst_plainAgain = read();
      const fx2 = rt.createPostFX({ renderer, scene, camera, ao: false });
      fx2.dispose(); fx.render(); out.screenFirst_fxAfterOtherDisposed = read();
      fx.dispose();
      renderer.render(scene, camera); out.screenFirst_plainAfterFxDisposed = read();
      rt.disposeRenderer(renderer);
    }
    {   // a PostFX first, then plain draws of the same scene (a UI pass, a frame without effects)
      const { renderer, scene, camera, read } = await make();
      const fx = rt.createPostFX({ renderer, scene, camera, ao: false });
      fx.render(); out.fxFirst_fxRender = read();
      renderer.render(scene, camera); out.fxFirst_plainWhileFxAlive = read();
      fx.render(); out.fxFirst_fxAgain = read();
      fx.dispose();
      renderer.render(scene, camera); out.fxFirst_plainAfterFxDisposed = read();
      rt.disposeRenderer(renderer);
    }
    return out;
  },

  /** whenIdle must reject on time, on dispose, and on things it cannot watch; never hang. */
  async whenIdle() {
    const timed = async (p, guard) => {
      const t0 = performance.now();
      try { const v = await Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('HUNG')), guard))]); return { ok: true, v, ms: Math.round(performance.now() - t0) }; } catch (e) { return { ok: false, err: msg(e), ms: Math.round(performance.now() - t0) }; }
    };
    const out = {};
    const mk = async () => rt.createRenderer({ canvas: mkCanvas(), pixelRatio: 1 });
    {
      const r = await mk(); rt.registerBusy(r, () => true, 'forever');
      out.busyTimeout = await timed(rt.whenIdle(r, { timeout: 400 }), 3000);
      rt.disposeRenderer(r);
    }
    {
      const r = await mk(); rt.registerBusy(r, () => true, 'forever');
      const real = window.requestAnimationFrame; window.requestAnimationFrame = () => 0;   // a hidden tab: no animation frames
      out.noFrames = await timed(rt.whenIdle(r, { timeout: 300 }), 3000);
      window.requestAnimationFrame = real; rt.disposeRenderer(r);
    }
    {
      const r = await mk(); rt.registerBusy(r, () => true, 'forever');
      const p = timed(rt.whenIdle(r, { timeout: 20000 }), 4000);
      await new Promise((res) => setTimeout(res, 60));
      rt.disposeRenderer(r);
      out.disposedWhileWaiting = await p;
      out.alreadyDisposed = await timed(rt.whenIdle(r, { timeout: 20000 }), 4000);
    }
    {
      const raw = new THREE.WebGLRenderer({ canvas: mkCanvas() });
      out.untrackedRenderer = await timed(rt.whenIdle(raw, { timeout: 300 }), 2000);
      raw.dispose();
      out.emptyObject = await timed(rt.whenIdle({}, { timeout: 300 }), 2000);
    }
    return out;
  },

  /** The README recipe must give the model a shadow: pixels differ with and without shadowCasters. */
  async shadowCasters() {
    const shots = {};
    for (const casters of [false, true]) {
      const h = await setup({ casters, clearColor: 0xa0a8b4, view: 'top' });
      await rt.whenIdle(h.renderer, { timeout: 15000 });
      await raf(2);
      shots[casters] = snap(h.canvas);
      h.dispose();
    }
    const d = diff(shots[false], shots[true]);
    // darker pixels with casters (a shadow on the ground, shading on the model's receiving faces)
    let darker = 0;
    for (let i = 0; i < shots[true].data.length; i += 4) if (shots[true].data[i] + 8 < shots[false].data[i]) darker++;
    return { ...d, darker };
  },

  /** Two live rigs on one scene; two rigs sharing a renderer; what dispose leaves behind. */
  async rigOwnership() {
    const out = {};
    const canvas = mkCanvas();
    const renderer = await rt.createRenderer({ canvas, pixelRatio: 1, toneMapping: THREE.ACESFilmicToneMapping, exposure: 1.3 });
    const s1 = new THREE.Scene(), s2 = new THREE.Scene();
    for (const s of [s1, s2]) s.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
    const a = rt.createLightingRig('studio', { renderer, scene: s1 });
    a.apply();
    try { const b = rt.createLightingRig('exterior_day', { renderer, scene: s1 }); b.apply(); out.sameSceneThrew = false; out.sameSceneState = { env: !!s1.environment, shadows: renderer.shadowMap.enabled, aInfo: a.info() }; b.dispose(); }
    catch (e) { out.sameSceneThrew = true; out.sameSceneMessage = msg(e); }
    const c = rt.createLightingRig('exterior_day', { renderer, scene: s2 });
    c.apply();
    a.dispose();
    out.afterFirstDisposed = { env2: !!s2.environment, shadows: renderer.shadowMap.enabled, cInfo: c.info(), env1: s1.environment };
    c.dispose();
    out.afterAllDisposed = { toneMapping: renderer.toneMapping, exposure: renderer.toneMappingExposure, shadows: renderer.shadowMap.enabled, env2: s2.environment };
    out.expectedToneMapping = THREE.ACESFilmicToneMapping;
    rt.disposeRenderer(renderer);
    return out;
  },

  /** Determinism: a hash of the PostFX + AO picture, and the noise textures' UUIDs. */
  async determinism() {
    const h = await setup({ postfx: true, ao: true, deterministic: true, casters: true });
    h.fx.setAO({ strength: 1.5, radius: 1.5 });
    h.redraw();
    await rt.whenIdle(h.renderer, { timeout: 15000 });
    await raf(3);
    const img = snap(h.canvas);
    const f2 = rt.createPostFX({ renderer: h.renderer, scene: h.scene, camera: h.camera, deterministic: true });
    const out = { hash: hash(img), uuids: [h.fx.aoPass.pdNoiseTexture.uuid, f2.aoPass.pdNoiseTexture.uuid], mathRandomNative: Math.random.toString().includes('native code') };
    f2.dispose(); h.dispose();
    return out;
  },

  /** frameObject on a long asset: how much of the frame it fills. */
  frameLong() {
    const box = new THREE.Box3(new THREE.Vector3(-5, 0, -0.5), new THREE.Vector3(5, 1, 0.5));
    const out = {};
    for (const fit of ['box', 'sphere']) {
      const cam = new THREE.PerspectiveCamera(45, 16 / 9);
      rt.frameObject(cam, box, { view: 'front', fit });
      cam.updateMatrixWorld();
      let mx = 0, my = 0;
      for (const x of [-5, 5]) for (const y of [0, 1]) for (const z of [-0.5, 0.5]) { const v = new THREE.Vector3(x, y, z).project(cam); mx = Math.max(mx, Math.abs(v.x)); my = Math.max(my, Math.abs(v.y)); }
      out[fit] = { x: +mx.toFixed(3), y: +my.toFixed(3) };
    }
    return out;
  },

  /** loadAsset: signal, renderer disposed in flight, anisotropy. */
  async loadAsset() {
    const out = {};
    const r = await rt.createRenderer({ canvas: mkCanvas(), pixelRatio: 1 });
    const ac = new AbortController();
    const p = rt.loadAsset('/__box.glb', { renderer: r, signal: ac.signal }); ac.abort();
    out.abortInFlight = await p.then(() => 'resolved', (e) => e?.name || msg(e));
    out.abortBefore = await rt.loadAsset('/__box.glb', { signal: AbortSignal.abort() }).then(() => 'resolved', (e) => e?.name || msg(e));
    const geo0 = r.info.memory.geometries;
    const p2 = rt.loadAsset('/__box.glb', { renderer: r });
    rt.disposeRenderer(r);
    out.disposedInFlight = await p2.then((a) => { a.dispose(); return 'resolved'; }, (e) => msg(e));
    out.geometriesAfter = r.info.memory.geometries - geo0;
    const r2 = await rt.createRenderer({ canvas: mkCanvas(), pixelRatio: 1 });
    for (const [name, url] of [['linear', '/__linear.glb'], ['nearest', '/__nearest.glb']]) {
      const a = await rt.loadAsset(url, { renderer: r2 });
      let aniso = null, filter = null;
      a.scene.traverse((o) => { if (o.isMesh && o.material.map) { aniso = o.material.map.anisotropy; filter = [o.material.map.magFilter, o.material.map.minFilter]; } });
      out[name] = { aniso, filter, maxAniso: r2.capabilities.getMaxAnisotropy() };
      a.dispose();
    }
    rt.disposeRenderer(r2);
    return out;
  },

  /**
   * Wind (src/wind.js, E4): instanced plants with a _wind attribute sway, a mesh without it is left alone, the patched
   * shader compiles (standard material through onBeforeCompile, or a node material through TSL), dispose restores.
   * url: a plant glb exported with wind:true (loaded through loadAsset) instead of the in-page cylinders.
   */
  async wind({ nodes = false, url = null, instanced = true, early = false } = {}) {
    const { applyWind } = await import('../../src/wind.js');
    const canvas = mkCanvas();
    const renderer = await rt.createRenderer({ canvas, nodes, preserveDrawingBuffer: true, pixelRatio: 1, antialias: false });
    renderer.setSize(W, H, false);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x445544, 2.5));
    const camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 200);
    let geo, asset = null;
    if (url) {
      asset = await rt.loadAsset(url, { renderer });
      scene.add(asset.scene);
      rt.frameObject(camera, asset.scene, { view: 'front' });
      asset.scene.traverse((o) => { if (!geo && o.isMesh && o.geometry.attributes._wind) geo = o.geometry; });
    } else {
      camera.position.set(0, 2, 9); camera.lookAt(0, 1.5, 0);
      geo = new THREE.CylinderGeometry(0.15, 0.3, 3, 8, 6); geo.translate(0, 1.5, 0);
      const pos = geo.attributes.position, w = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) { w[i * 2] = pos.getY(i) / 3; w[i * 2 + 1] = 1; }
      geo.setAttribute('_wind', new THREE.BufferAttribute(w, 2));
      let mat;
      if (nodes) { const { MeshStandardNodeMaterial } = await import('three/webgpu'); mat = new MeshStandardNodeMaterial(); mat.color.set(0x55aa55); }
      else mat = new THREE.MeshStandardMaterial({ color: 0x55aa55 });
      const inst = instanced ? new THREE.InstancedMesh(geo, mat, 5) : new THREE.Mesh(geo, mat);
      const m = new THREE.Matrix4();
      if (instanced) for (let k = 0; k < 5; k++) { m.makeRotationY(k * 1.1).setPosition((k - 2) * 1.5, 0, 0); inst.setMatrixAt(k, m); }
      const plain = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x8888aa }));
      plain.position.set(0, 0.5, -2); plain.name = 'plain';
      scene.add(inst, plain);
    }
    // pixels read straight from the drawing buffer after each render (a 2D copy of the canvas can lag a frame)
    const gl = renderer.getContext();
    const snapGL = () => { const data = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, data); return { data, width: W, height: H }; };
    // a changed program compiles in parallel (KHR_parallel_shader_compile): draw a few frames before reading pixels
    const settle = async () => { await renderer.compileAsync(scene, camera); for (let k = 0; k < 3; k++) { renderer.render(scene, camera); await raf(1); } };
    // early: wind before the first frame (a game that applies it right after loading); else after a first picture
    let a = null;
    if (!early) { await settle(); renderer.render(scene, camera); a = snapGL(); }
    const wind = applyWind(scene, { strength: 0.6, flutter: 0.05, ...(nodes ? { tsl: await import('three/tsl') } : {}) });
    wind.update(0); await settle(); renderer.render(scene, camera); const b = snapGL();
    // a game's loop: one clock time per frame; the pictures must change over the frames
    const seen = new Set();
    let c = b;
    for (let k = 1; k <= 12; k++) { wind.update(k * 0.3); renderer.render(scene, camera); await raf(1); renderer.render(scene, camera); c = snapGL(); seen.add(hash(c)); }
    let wm = null; scene.traverse((o) => { if (!wm && o.isMesh && o.geometry.attributes._winddir) wm = o; });
    const attr = wm?.geometry.attributes._winddir;
    const plain = scene.getObjectByName('plain');
    const out = { lost: gl.isContextLost(), hasWind: !!geo, meshes: wind.meshes, materials: wind.materials, winddir: attr ? { count: attr.count, instanced: !!attr.isInstancedBufferAttribute, itemSize: attr.itemSize } : null, plainUntouched: plain ? !plain.geometry.attributes._winddir : true, moved: { ...diff(b, c), frames: seen.size } };
    wind.dispose(); await settle(); renderer.render(scene, camera); const d = snapGL();
    out.patched = diff(a ?? d, b); out.restored = a ? diff(a, d) : { max: 0, n: 0 }; out.attrRemoved = !!wm && !wm.geometry.attributes._winddir && wm.geometry.attributes._wind !== undefined;
    asset?.dispose();
    rt.disposeRenderer(renderer); canvas.remove();
    return out;
  },

  /**
   * Wind shadows, bounds and a second applyWind (E4 review): a tall plant casts a shadow on a ground the camera sees
   * without the plant (its shadow must move between two clock times); a plant just right of the view sways into it
   * (frustum culling must keep it: grown bounds); applyWind twice on one scene compiles without errors.
   */
  async windShadow() {
    const { applyWind } = await import('../../src/wind.js');
    const canvas = mkCanvas();
    const renderer = await rt.createRenderer({ canvas, preserveDrawingBuffer: true, pixelRatio: 1, antialias: false });
    renderer.setSize(W, H, false);
    renderer.shadowMap.enabled = true;
    const gl = renderer.getContext();
    const snapGL = () => { const data = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, data); return { data, width: W, height: H }; };
    const plantGeo = (h) => {
      const g = new THREE.BoxGeometry(0.4, h, 0.4, 1, 8, 1); g.translate(0, h / 2, 0);
      const pos = g.attributes.position, w = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) { w[i * 2] = pos.getY(i) / h; w[i * 2 + 1] = 0; }
      g.setAttribute('_wind', new THREE.BufferAttribute(w, 2));
      return g;
    };
    const out = {};
    // 1) shadow: the sun low from +z throws the plant's shadow onto the ground in front of it; the camera looks down at
    // that ground only (the plant itself is behind the camera's view)
    {
      const scene = new THREE.Scene();
      scene.add(new THREE.AmbientLight(0xffffff, 0.6));
      const sun = new THREE.DirectionalLight(0xffffff, 2.5);
      sun.position.set(0, 6, -8); sun.target.position.set(0, 0, 4); sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024); Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 0.5, far: 40 });
      scene.add(sun, sun.target);
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0xdddddd }));
      ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
      const plant = new THREE.Mesh(plantGeo(4), new THREE.MeshStandardMaterial({ color: 0x55aa55 }));
      plant.castShadow = true; scene.add(plant);
      const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 100);
      camera.position.set(0, 7, 6); camera.lookAt(0, 0, 5);   // the ground at z 2..9: the shadow, not the plant
      const wind = applyWind(scene, { strength: 1.5, flutter: 0, direction: [1, 0, 0] });
      const frame = async (t) => { wind.update(t); await renderer.compileAsync(scene, camera); for (let k = 0; k < 3; k++) { renderer.render(scene, camera); await raf(1); } renderer.render(scene, camera); return snapGL(); };
      // phase w of this plant is fixed: two times half a period apart move the top by about 2 x 0.3 x 1.5 m
      const a = await frame(0), b = await frame(Math.PI / 1.3);
      const dark = (img) => { let n = 0; for (let i = 0; i < img.data.length; i += 4) if (img.data[i] < 150) n++; return n; };
      out.shadow = { moved: diff(a, b), darkA: dark(a), darkB: dark(b) };
      wind.dispose();
      out.shadow.restored = plant.customDepthMaterial === undefined;
      ground.geometry.dispose();
    }
    // 2) culling: the plant stands just right of the view; the wind blows it left into the picture
    {
      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xffffff, 0x445544, 2.5));
      const camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 100);
      camera.position.set(0, 3, 10); camera.lookAt(0, 3, 0);
      const halfW = Math.tan((20 * Math.PI) / 180) * 10 * (W / H);
      const plant = new THREE.Mesh(plantGeo(6), new THREE.MeshStandardMaterial({ color: 0x55aa55 }));
      plant.position.set(halfW + 4, 0, 0);   // its own bounding sphere (radius about 3 m) lies wholly right of the view
      scene.add(plant);
      const count = (img) => { let n = 0; for (let i = 0; i < img.data.length; i += 4) if (img.data[i + 1] > 60 && img.data[i + 1] > img.data[i] + 20) n++; return n; };   // green plant pixels on the dark clear colour
      const wind = applyWind(scene, { strength: 6, flutter: 0, direction: [-1, 0, 0] });
      // find the time of the largest sway for this plant's phase
      const w = plant.geometry.attributes._winddir.getW(0);
      let best = 0, bt = 0;
      for (let t = 0; t < 7; t += 0.05) { const T = t * 1.3 + w, s = 0.55 + 0.3 * Math.sin(T) + 0.15 * Math.sin(T * 2.37 + 1.3); if (s > best) { best = s; bt = t; } }   // speed 1.3 (the default)
      wind.update(bt); await renderer.compileAsync(scene, camera); for (let k = 0; k < 3; k++) { renderer.render(scene, camera); await raf(1); }
      renderer.render(scene, camera);
      const seen = count(snapGL());
      plant.geometry.computeBoundingSphere(); // what a scene without grown bounds would cull by (the original sphere)
      const s0 = plant.geometry.boundingSphere.clone().applyMatrix4(plant.matrixWorld);
      const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      out.cull = { seen, sway: best * 6, originalSphereInView: frustum.intersectsSphere(s0) };
      wind.dispose();
    }
    // 3) applyWind twice on one scene: no shader error, it still moves
    {
      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xffffff, 0x445544, 2.5));
      const camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 100);
      camera.position.set(0, 2, 9); camera.lookAt(0, 1.5, 0);
      scene.add(new THREE.Mesh(plantGeo(3), new THREE.MeshStandardMaterial({ color: 0x55aa55 })));
      const w1 = applyWind(scene, { strength: 0.6 });
      renderer.render(scene, camera);
      const w2 = applyWind(scene, { strength: 0.8 });
      w2.update(0); await renderer.compileAsync(scene, camera); for (let k = 0; k < 3; k++) { renderer.render(scene, camera); await raf(1); }
      renderer.render(scene, camera); const a = snapGL();
      w2.update(2.4); renderer.render(scene, camera); await raf(1); renderer.render(scene, camera); const b = snapGL();
      out.twice = { moved: diff(a, b) };
      w1.dispose(); w2.dispose();
    }
    out.lost = gl.isContextLost();
    rt.disposeRenderer(renderer); canvas.remove();
    return out;
  },

  /**
   * Water (src/water.js, E3): a round pool (radial _water, a sandy floor under it) at each tier with a fixed clock.
   * variant: plain | instanced (an InstancedMesh) | envBefore / envAfter (an E6 environment applied before / after applyWater).
   * Returns shader error counts, pixel differences between tiers and times, and whether dispose gives the plain picture back.
   * png: also returns a data URL per tier (for a look); w, h: the size.
   */
  async water({ variant = 'plain', png = false, w = 320, h = 240, tiers = ['low', 'medium', 'high'] } = {}) {
    const { applyWater } = await import('../../src/water.js');
    const { createEnvironment } = await import('@rusticstack/agent-art-three/environment');
    document.querySelectorAll('canvas').forEach((c) => c.remove());
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h; document.body.prepend(canvas);
    const renderer = await rt.createRenderer({ canvas, preserveDrawingBuffer: true, pixelRatio: 1, antialias: false });
    let shaderErrors = 0;
    renderer.debug.onShaderError = () => { shaderErrors++; };
    renderer.setSize(w, h, false);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xbcd4e6);
    const camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 200);
    camera.position.set(0, 3.4, 7.5); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
    scene.add(new THREE.HemisphereLight(0xdfeeff, 0x6f7f55, 1.6));
    const sun = new THREE.DirectionalLight(0xfff0d8, 2.6); sun.position.set(-3, 4.5, -5); scene.add(sun);
    const floor = new THREE.Mesh(new THREE.BoxGeometry(18, 0.4, 18), new THREE.MeshStandardMaterial({ color: 0xcdb98a, roughness: 0.9 }));
    floor.position.y = -0.7; scene.add(floor);
    const grass = new THREE.Mesh(new THREE.BoxGeometry(18, 0.2, 5), new THREE.MeshStandardMaterial({ color: 0x6f9a4f, roughness: 0.9 }));
    grass.position.set(0, -0.45, -6.5); scene.add(grass);
    // the pool: _water 1 at the middle, 0 at the rim (a fan: linear along each radius)
    const geo = new THREE.CircleGeometry(3.4, 64); geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position, depth = new Float32Array(p.count);
    for (let i = 0; i < p.count; i++) depth[i] = Math.max(0, 1 - Math.hypot(p.getX(i), p.getZ(i)) / 3.4);
    geo.setAttribute('_water', new THREE.BufferAttribute(depth, 1));
    const mat = new THREE.MeshStandardMaterial({ color: 0x2f8fb8, roughness: 0.12, metalness: 0, transparent: true, opacity: 0.72, depthWrite: false });
    mat.userData.water = true; mat.userData.opacity = 0.72;
    let pool;
    if (variant === 'instanced') { pool = new THREE.InstancedMesh(geo, mat, 1); pool.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0.4, 0, 0)); }
    else pool = new THREE.Mesh(geo, mat);
    pool.renderOrder = 1;
    scene.add(pool);
    const env = variant.startsWith('env') ? createEnvironment({ preset: 'noon', shadow: { on: false }, cloud_sea: { on: false } }, { tier: 'medium' }) : null;
    if (variant === 'envBefore') env.apply(scene, renderer, camera);
    const gl = renderer.getContext();
    const snapGL = () => { const data = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data); return { data, width: w, height: h }; };
    const settle = async () => { await renderer.compileAsync(scene, camera); for (let k = 0; k < 3; k++) { renderer.render(scene, camera); await raf(1); } renderer.render(scene, camera); };
    const url = () => canvas.toDataURL('image/png');
    const out = { variant, tiers: {}, png: {} };
    await settle(); const plain = snapGL();
    const frames = {};
    for (const tier of tiers) {
      const water = applyWater(scene, { tier, ...(env ? { environment: env } : {}) });
      if (variant === 'envAfter' && tier === tiers[0]) env.apply(scene, renderer, camera);
      water.update(2.0); await settle(); frames[tier] = snapGL();
      if (png) out.png[tier] = url();
      const again = (water.update(2.0), renderer.render(scene, camera), snapGL());
      out.tiers[tier] = { meshes: water.meshes, materials: water.materials, repeat: diff(frames[tier], again), vsPlain: diff(plain, frames[tier]) };
      if (tier === 'medium' || tiers.length === 1) {
        water.update(5.0); renderer.render(scene, camera); const later = snapGL();
        water.update(2.0); renderer.render(scene, camera); const back = snapGL();
        out.tiers[tier].moved = diff(frames[tier], later); out.tiers[tier].backAtSameTime = diff(frames[tier], back);
      }
      if (tier === 'high' && png) { water.update(7.0); renderer.render(scene, camera); out.png.highLater = url(); }
      water.dispose();
      if (variant !== 'envAfter') { await settle(); out.tiers[tier].restored = diff(plain, snapGL()); }
    }
    out.lowVsMedium = tiers.length > 2 ? diff(frames.low, frames.medium) : null;
    out.mediumVsHigh = tiers.length > 2 ? diff(frames.medium, frames.high) : null;
    if (png) out.png.plain = (await settle(), url());
    out.shaderErrors = shaderErrors;
    out.lost = gl.isContextLost();
    env?.dispose();
    rt.disposeRenderer(renderer); canvas.remove();
    return out;
  },
};
