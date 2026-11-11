// loadAsset: the source kinds, asset.extras, "obey the file" for texture filters, anisotropy on linear textures, dispose.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BoxGeometry, InstancedMesh, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, NearestFilter, NearestMipmapNearestFilter, Group, Texture,
} from 'three';

vi.mock('three/addons/loaders/GLTFLoader.js', async () => ({ GLTFLoader: (await import('./fakes.js')).FakeGLTFLoader }));
import { FakeGLTFLoader } from './fakes.js';
import { instanceStats, isLinearFiltered, loadAsset, readMeta } from '../src/loader.js';
import { attachRenderer, detachRenderer } from '../src/registry.js';

/** @type {{ nearest: Texture, linear: Texture, mip: Texture, nmip: Texture, mat: MeshStandardMaterial, geo: BoxGeometry, gltf: any }} */
let b;
function build(extras) {
  const nearest = new Texture(); nearest.magFilter = NearestFilter; nearest.minFilter = NearestFilter;
  const linear = new Texture(); linear.magFilter = LinearFilter; linear.minFilter = LinearFilter;
  const mip = new Texture(); mip.magFilter = LinearFilter; mip.minFilter = LinearMipmapLinearFilter;
  const nmip = new Texture(); nmip.magFilter = NearestFilter; nmip.minFilter = NearestMipmapNearestFilter;
  const mat = new MeshStandardMaterial({ map: nearest, normalMap: linear, roughnessMap: mip, aoMap: nmip });
  const geo = new BoxGeometry(1, 1, 1);
  const scene = new Group(); scene.add(new Mesh(geo, mat));
  const gltf = { scene, scenes: [scene], animations: [], asset: { generator: 'agent-art', ...(extras ? { extras } : {}) }, parser: {} };
  b = { nearest, linear, mip, nmip, mat, geo, gltf };
  return gltf;
}
const renderer = (max) => /** @type {any} */ ({ capabilities: { getMaxAnisotropy: () => max } });
/** A tracked renderer (what createRenderer() makes), without WebGL. */
const tracked = (max = 16) => { const r = /** @type {any} */ ({ domElement: new EventTarget(), capabilities: { getMaxAnisotropy: () => max } }); attachRenderer(r); return r; };
/** A fetch() that answers with `bytes` in `chunks` pieces. */
const okFetch = (bytes = 8, chunks = 1) => vi.fn(async (_url, init) => {
  if (init?.signal?.aborted) throw init.signal.reason;
  const per = Math.ceil(bytes / chunks);
  const parts = Array.from({ length: chunks }, (_, i) => new Uint8Array(Math.min(per, bytes - i * per)));
  return new Response(new ReadableStream({ start(c) { for (const p of parts) c.enqueue(p); c.close(); } }), { headers: { 'content-length': String(bytes) } });
});
afterEach(() => vi.unstubAllGlobals());

beforeEach(() => { FakeGLTFLoader.hooks.build = () => build({ style: 'pixel', class: 'weapon', texel_density: 16, units: 'm', px_per_unit: 16 }); });

describe('loadAsset', () => {
  it('reads asset.extras into meta and keeps the raw extras', async () => {
    const a = await loadAsset(new ArrayBuffer(8), { renderer: renderer(16) });
    expect(a.meta).toMatchObject({ style: 'pixel', class: 'weapon', texel_density: 16, units: 'm', generator: 'agent-art' });
    expect(a.meta.extras.px_per_unit).toBe(16);
    expect(a.scene).toBe(b.gltf.scene); expect(a.animations).toEqual([]); expect(a.gltf).toBe(b.gltf);
    FakeGLTFLoader.hooks.build = () => build(undefined);
    expect((await loadAsset(new ArrayBuffer(8))).meta).toEqual({ extras: {}, generator: 'agent-art' });
    expect(readMeta(/** @type {any} */ ({ asset: { extras: { texel_density: 'x', units: 2 } } }))).toEqual({ extras: { texel_density: 'x', units: 2 }, units: 2 });
  });

  it('obeys the file: no texture filter is changed; anisotropy goes on linear-sampler textures only, capped by the GPU', async () => {
    FakeGLTFLoader.hooks.build = () => build(undefined);
    const before = () => [b.nearest, b.linear, b.mip, b.nmip].map((t) => [t.magFilter, t.minFilter]);
    await loadAsset(new ArrayBuffer(8), { renderer: renderer(4) });
    expect(before()).toEqual([[NearestFilter, NearestFilter], [LinearFilter, LinearFilter], [LinearFilter, LinearMipmapLinearFilter], [NearestFilter, NearestMipmapNearestFilter]]);
    expect([b.nearest.anisotropy, b.linear.anisotropy, b.mip.anisotropy, b.nmip.anisotropy]).toEqual([1, 4, 4, 1]);
    expect([isLinearFiltered(b.nearest), isLinearFiltered(b.linear), isLinearFiltered(b.mip), isLinearFiltered(b.nmip)]).toEqual([false, true, true, false]);
    await loadAsset(new ArrayBuffer(8), { renderer: renderer(16), anisotropy: 2 });
    expect(b.linear.anisotropy).toBe(2);
    await loadAsset(new ArrayBuffer(8), { renderer: renderer(16), anisotropy: 1 });
    expect(b.linear.anisotropy).toBe(1);   // a consumer can opt out
    await loadAsset(new ArrayBuffer(8));   // no renderer: no known maximum, nothing set
    expect(b.linear.anisotropy).toBe(1);
  });

  it('accepts a URL, an ArrayBuffer, a typed array and a Blob', async () => {
    const calls = [];
    vi.stubGlobal('fetch', okFetch());
    const orig = FakeGLTFLoader.hooks.build;
    FakeGLTFLoader.hooks.build = () => { calls.push('built'); return orig(); };
    await loadAsset('/a.glb');
    await loadAsset(new ArrayBuffer(8));
    await loadAsset(new Uint8Array([1, 2, 3, 4]).subarray(1, 3));
    await loadAsset(new Blob([new Uint8Array(6)]));
    expect(calls).toHaveLength(4);
  });

  it('the default anisotropy is the package default (8), so a consumer that passes nothing and the viewer agree', async () => {
    FakeGLTFLoader.hooks.build = () => build(undefined);
    await loadAsset(new ArrayBuffer(8), { renderer: renderer(16) });
    expect([b.nearest.anisotropy, b.linear.anisotropy]).toEqual([1, 8]);
  });

  it('a URL is fetched with the signal, reports progress, and is parsed against its own directory', async () => {
    const f = okFetch(10, 2); vi.stubGlobal('fetch', f);
    const seen = [];
    const ac = new AbortController();
    const a = await loadAsset('/models/a.glb', { signal: ac.signal, onProgress: (e) => seen.push([e.loaded, e.total]) });
    expect(f).toHaveBeenCalledWith('/models/a.glb', { signal: ac.signal });
    expect(seen).toEqual([[5, 10], [10, 10]]);
    expect(FakeGLTFLoader.last.parseAsync).toHaveBeenCalledWith(expect.any(ArrayBuffer), '/models/');
    expect(a.scene).toBe(b.gltf.scene);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })));
    await expect(loadAsset('/missing.glb')).rejects.toThrow('HTTP 404');
  });

  it('request options (headers, credentials) reach fetch(); a fetch.signal of their own is combined with the load signal', async () => {
    const f = okFetch(); vi.stubGlobal('fetch', f);
    const ac = new AbortController(), other = new AbortController();
    await loadAsset('/models/a.glb', { signal: ac.signal, fetch: { headers: { authorization: 'Bearer x' }, credentials: 'include', signal: other.signal } });
    const init = f.mock.calls[0][1];
    expect(init).toMatchObject({ headers: { authorization: 'Bearer x' }, credentials: 'include' });
    expect(init.signal.aborted).toBe(false);
    other.abort();
    expect(init.signal.aborted).toBe(true);   // the caller's own signal still aborts
    const f2 = okFetch(); vi.stubGlobal('fetch', f2);
    const a2 = new AbortController(), o2 = new AbortController();
    await loadAsset('/models/a.glb', { signal: a2.signal, fetch: { signal: o2.signal } });
    a2.abort();
    expect(f2.mock.calls[0][1].signal.aborted).toBe(true);   // and so does the load signal
    const f3 = okFetch(); vi.stubGlobal('fetch', f3);
    await loadAsset('/models/a.glb', { fetch: { signal: o2.signal } });
    expect(f3.mock.calls[0][1].signal).toBe(o2.signal);
  });

  it('register: GLTFLoader plugins for this load', async () => {
    const plugin = vi.fn(() => ({ name: 'x' }));
    await loadAsset(new ArrayBuffer(8), { register: [plugin] });
    expect(FakeGLTFLoader.last.register).toHaveBeenCalledWith(plugin);
  });

  describe('abort and teardown', () => {
    it('an already aborted signal rejects before anything is fetched or parsed', async () => {
      const f = okFetch(); vi.stubGlobal('fetch', f);
      await expect(loadAsset('/a.glb', { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
      await expect(loadAsset(new ArrayBuffer(8), { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
      expect(f).not.toHaveBeenCalled();
    });
    it('aborting during the download rejects with the signal reason', async () => {
      const ac = new AbortController();
      vi.stubGlobal('fetch', vi.fn((_u, init) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason)))));
      const p = loadAsset('/a.glb', { signal: ac.signal });
      ac.abort();
      await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    });
    it('aborting during the parse rejects and frees what was parsed instead of handing it out', async () => {
      const ac = new AbortController();
      FakeGLTFLoader.hooks.build = () => { const g = build(undefined); ac.abort(); return g; };
      const spies = () => [b.geo, b.mat, b.nearest, b.linear].map((o) => vi.spyOn(o, 'dispose'));
      let s = [];
      const orig = FakeGLTFLoader.hooks.build;
      FakeGLTFLoader.hooks.build = () => { const g = orig(); s = spies(); return g; };
      await expect(loadAsset(new ArrayBuffer(8), { signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });
      for (const x of s) expect(x).toHaveBeenCalledTimes(1);
    });
    it('a renderer disposed while the load is in flight rejects the load and frees the result (nothing leaks)', async () => {
      const r = tracked();
      let s = [];
      FakeGLTFLoader.hooks.build = () => { const g = build(undefined); s = [b.geo, b.mat, b.nearest, b.linear].map((o) => vi.spyOn(o, 'dispose')); detachRenderer(r); return g; };
      await expect(loadAsset(new ArrayBuffer(8), { renderer: r })).rejects.toThrow('renderer was disposed');
      for (const x of s) expect(x).toHaveBeenCalledTimes(1);
    });
    it('a renderer that is already disposed is refused up front', async () => {
      const r = tracked(); detachRenderer(r);
      const f = okFetch(); vi.stubGlobal('fetch', f);
      await expect(loadAsset('/a.glb', { renderer: r })).rejects.toThrow('renderer was disposed');
      expect(f).not.toHaveBeenCalled();
    });
    it('a live tracked renderer loads normally', async () => {
      const a = await loadAsset(new ArrayBuffer(8), { renderer: tracked() });
      expect(a.scene).toBe(b.gltf.scene);
    });
  });

  it('instancing: InstancedMesh placements count once stored and N times drawn; scene extras reach meta.scene', async () => {
    FakeGLTFLoader.hooks.build = () => {
      const g = build({ scene: { mode: 'gpu', sets: 2, instances: 7, zone: 'north' } });
      const box = new BoxGeometry(1, 1, 1);   // 12 triangles
      const inst = new InstancedMesh(box, new MeshStandardMaterial(), 6);
      g.scene.add(inst);
      g.scene.add(new Mesh(box, new MeshStandardMaterial()));   // a second user of the same geometry: stored once
      return g;
    };
    const a = await loadAsset(new ArrayBuffer(8));
    expect(a.meta.scene).toEqual({ mode: 'gpu', sets: 2, instances: 7, zone: 'north' });
    // the build() box (12) + the instanced box (12, 6 copies) + the plain user of that box
    expect(a.instancing).toEqual({ meshes: 3, instancedMeshes: 1, instances: 6, uniqueTriangles: 24, drawnTriangles: 12 + 72 + 12, drawCalls: 3 });
    expect(instanceStats(new Group())).toEqual({ meshes: 0, instancedMeshes: 0, instances: 0, uniqueTriangles: 0, drawnTriangles: 0, drawCalls: 0 });
    expect(readMeta(/** @type {any} */ ({ asset: { extras: { scene: { mode: 'gpu' } } } })).scene).toBeUndefined();   // incomplete: left out
  });

  it('dispose() frees geometry, material and textures once, and the extra textures it is given', async () => {
    const a = await loadAsset(new ArrayBuffer(8), { renderer: renderer(16) });
    const spies = [b.geo, b.mat, b.nearest, b.linear, b.mip, b.nmip].map((o) => vi.spyOn(o, 'dispose'));
    const extra = new Texture(); const es = vi.spyOn(extra, 'dispose');
    a.dispose([extra]);
    a.dispose([extra]);
    for (const s of [...spies, es]) expect(s).toHaveBeenCalledTimes(1);
  });
});
