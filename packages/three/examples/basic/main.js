// @ts-check
// The smallest consumer of @rusticstack/agent-art-three: load a glb from ?glb=, light it with a named rig, frame it,
// draw it on demand. No Svelte, no web/ code, no Node APIs: a canvas and WebGL. It doubles as the smoke test for
// "usable outside the web UI" (packages/three/scripts/smoke.mjs loads it in a headless browser).
import { Box3, PerspectiveCamera, Scene } from 'three';
import {
  createLightingRig, createRenderer, frameObject, loadAsset, markFrame, onContextRestored, registerBusy, whenIdle,
} from '@rusticstack/agent-art-three';

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('view'));
const status = /** @type {HTMLElement} */ (document.getElementById('status'));
const q = new URLSearchParams(location.search);
const url = q.get('glb');
const rigName = /** @type {'studio' | 'exterior_day' | 'interior'} */ (q.get('rig') || 'studio');
const view = /** @type {import('@rusticstack/agent-art-three').FrameView} */ (q.get('view') || 'iso');

async function main() {
  if (!url) { status.textContent = 'add ?glb=/path/to/model.glb to the address'; document.body.dataset.state = 'idle'; return; }
  const renderer = await createRenderer({ canvas, antialias: true, nodes: q.get('nodes') === '1' });
  const scene = new Scene();
  const camera = new PerspectiveCamera(45, 1, 0.01, 1000);

  const asset = await loadAsset(url, { renderer });
  scene.add(asset.scene);
  const rig = createLightingRig(rigName, { renderer, scene, shadowCasters: asset.scene });   // the asset casts (and receives) the key light's shadow
  rig.update(new Box3().setFromObject(asset.scene));
  rig.apply();

  const size = () => {
    const w = canvas.clientWidth || 640, h = canvas.clientHeight || 480;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    frameObject(camera, asset.scene, { view });
    dirty = true;
  };
  // Render on demand; the runtime's idle signal (whenIdle) needs to know a frame is still owed.
  let dirty = true;
  registerBusy(renderer, () => dirty, 'example');
  const draw = () => {
    if (dirty) { dirty = false; renderer.render(scene, camera); markFrame(renderer); }
    requestAnimationFrame(draw);
  };
  // After a WebGL context restore the runtime already dropped the rig's GPU resources; rebuild them and redraw.
  onContextRestored(renderer, () => { rig.apply(); dirty = true; });
  addEventListener('resize', size);
  size();
  draw();

  const { frames } = await whenIdle(renderer);
  const { meta } = asset;
  status.textContent = `${meta.class ?? 'asset'} · ${meta.style ?? 'style unknown'} · rig ${rigName} · ${frames} frame(s)`;
  document.body.dataset.state = 'ready';
  /** @type {any} */ (window).example = { renderer, scene, camera, asset, rig };
}

main().catch((e) => {
  status.textContent = `failed: ${e?.message || e}`;
  document.body.dataset.state = 'error';
  console.error(e);
});
