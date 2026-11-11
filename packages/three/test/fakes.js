// Test-only fakes for the package tests: a WebGL-less renderer and fake GPU-bound three addons. The tests that use
// them mock `three` and the addon modules with the vi.mock block shown in lighting.test.js. Used from vi.mock
// factories, so this file must not import `three` statically (the mock would import itself): the real module
// comes from vi.importActual.
import { vi } from 'vitest';

/** @type {typeof import('three')} */
export const THREE = await vi.importActual('three');

export class FakeRenderer {
  /** @type {FakeRenderer} */ static last;
  domElement = document.createElement('canvas');
  outputColorSpace = '';
  toneMapping = THREE.NoToneMapping;
  toneMappingExposure = 1;
  autoClear = true;
  shadowMap = { enabled: false, type: THREE.PCFShadowMap, needsUpdate: false };
  capabilities = { maxTextureSize: 16384, getMaxAnisotropy: () => 16 };
  info = { memory: { geometries: 0, textures: 0 }, programs: [] };
  clear = { color: 0, alpha: 1 };
  render = vi.fn();
  dispose = vi.fn();
  forceContextLoss = vi.fn();
  forceContextRestore = vi.fn();
  setPixelRatio = vi.fn();
  setNodesHandler = vi.fn();
  setClearColor = vi.fn((/** @type {any} */ c, a = 1) => { this.clear = { color: new THREE.Color(c).getHex(), alpha: a }; });
  getClearColor = (/** @type {import('three').Color} */ t) => t.setHex(this.clear.color);
  getClearAlpha = () => this.clear.alpha;
  getSize = (/** @type {import('three').Vector2} */ t) => t.set(512, 512);
  getPixelRatio = () => 1;
  setSize = vi.fn();
  /** The bound render target (null = the canvas). @type {unknown} */ target = null;
  getRenderTarget = () => this.target;
  setRenderTarget = vi.fn((/** @type {unknown} */ t) => { this.target = t; });
  /** @param {any} [opts] */
  constructor(opts = {}) { this.opts = opts; FakeRenderer.last = this; }
}

export const made = {
  /** @type {FakePMREM[]} */ pmrem: [], /** @type {FakeRoom[]} */ rooms: [], /** @type {import('three').WebGLRenderTarget[]} */ envTargets: [],
  /** @type {FakeComposer[]} */ composers: [], /** @type {FakePass[]} */ renderPasses: [], /** @type {FakeGTAO[]} */ gtao: [], /** @type {FakePass[]} */ output: [],
  reset() { for (const k of ['pmrem', 'rooms', 'envTargets', 'composers', 'renderPasses', 'gtao', 'output']) /** @type {any} */ (made)[k].length = 0; },
};
export class FakePMREM {
  dispose = vi.fn();
  constructor() { made.pmrem.push(this); }
  fromScene() { const rt = new THREE.WebGLRenderTarget(4, 4); vi.spyOn(rt, 'dispose'); made.envTargets.push(rt); return rt; }
}
export class FakeRoom extends THREE.Scene { disposeSpy = vi.fn(); constructor() { super(); made.rooms.push(this); } dispose() { this.disposeSpy(); } }
export class FakePass { enabled = true; dispose = vi.fn(); constructor() { made.renderPasses.push(this); } }
export class FakeOutputPass { enabled = true; dispose = vi.fn(); constructor() { made.output.push(/** @type {any} */ (this)); } }
export class FakeGTAO {
  static OUTPUT = { Off: -1, Default: 0, Diffuse: 1, Depth: 2, Normal: 3, AO: 4, Denoise: 5 };
  enabled = true; output = -1; blendIntensity = 1;
  /** Math.random values the constructor saw, to show what deterministic mode swapped in. */
  randoms = [Math.random(), Math.random()];
  /** What GTAOPass builds in its constructor: the denoise noise texture and the material that samples it. */
  pdNoiseTexture = (() => { const t = new THREE.DataTexture(new Uint8Array(4), 1, 1); vi.spyOn(t, 'dispose'); return t; })();
  pdMaterial = { uniforms: { tNoise: { value: this.pdNoiseTexture } } };
  updateGtaoMaterial = vi.fn(); updatePdMaterial = vi.fn(); dispose = vi.fn();
  constructor() { made.gtao.push(this); }
}
export class FakeComposer {
  /** @type {unknown[]} */ passes = [];
  addPass = vi.fn((/** @type {unknown} */ p) => { this.passes.push(p); });
  setPixelRatio = vi.fn(); setSize = vi.fn(); render = vi.fn(); dispose = vi.fn();
  /** @param {unknown} renderer @param {import('three').WebGLRenderTarget} [target] */
  constructor(renderer, target) { this.renderer = renderer; this.target = target; made.composers.push(this); }
}
export class FakeGLTFLoader {
  static hooks = { /** @type {(() => unknown) | null} */ build: null };
  /** @type {FakeGLTFLoader} */ static last;
  constructor() { FakeGLTFLoader.last = this; }
  parseAsync = vi.fn(async (/** @type {unknown} */ _data, /** @type {string} */ _path) => FakeGLTFLoader.hooks.build?.());
  loadAsync = vi.fn(async () => FakeGLTFLoader.hooks.build?.());
  register = vi.fn(() => this);
}
export class FakeNodesHandler {
  getOutputCallback = (/** @type {unknown} */ o) => ({ wrapped: o });
  customProgramCacheKeyCallback = function () { return 'k'; };
}

export const fakeThree = () => ({ ...THREE, WebGLRenderer: FakeRenderer, PMREMGenerator: FakePMREM });
