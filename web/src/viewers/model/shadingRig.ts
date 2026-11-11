// The shading rig (plan 5.7b): the viewport modes (matcap / flat twins, baked maps, probes, quality tiers) on top of the
// runtime package (packages/three): its studio lighting rig owns the sun, environment, shadows, ground catcher and tone
// mapping, its PostFX owns the composer and GTAO. It only runs once three.js is loaded, so it ships inside the lazy three
// chunk (vite.config.js group "three"); the settings helpers it shares with the toolbar stay in ./shading (the viewer chunk).
import type * as ThreeNS from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { LightProbeHelper } from 'three/addons/helpers/LightProbeHelper.js';
import type { LightingRig } from '@rusticstack/agent-art-three/lighting';
import type { PostFX } from '@rusticstack/agent-art-three/postfx';
import type { ThreeBundle } from './three';
import { type ShadingMode, type Tier, type Baked, type ShadingSettings, DEFAULT_SETTINGS, type TierSpec, TIERS, tierFor, tierBelow, type DegradeStep, DEGRADE_REASONS, nextDegradeStep, FrameMeter, FrameCostWatch, type ProbeData, probePositions, probeCoeffs, type ShadingInfo, drawMatcap } from './shading';

// clusters run only with three loaded too: the model viewer reaches them through this module
export { buildClusters } from './clusters';
export { FS, SWIZZLE, VS } from './shaders';
export { buildPie, pieKey, piePosition } from './pie';

// ---------------------------------------------------------------- rig
type Mat = ThreeNS.Material & {
  map?: ThreeNS.Texture | null; color?: ThreeNS.Color; wireframe?: boolean;
  aoMap?: ThreeNS.Texture | null; aoMapIntensity?: number; lightMap?: ThreeNS.Texture | null; lightMapIntensity?: number;
};
type Twin = ThreeNS.MeshMatcapMaterial | ThreeNS.MeshBasicMaterial;
interface LightmapExtras { index?: unknown; texCoord?: number; intensity?: number }
const asArr = <T>(m: T | T[]): T[] => (Array.isArray(m) ? m : [m]);
const solidish = (m: ShadingMode) => m === 'wire' || m === 'solid';
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
/** The composer is released after this long without use (plan 5.7b disposal). */
export const COMPOSER_IDLE_MS = 10_000;

export interface ShadingRigOptions { slotB?: boolean; onDegrade?(step: DegradeStep): void }

export class ShadingRig {
  private readonly THREE: typeof ThreeNS;
  private s: ShadingSettings = { ...DEFAULT_SETTINGS };
  private appliedOnce = false;
  // model
  private root: ThreeNS.Object3D | null = null;
  private gltf: GLTF | null = null;
  private diag = 1;
  private meshes: ThreeNS.Mesh[] = [];
  private originals: Mat[] = [];
  private matcapTwins = new Map<ThreeNS.Material, ThreeNS.MeshMatcapMaterial>();
  private flatTwins = new Map<ThreeNS.Material, ThreeNS.MeshBasicMaterial>();
  private lightmaps = new Map<Mat, ThreeNS.Texture | null>();
  private lightmapSeq = 0;
  private lightmapsShown = 0;
  private extraTextures: Set<ThreeNS.Texture> | null = null;
  // shared resources
  private matcapTex: ThreeNS.CanvasTexture | null = null;
  private studioLights: [ThreeNS.HemisphereLight, ThreeNS.DirectionalLight] | null = null;
  /** The runtime's studio rig: sun, environment, shadows, ground catcher, tone mapping (what Rendered and Material preview show). */
  private readonly lighting: LightingRig;
  private bgColor: ThreeNS.Color;
  private fx: PostFX | null = null;
  private composerMsaa = -1;
  private composerUsed = 0;
  private releaseTimer: ReturnType<typeof setTimeout> | null = null;
  private probeGroup: ThreeNS.Group | null = null;
  private probeHelpers: LightProbeHelper[] = [];
  private probesVisible = false;
  // state
  private channelView = false;
  private wire = false;
  private checker = false;
  private interacting = false;
  private autoTier: Tier;
  private degraded: DegradeStep[] = [];
  private watch = new FrameCostWatch();
  private size = { w: 1, h: 1, dpr: 1 };
  private dead = false;
  canFallback = false;

  constructor(private readonly T: ThreeBundle, private readonly renderer: ThreeNS.WebGLRenderer, private readonly scene: ThreeNS.Scene, private readonly camera: ThreeNS.PerspectiveCamera, private readonly opts: ShadingRigOptions = {}) {
    this.THREE = T.THREE;
    this.lighting = T.rt.createLightingRig('studio', { renderer, scene });
    this.bgColor = new T.THREE.Color(0x3c3f45);
    let name = '', maxTex = 16384;
    try {
      const gl = renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
      maxTex = renderer.capabilities?.maxTextureSize ?? maxTex;
    } catch { /* fake or lost context: keep the defaults */ }
    const t = tierFor(name, maxTex);
    this.autoTier = opts.slotB ? tierBelow(t) : t;
  }

  // ---- quality ----
  private get tier(): Tier { return this.s.quality === 'auto' ? this.autoTier : this.s.quality; }
  private spec(): TierSpec {
    const base = TIERS[this.tier];
    if (this.s.quality !== 'auto' || !this.degraded.length) return base;
    const d = new Set(this.degraded);
    return { ...base, dprCap: d.has('dpr') ? 1 : base.dprCap, gtaoSamples: d.has('gtao-samples') ? 8 : base.gtaoSamples, pdSamples: d.has('gtao-samples') ? 8 : base.pdSamples, shadowMap: d.has('shadow-map') ? 1024 : base.shadowMap };
  }
  private effectiveDpr(): number {
    const dpr = this.size.dpr || 1;
    if (this.s.quality === 'auto' && this.degraded.includes('dpr')) return 1;
    return this.s.mode === 'rendered' ? Math.min(dpr, this.spec().dprCap) : Math.min(dpr, 2);
  }
  private shadowsWanted(): boolean {
    return this.s.mode === 'rendered' && !this.channelView && this.s.shadows && !this.degraded.includes('shadows-off') && !this.lightmapsShown;
  }
  private aoWanted(): boolean {
    return this.s.mode === 'rendered' && !this.channelView && this.s.ao && !this.degraded.includes('ao-off') && !this.lightmapsShown;
  }
  private aoActive(): boolean { return this.aoWanted() && !(this.interacting && !this.spec().aoWhileOrbit); }

  // ---- model ----
  /** New model: remember its meshes and materials, fit the shadow camera and the ground catcher. Call apply() next. */
  setModel(root: ThreeNS.Object3D, gltf: GLTF, box: ThreeNS.Box3, diag: number, extraTextures?: Set<ThreeNS.Texture>): void {
    this.clearModel();
    this.root = root; this.gltf = gltf; this.extraTextures = extraTextures ?? null;
    this.diag = diag || 1;
    const mats = new Set<Mat>();
    root.traverse((o) => {
      const m = o as ThreeNS.Mesh;
      if (!m.isMesh || m.userData.helper) return;
      this.meshes.push(m);
      if (!m.userData.origMat) m.userData.origMat = m.material;
      const src = asArr(m.userData.origMat as Mat | Mat[]);
      for (const mm of src) mats.add(mm);
      m.castShadow = !src.some((mm) => mm.transparent);
      m.receiveShadow = true;
    });
    this.originals = [...mats];
    for (const m of this.originals) {
      // baked AO (occlusion on TEXCOORD_1) is shown only by Rendered › Baked; authored AO (uv 0) always
      if (m.aoMap && m.aoMap.channel === 1) { m.userData.bakedAo = m.aoMap; }
    }
    this.lighting.update(box);   // fits the sun's position and shadow camera and the ground catcher to the model
    this.appliedOnce = false;
  }
  /** Put the source materials back, dispose the twins, drop lightmaps and probes. The model itself is the viewer's to dispose. */
  clearModel(): void {
    for (const m of this.meshes) if (m.userData.origMat) m.material = m.userData.origMat as ThreeNS.Material | ThreeNS.Material[];
    for (const t of this.matcapTwins.values()) t.dispose();
    for (const t of this.flatTwins.values()) t.dispose();
    this.matcapTwins.clear(); this.flatTwins.clear();
    for (const m of this.originals) {
      if (m.userData.bakedAo) { m.aoMap = m.userData.bakedAo as ThreeNS.Texture; delete m.userData.bakedAo; }
    }
    this.lightmaps.clear();
    this.lightmapSeq++;
    this.lightmapsShown = 0;
    this.clearProbes();
    this.meshes = []; this.originals = []; this.root = null; this.gltf = null; this.extraTextures = null;
  }

  private ensureStudio(): [ThreeNS.HemisphereLight, ThreeNS.DirectionalLight] {
    if (!this.studioLights) {
      // the legacy viewer's lights, unchanged (web/ui/viewers/model.js before the TS port)
      const hemi = new this.THREE.HemisphereLight(0xffffff, 0x445066, 1.6);
      const dir = new this.THREE.DirectionalLight(0xffffff, 1.8);
      dir.position.set(3, 6, 4);
      hemi.visible = dir.visible = false;
      this.scene.add(hemi, dir);
      this.studioLights = [hemi, dir];
    }
    return this.studioLights;
  }
  private ensureMatcap(): ThreeNS.CanvasTexture {
    if (!this.matcapTex) {
      const c = document.createElement('canvas');
      c.width = c.height = 256;
      const x = c.getContext('2d');
      if (x) drawMatcap(x, 256);
      const t = new this.THREE.CanvasTexture(c);
      t.colorSpace = this.THREE.SRGBColorSpace;
      this.matcapTex = t;
    }
    return this.matcapTex;
  }
  private twinFor(src: Mat, kind: 'matcap' | 'flat'): Twin {
    const { THREE } = this;
    const p = { map: src.map ?? null, vertexColors: src.vertexColors, side: src.side, transparent: src.transparent, opacity: src.opacity, alphaTest: src.alphaTest };
    if (kind === 'matcap') {
      let t = this.matcapTwins.get(src);
      if (!t) {
        t = new THREE.MeshMatcapMaterial({ ...p, matcap: this.ensureMatcap(), flatShading: false });
        if (src.color) t.color.copy(src.color);
        this.matcapTwins.set(src, t);
      }
      return t;
    }
    let t = this.flatTwins.get(src);
    if (!t) {
      t = new THREE.MeshBasicMaterial(p);
      if (src.color) t.color.copy(src.color);
      this.flatTwins.set(src, t);
    }
    return t;
  }
  /** Mesh materials for the current mode (channel views take precedence: nothing is swapped then). */
  private assign(): void {
    if (this.channelView) return;
    const kind = solidish(this.s.mode) && this.s.solidLight !== 'studio' ? this.s.solidLight : null;
    for (const m of this.meshes) {
      const src = m.userData.origMat as Mat | Mat[] | undefined;
      if (!src) continue;
      const want = kind ? (Array.isArray(src) ? src.map((x) => this.twinFor(x, kind)) : this.twinFor(src, kind)) : src;
      if (m.material !== want) m.material = want;
    }
    this.syncTwins();
  }
  /** Texture toggle, UV checker and wireframe on the twins. */
  private syncTwins(): void {
    for (const [src, t] of [...this.matcapTwins, ...this.flatTwins] as [Mat, Twin][]) {
      const map = this.s.texture || this.checker ? src.map ?? null : null;
      if (t.map !== map) { t.map = map; t.needsUpdate = true; }
      // MeshMatcapMaterial declares no `wireframe`, but WebGLRenderer honours the flag on every material
      (t as Twin & { wireframe?: boolean }).wireframe = this.wire;
    }
  }

  /** Idempotent: brings materials, lights, environment, background, shadows, baked maps and size in line with `settings`. */
  async apply(settings: ShadingSettings): Promise<void> {
    if (this.dead) return;
    const prev = this.s;
    this.s = { ...settings };
    if (prev.mode !== settings.mode || prev.quality !== settings.quality) { this.watch.reset(); }
    if (prev.quality !== settings.quality && settings.quality !== 'auto') this.degraded = this.degraded.filter((d) => d === 'solid-studio');
    const mode = settings.mode;
    this.assign();
    // baked maps (Rendered only) before lights: a shown lightmap turns the sun and GTAO off
    await this.applyBaked();
    if (this.dead) return;
    // lights
    const studio = solidish(mode) && settings.solidLight === 'studio';
    if (studio || this.studioLights) { const [hemi, dir] = this.ensureStudio(); hemi.visible = dir.visible = studio && !this.channelView; }
    // sun, environment, tone mapping, shadows, ground catcher: the runtime's studio rig
    this.applyLighting();
    const env = this.lighting.environment;
    // background
    if (settings.bg === 'studio') this.scene.background = this.bgColor;
    else if (settings.bg === 'env' && env) {
      this.scene.background = env;
      this.scene.backgroundBlurriness = 0.6;
      this.scene.backgroundIntensity = 0.6;
      this.scene.backgroundRotation.y = (settings.rotate * Math.PI) / 180;
    } else this.scene.background = null;
    if (this.probeGroup) this.probeGroup.visible = this.probesVisible && mode === 'rendered';
    // composer: idle outside Rendered + AO, released later
    if (!this.aoWanted()) this.scheduleRelease();
    else this.updateGtao();
    this.setSize(this.size.w, this.size.h, this.size.dpr);
    this.appliedOnce = true;
  }
  /**
   * Hand the studio rig what the current mode and quality tier want (idempotent). Rendered: the sun (unless baked lighting or a
   * channel view replaces it), shadows at the tier's map size, the ground catcher, environment at 0.35. Material preview:
   * environment at 1. Solid / Wireframe: no environment, no tone mapping. Neutral tone mapping in both PBR modes.
   */
  private applyLighting(): void {
    const { THREE } = this, s = this.s, mode = s.mode;
    const rendered = mode === 'rendered', pbr = rendered || mode === 'material';
    this.lighting.apply({
      key: rendered && !this.lightmapsShown && !this.channelView,
      time: s.sun, rotate: s.rotate,
      shadows: this.shadowsWanted(), shadowMapSize: this.spec().shadowMap,
      environment: pbr ? (rendered ? 0.35 : 1) : false,
      ground: rendered && !this.channelView,
      toneMapping: pbr ? THREE.NeutralToneMapping : THREE.NoToneMapping, exposure: 1,
    });
  }
  private async applyBaked(): Promise<void> {
    const on = this.s.mode === 'rendered' && !this.channelView;
    const ao = on && this.s.baked !== 'off', lm = on && this.s.baked === 'ao+lightmap';
    for (const m of this.originals) {
      const baked = m.userData.bakedAo as ThreeNS.Texture | undefined;
      if (!baked) continue;
      const want = ao ? baked : null;
      if (m.aoMap !== want) { m.aoMap = want; m.aoMapIntensity = 1; m.needsUpdate = true; }
    }
    const seq = ++this.lightmapSeq;
    if (lm) {
      for (const m of this.originals) {
        if (this.lightmaps.has(m)) continue;
        const ex = m.userData.lightMap as LightmapExtras | undefined;
        let tex: ThreeNS.Texture | null = null;
        if (ex && Number.isInteger(ex.index) && this.gltf) {
          tex = await (this.gltf.parser.getDependency('texture', ex.index as number) as Promise<ThreeNS.Texture>).catch(() => null);
          if (seq !== this.lightmapSeq || this.dead) return;
          if (tex) { tex.channel = ex.texCoord ?? 1; tex.colorSpace = this.THREE.SRGBColorSpace; this.extraTextures?.add(tex); }
        }
        this.lightmaps.set(m, tex);
      }
    }
    let shown = 0;
    for (const m of this.originals) {
      const tex = lm ? this.lightmaps.get(m) ?? null : null;
      if (m.lightMap !== tex) {
        m.lightMap = tex;
        if (tex) m.lightMapIntensity = (m.userData.lightMap as LightmapExtras | undefined)?.intensity ?? 1;
        m.needsUpdate = true;
      }
    }
    if (lm) for (const mesh of this.meshes) if (asArr(mesh.userData.origMat as Mat | Mat[]).some((m) => m.lightMap)) shown++;
    this.lightmapsShown = shown;
  }

  /** Pixel ratio follows the tier in Rendered (legacy min(dpr, 2) elsewhere). */
  setSize(w: number, h: number, dpr: number): void {
    this.size = { w: Math.max(1, w), h: Math.max(1, h), dpr: dpr || 1 };
    const pr = this.effectiveDpr();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(this.size.w, this.size.h);
    this.fx?.setSize(this.size.w, this.size.h, pr);
  }

  /** The runtime's PostFX (render pass, GTAO, output pass): built on first use, rebuilt when the tier's MSAA changes. */
  private ensureComposer(): PostFX {
    const spec = this.spec();
    if (this.fx && this.composerMsaa !== spec.msaa) this.releaseComposer();
    if (!this.fx) {
      const { w, h } = this.size;
      this.fx = this.T.rt.createPostFX({ renderer: this.renderer, scene: this.scene, camera: this.camera, ao: true, width: w, height: h, pixelRatio: this.effectiveDpr(), samples: spec.msaa });
      this.composerMsaa = spec.msaa;
    }
    this.updateGtao();
    return this.fx;
  }
  private updateGtao(): void {
    const spec = this.spec();
    this.fx?.setAO({ strength: this.s.aoStrength, radius: 0.12 * this.diag, distanceFallOff: 1, thickness: 1, samples: spec.gtaoSamples, pdSamples: spec.pdSamples, pdRings: spec.pdRings });
  }
  private scheduleRelease(): void {
    if (!this.fx || this.releaseTimer) return;
    this.releaseTimer = setTimeout(() => {
      this.releaseTimer = null;
      if (this.dead || !this.fx) return;
      if (!this.aoWanted() && nowMs() - this.composerUsed >= COMPOSER_IDLE_MS - 50) this.releaseComposer();
      else if (!this.aoWanted()) this.scheduleRelease();
    }, COMPOSER_IDLE_MS);
  }
  private releaseComposer(): void {
    this.fx?.dispose();   // the passes, the composer, its MSAA target and the second target
    this.fx = null;
    this.composerMsaa = -1;
  }

  /** Composer in Rendered with AO, else a plain render (the renderer's own MSAA and tone mapping apply). */
  render(): void {
    if (this.dead) return;
    if (this.aoActive()) {
      const c = this.ensureComposer();
      this.composerUsed = nowMs();
      c.render();
      return;
    }
    if (this.fx) this.scheduleRelease();
    this.renderer.render(this.scene, this.camera);
  }

  /** One frame interval (ms) from the viewer's FrameMeter; may step quality down once (auto only). */
  frameCost(ms: number): void {
    if (this.dead || this.s.quality !== 'auto') return;
    if (!this.watch.push(ms)) return;
    const spec = this.spec();
    const step = nextDegradeStep({
      mode: this.s.mode, dpr: this.effectiveDpr(), ao: this.aoWanted(), gtaoSamples: spec.gtaoSamples, shadows: this.shadowsWanted(), shadowMap: spec.shadowMap,
      canFallback: this.canFallback && !this.degraded.includes('solid-studio'),
    });
    if (!step) return;
    this.degraded.push(step);
    if (step === 'solid-studio') { this.opts.onDegrade?.(step); return; }
    this.applyLighting();
    this.updateGtao();
    if (!this.aoWanted()) this.scheduleRelease();
    this.setSize(this.size.w, this.size.h, this.size.dpr);
    this.opts.onDegrade?.(step);
  }

  /** While orbiting, Low turns AO off (back 150 ms after the controls' end; the viewer times that). */
  setInteracting(on: boolean): void { this.interacting = on; }
  /** A channel view (debug shader) overrides the shading mode: no swaps, no lights, no composer. */
  async setChannelView(on: boolean): Promise<void> {
    if (this.channelView === on) { if (!on) this.assign(); return; }
    this.channelView = on;
    if (this.appliedOnce) await this.apply(this.s);
  }
  /** Wireframe (overlay or mode) and UV checker state, mirrored onto the Solid twins. */
  setOverlay(wire: boolean, checker: boolean): void {
    this.wire = wire; this.checker = checker;
    this.syncTwins();
  }

  // ---- probes ----
  /** Probe helpers for an exported .glb whose meta has SH9 probes (drawn in Rendered when visible). */
  setProbes(data: ProbeData | null): number {
    this.clearProbes();
    if (!data || !this.T.LightProbeHelper) return 0;
    const { THREE } = this;
    const g = new THREE.Group();
    g.userData.helper = true;
    const sp = Array.isArray(data.spacing) ? Math.min(...data.spacing) : data.spacing;
    const size = Math.max(1e-3, (sp || this.diag * 0.1) * 0.15);
    for (const p of probePositions(data)) {
      const c = probeCoeffs(data.coefficients, p.i);
      if (!c) continue;
      const probe = new THREE.LightProbe(new THREE.SphericalHarmonics3().fromArray(c), Math.PI);
      const hp = new this.T.LightProbeHelper(probe, size);
      hp.position.set(p.x, p.y, p.z);
      hp.castShadow = false;
      hp.userData.helper = true;
      g.add(hp);
      this.probeHelpers.push(hp);
    }
    g.visible = this.probesVisible && this.s.mode === 'rendered';
    this.scene.add(g);
    this.probeGroup = g;
    return this.probeHelpers.length;
  }
  showProbes(on: boolean): void {
    this.probesVisible = on;
    if (this.probeGroup) this.probeGroup.visible = on && this.s.mode === 'rendered';
  }
  private clearProbes(): void {
    for (const hp of this.probeHelpers) hp.dispose();
    this.probeHelpers = [];
    if (this.probeGroup) { this.scene.remove(this.probeGroup); this.probeGroup = null; }
  }

  /** After a WebGL context restore: render targets are gone, rebuild them on next use. */
  resetGpu(): void {
    this.releaseComposer();
    // the studio rig drops the environment map and the sun's shadow target (the runtime also does this by itself on the
    // restore event; repeating it is harmless) and re-runs its "shadows turned on" branch on the next apply()
    this.lighting.resetGpu();
    this.appliedOnce = false;
  }

  info(): ShadingInfo {
    const spec = this.spec();
    let lights = 0;
    if (this.studioLights) for (const l of this.studioLights) if (l.visible) lights++;
    lights += this.lighting.info().lights;
    return {
      mode: this.s.mode, solidLight: this.s.solidLight, tier: this.tier, auto: this.s.quality === 'auto', shadowMap: spec.shadowMap, gtaoSamples: spec.gtaoSamples,
      composer: !!this.fx && this.aoActive(), degraded: this.degraded.map((d) => DEGRADE_REASONS[d]),
      environment: !!this.scene.environment, toneMapping: this.renderer.toneMapping === this.THREE.NeutralToneMapping ? 'Neutral' : 'None', lights,
      shadows: this.shadowsWanted(), ao: this.aoWanted(), dpr: this.effectiveDpr(),
      lightmaps: this.lightmapsShown, withoutLightmap: this.lightmapsShown ? this.meshes.length - this.lightmapsShown : 0,
      bakedAo: this.originals.filter((m) => m.userData.bakedAo && m.aoMap).length, probes: this.probeHelpers.length, channelView: this.channelView,
    };
  }
  get settings(): Readonly<ShadingSettings> { return this.s; }

  dispose(): void {
    if (this.dead) return;
    this.clearModel();
    this.dead = true;
    if (this.releaseTimer) { clearTimeout(this.releaseTimer); this.releaseTimer = null; }
    this.releaseComposer();
    this.matcapTex?.dispose(); this.matcapTex = null;
    this.lighting.dispose();   // environment map, sun and its shadow target, ground catcher; scene.environment back to null
    this.scene.background = null;
    if (this.studioLights) { for (const l of this.studioLights) { l.dispose(); this.scene.remove(l); } this.studioLights = null; }
  }
}
