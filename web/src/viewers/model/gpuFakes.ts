// Test-only: the fake GPU-bound pieces behind vi.mock('three') and the three addons the runtime package
// (packages/three) imports: the WebGL renderer, PMREM, the room environment, the composer passes, the glTF loader.
// Never imported by app code. Used from vi.mock factories, so it must not import `three` statically (the mock would
// import itself): the real module comes from vi.importActual. Types only otherwise.
import { vi } from 'vitest';
import type * as ThreeTypes from 'three';

export const THREE = await vi.importActual<typeof ThreeTypes>('three');

export class FakeRenderer {
  static last: FakeRenderer;
  static gpuName = 'ANGLE (SwiftShader)';
  domElement = document.createElement('canvas');
  outputColorSpace = '';
  toneMapping: ThreeTypes.ToneMapping = THREE.NoToneMapping;
  toneMappingExposure = 1;
  autoClear = true;
  shadowMap = { enabled: false, type: THREE.PCFShadowMap as ThreeTypes.ShadowMapType, needsUpdate: false };
  capabilities = { maxTextureSize: 16384, getMaxAnisotropy: (): number => 16 };
  info = { memory: { geometries: 0, textures: 0 }, programs: [] as unknown[] };
  render = vi.fn();
  dispose = vi.fn();
  forceContextLoss = vi.fn();
  forceContextRestore = vi.fn();
  setPixelRatio = vi.fn();
  setClearColor = vi.fn();
  getClearColor = (c: ThreeTypes.Color): ThreeTypes.Color => c;
  getClearAlpha = (): number => 1;
  setSize = vi.fn();
  target: unknown = null;
  getRenderTarget = (): unknown => this.target;
  setRenderTarget = vi.fn((t: unknown) => { this.target = t; });
  constructor(readonly opts: { preserveDrawingBuffer?: boolean } = {}) { FakeRenderer.last = this; }
  getContext() {
    return { RENDERER: 0x1f01, getExtension: (n: string) => (n === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 0x9246 } : null), getParameter: () => FakeRenderer.gpuName };
  }
}

export const made = {
  pmrem: [] as FakePMREM[], rooms: [] as FakeRoom[], envTargets: [] as ThreeTypes.WebGLRenderTarget[], composers: [] as FakeComposer[],
  renderPasses: [] as FakePass[], gtao: [] as FakeGTAO[], output: [] as FakePass[], viewHelpers: [] as FakeViewHelper[],
  reset(): void { for (const k of ['pmrem', 'rooms', 'envTargets', 'composers', 'renderPasses', 'gtao', 'output', 'viewHelpers'] as const) made[k].length = 0; },
};
export class FakePMREM {
  dispose = vi.fn();
  constructor() { made.pmrem.push(this); }
  fromScene(): ThreeTypes.WebGLRenderTarget { const rt = new THREE.WebGLRenderTarget(4, 4); vi.spyOn(rt, 'dispose'); made.envTargets.push(rt); return rt; }
}
export class FakeRoom extends THREE.Scene { disposeSpy = vi.fn(); constructor() { super(); made.rooms.push(this); } dispose(): void { this.disposeSpy(); } }
export class FakePass { enabled = true; dispose = vi.fn(); constructor() { made.renderPasses.push(this); } }
export class FakeOutputPass { enabled = true; dispose = vi.fn(); constructor() { made.output.push(this as unknown as FakePass); } }
export class FakeGTAO {
  static OUTPUT = { Off: -1, Default: 0, Diffuse: 1, Depth: 2, Normal: 3, AO: 4, Denoise: 5 };
  enabled = true; output = -1; blendIntensity = 1;
  updateGtaoMaterial = vi.fn(); updatePdMaterial = vi.fn(); dispose = vi.fn();
  constructor() { made.gtao.push(this); }
}
export class FakeComposer {
  passes: unknown[] = [];
  addPass = vi.fn((p: unknown) => { this.passes.push(p); });
  setPixelRatio = vi.fn(); setSize = vi.fn(); render = vi.fn(); dispose = vi.fn();
  constructor(readonly renderer: unknown, readonly target?: ThreeTypes.WebGLRenderTarget) { made.composers.push(this); }
}
export class FakeViewHelper {
  animating = false; center = new THREE.Vector3();
  render = vi.fn(); handleClick = vi.fn(() => false); update = vi.fn(); dispose = vi.fn();
  constructor() { made.viewHelpers.push(this); }
}

/** What a test's glTF loader returns: set `gltfHooks.build` to a function making the parsed glTF. */
export const gltfHooks: { build: (() => unknown) | null } = { build: null };
export class FakeGLTFLoader {
  parseAsync = async (): Promise<unknown> => gltfHooks.build!();
  loadAsync = async (): Promise<unknown> => gltfHooks.build!();
}

/** The factory for vi.mock('three'): the real namespace with the GPU parts replaced. */
export const fakeThree = () => ({ ...THREE, WebGLRenderer: FakeRenderer, PMREMGenerator: FakePMREM });
