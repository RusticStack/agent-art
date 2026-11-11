// S2 test page. URL: index.html?mode=A|Agl|B|C&scene=box|perf|gltf&post=0|1&size=512
//   A   = WebGPURenderer (WebGPU if available, else its WebGL 2 backend) + TSL materials
//   Agl = WebGPURenderer with forceWebGL:true + TSL materials
//   B   = WebGLRenderer + MeshStandardMaterial patched with onBeforeCompile
//   C   = WebGLRenderer + WebGLNodesHandler + the same TSL materials as A
// Results are written to window.__s2 for the Playwright runner (run.mjs).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { textures, bevelBox, decalQuad, baseScene } from './common.js';

const q = new URLSearchParams(location.search);
const mode = q.get('mode') || 'B', sceneKind = q.get('scene') || 'box', post = q.get('post') === '1';
const size = +(q.get('size') || 512), frames = +(q.get('frames') || 60);
const out = (window.__s2 = { mode, scene: sceneKind, post, done: false, errors: [], warnings: [] });
const t0 = performance.now();
const origWarn = console.warn, origErr = console.error;
console.warn = (...a) => { out.warnings.push(a.map(String).join(' ').slice(0, 300)); origWarn(...a); };
console.error = (...a) => { out.errors.push(a.map(String).join(' ').slice(0, 300)); origErr(...a); };
window.addEventListener('error', (e) => out.errors.push(String(e.message)));

async function main() {
  const T = textures();
  const tsl = mode !== 'B';
  const mats = tsl ? await import('./lb-tsl.js') : await import('./lb-glsl.js');
  let renderer, sync, info, render;

  if (mode === 'A' || mode === 'Agl') {
    const { WebGPURenderer } = await import('three/webgpu');
    // diagnostics: repeat what WebGPUBackend.init does, to see why a fallback happens
    if (mode === 'A') {
      const d = (out.webgpuDiag = {});
      try {
        const a = await navigator.gpu?.requestAdapter({ featureLevel: 'compatibility' });
        d.adapter = a ? (a.info?.vendor + ' ' + a.info?.architecture) : String(a);
        if (a) {
          const feats = [...a.features]; d.features = feats.length;
          try { const dev = await a.requestDevice({ requiredFeatures: feats }); d.device = 'ok'; dev.destroy(); } catch (e) { d.device = 'error: ' + e.message; }
        }
        const cv = document.createElement('canvas'); d.context = cv.getContext('webgpu') ? 'ok' : 'null';
      } catch (e) { d.error = String(e.message); }
    }
    renderer = new WebGPURenderer({ antialias: true, forceWebGL: mode === 'Agl' });
    await renderer.init();
    const be = renderer.backend;
    if (be.isWebGPUBackend) {
      const ai = be.device?.adapterInfo || be.adapter?.info || {};
      info = { backend: 'WebGPU', adapter: [ai.vendor, ai.architecture, ai.device, ai.description].filter(Boolean).join(' | ') || '(adapter info empty)', features: be.device ? [...be.device.features].length : null, compatibilityMode: be.compatibilityMode, isFallbackAdapter: ai.isFallbackAdapter ?? be.adapter?.isFallbackAdapter ?? null };
      sync = () => be.device.queue.onSubmittedWorkDone();
    } else {
      const gl = be.gl, ext = gl.getExtension('WEBGL_debug_renderer_info');
      info = { backend: 'WebGL2 (WebGPURenderer fallback)', adapter: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) };
      const px = new Uint8Array(4);
      sync = async () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    }
  } else {
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    if (mode === 'C') {
      const { WebGLNodesHandler } = await import('three/addons/tsl/WebGLNodesHandler.js');
      const handler = new WebGLNodesHandler();
      // Found in S2: the handler bakes renderer.toneMapping + outputColorSpace into every node material, even
      // when WebGLRenderer renders into a render target (EffectComposer), so OutputPass applies them a second
      // time. Workaround (cfix=1, default): with a composer, node materials output linear like built-in ones.
      if (post && q.get('cfix') !== '0') handler.getOutputCallback = (o) => o;
      renderer.setNodesHandler(handler);
    }
    const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
    info = { backend: mode === 'C' ? 'WebGL2 (WebGLRenderer + WebGLNodesHandler)' : 'WebGL2 (WebGLRenderer)', adapter: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) };
    const px = new Uint8Array(4);
    sync = async () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  }
  out.info = info;
  renderer.domElement.addEventListener('webglcontextlost', () => { out.contextLost = (out.contextLost || 0) + 1; });
  renderer.setPixelRatio(1);
  renderer.setSize(size, size);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.getElementById('view').appendChild(renderer.domElement);

  const { scene, camera } = baseScene();
  camera.aspect = 1; camera.updateProjectionMatrix();

  // environment: same RoomEnvironment PMREM, built by the renderer's own generator
  const Gen = mode === 'A' || mode === 'Agl' ? (await import('three/webgpu')).PMREMGenerator : THREE.PMREMGenerator;
  const pm = new Gen(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.6;

  let tris = 0;
  if (sceneKind === 'gltf') {
    const url = q.get('glb') || './out/fighter.glb';
    const gltf = await new GLTFLoader().loadAsync(url);
    const root = gltf.scene;
    let upgraded = 0, kept = 0;
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = true;
      tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
      const up = (m) => {
        if (!m.isMeshStandardMaterial || m.transparent) { kept++; return m; }
        upgraded++;
        return tsl ? mats.upgradeStandard(m, T) : mats.upgradeStandard(m, T);
      };
      o.material = Array.isArray(o.material) ? o.material.map(up) : up(o.material);
    });
    out.upgraded = upgraded; out.kept = kept;
    const box = new THREE.Box3().setFromObject(root), c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3()).length();
    root.position.sub(c).multiplyScalar(1);
    root.scale.setScalar(4.2 / s); root.position.multiplyScalar(4.2 / s); root.position.y += 0.1;
    root.rotation.y = 0.6;
    scene.add(root);
  } else {
    const seg = sceneKind === 'perf' ? 128 : 40;
    const geo = bevelBox(seg);
    const box = new THREE.Mesh(geo, mats.layerBlendMaterial(T, { tileA: [2, 2], tileB: [3, 3] }));
    box.castShadow = box.receiveShadow = true;
    box.rotation.y = -0.35;
    scene.add(box);
    tris += geo.index.count / 3;
    if (sceneKind === 'shadow') {
      // shadow-receive check: a standard-material sphere casts onto the custom material's top face
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.28, 32, 16), new THREE.MeshStandardMaterial({ color: 0xc04030, roughness: 0.5 }));
      ball.position.set(0.25, 1.75, 0.1); ball.castShadow = true; scene.add(ball);
    }
    if (tsl && (sceneKind === 'box' || sceneKind === 'shadow')) {
      const d = new THREE.Mesh(decalQuad(), mats.decalMaterial(T, { tileA: [2, 2], tileB: [3, 3] }));
      box.add(d); tris += 2;
      out.decal = true;
    }
  }
  out.triangles = tris + 2;

  // render path: plain, or post-processing (GTAO + output) the way each renderer family does it
  render = () => renderer.render(scene, camera);
  if (post) {
    if (mode === 'B' || mode === 'C') {
      const [{ EffectComposer }, { RenderPass }, { GTAOPass }, { OutputPass }] = await Promise.all([
        import('three/addons/postprocessing/EffectComposer.js'), import('three/addons/postprocessing/RenderPass.js'),
        import('three/addons/postprocessing/GTAOPass.js'), import('three/addons/postprocessing/OutputPass.js')]);
      const composer = new EffectComposer(renderer);
      composer.setPixelRatio(1); composer.setSize(size, size);
      composer.addPass(new RenderPass(scene, camera));
      const ao = new GTAOPass(scene, camera, size, size); ao.blendIntensity = 1; composer.addPass(ao);
      composer.addPass(new OutputPass());
      render = () => composer.render();
    } else {
      const W = await import('three/webgpu');
      const { pass, mrt, normalView, output, screenUV, builtinAOContext } = await import('three/tsl');
      const { ao } = await import('three/addons/tsl/display/GTAONode.js');
      const pipe = new W.RenderPipeline(renderer);
      const pre = pass(scene, camera); pre.setMRT(mrt({ output: normalView }));
      const aoPass = ao(pre.getTextureNode('depth'), pre.getTextureNode(), camera);
      const scenePass = pass(scene, camera);
      scenePass.contextNode = builtinAOContext(aoPass.getTextureNode().sample(screenUV).r);
      pipe.outputNode = scenePass;
      render = () => pipe.render();
      void output;
    }
  }

  // first frame
  const tPre = performance.now();
  render(); await sync();
  const tFirst = performance.now();
  out.timing = { moduleStartMs: +t0.toFixed(1), setupMs: +(tPre - t0).toFixed(1), firstFrameMs: +(tFirst - tPre).toFixed(1), toFirstFrameMs: +tFirst.toFixed(1) };

  // steady-state frame time (CPU submit + GPU completion per frame, synchronised each frame)
  for (let i = 0; i < 5; i++) { render(); await sync(); }
  const times = [];
  for (let i = 0; i < frames; i++) { const a = performance.now(); render(); await sync(); times.push(performance.now() - a); }
  times.sort((x, y) => x - y);
  { const a = performance.now(); for (let i = 0; i < frames; i++) render(); await sync(); out.throughputMs = +((performance.now() - a) / frames).toFixed(2); }
  out.frame = { median: +times[times.length >> 1].toFixed(2), p90: +times[Math.floor(times.length * 0.9)].toFixed(2), min: +times[0].toFixed(2) };
  render(); await sync();
  out.calls = renderer.info?.render?.drawCalls ?? renderer.info?.render?.calls ?? null;
  // in-page capture: can the canvas be read back after the frame?
  // (drawImage in the same task as the render: a WebGPU canvas texture is only valid until it is presented)
  try {
    render();
    const c2 = document.createElement('canvas'); c2.width = c2.height = 64;
    const ctx = c2.getContext('2d'); ctx.drawImage(renderer.domElement, 0, 0, 64, 64);
    const d = ctx.getImageData(0, 0, 64, 64).data; let lit = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 30) lit++;
    out.inPageCapture = { litPixelsOf4096: lit };
  } catch (e) { out.inPageCapture = 'error: ' + e.message; }
  out.done = true;
}
main().catch((e) => { out.errors.push('FATAL ' + (e && e.stack ? e.stack : e)); out.done = true; out.failed = true; });
