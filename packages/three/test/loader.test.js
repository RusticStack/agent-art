// loadAsset: the source kinds, asset.extras, "obey the file" for texture filters, anisotropy on linear textures, dispose.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BoxGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, NearestFilter, NearestMipmapNearestFilter, Group, Texture,
} from 'three';

vi.mock('three/addons/loaders/GLTFLoader.js', async () => ({ GLTFLoader: (await import('./fakes.js')).FakeGLTFLoader }));
import { FakeGLTFLoader } from './fakes.js';
import { isLinearFiltered, loadAsset, readMeta } from '../src/loader.js';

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
    expect(b.linear.anisotropy).toBe(1);   // a consumer can opt out (the web viewer keeps its picture unchanged this way)
    await loadAsset(new ArrayBuffer(8));   // no renderer: no known maximum, nothing set
    expect(b.linear.anisotropy).toBe(1);
  });

  it('accepts a URL, an ArrayBuffer, a typed array and a Blob', async () => {
    const calls = [];
    const orig = FakeGLTFLoader.hooks.build;
    FakeGLTFLoader.hooks.build = () => { calls.push('built'); return orig(); };
    await loadAsset('/a.glb');
    await loadAsset(new ArrayBuffer(8));
    await loadAsset(new Uint8Array([1, 2, 3, 4]).subarray(1, 3));
    await loadAsset(new Blob([new Uint8Array(6)]));
    expect(calls).toHaveLength(4);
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
