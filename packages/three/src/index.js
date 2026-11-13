// @ts-check
// @rusticstack/agent-art-three: the three.js runtime for Agent Art assets. Plain ESM, no build step.
// Peer dependency: three >=0.184 <0.188 (see README for why the range is tight).
export { createRenderer, mountNodes, disposeRenderer } from './renderer.js';
export { contextState, onContextLost, onContextRestored, warmFrames, markFrame, registerBusy, isIdle, idleReport, whenIdle } from './state.js';
export { loadAsset, readMeta, isLinearFiltered, instanceStats } from './loader.js';
export { applyGlass, glassOf } from './glass.js';
export { findSocket, findSockets, listSockets } from './sockets.js';
export { createLightingRig, RIG_NAMES } from './lighting.js';
export { createPostFX } from './postfx.js';
export { frameObject } from './frame.js';
export { disposeModel, disposeObject } from './dispose.js';
export { sunDirection, sunVector } from './sun.js';
// The environment (sky, sun, haze, clouds, bloom: E6) is a subpath only, '@rusticstack/agent-art-three/environment' (and
// '/envpresets' for the data): the web viewer imports this root as one lazy namespace, so a root export would land in its chunk.

/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 * @typedef {import('./renderer.js').RendererOptions} RendererOptions
 * @typedef {import('./loader.js').LoadedAsset} LoadedAsset
 * @typedef {import('./loader.js').AssetMeta} AssetMeta
 * @typedef {import('./loader.js').InstanceStats} InstanceStats
 * @typedef {import('./loader.js').SceneMeta} SceneMeta
 * @typedef {import('./lighting.js').LightingRig} LightingRig
 * @typedef {import('./lighting.js').RigName} RigName
 * @typedef {import('./lighting.js').RigParams} RigParams
 * @typedef {import('./loader.js').LoadOptions} LoadOptions
 * @typedef {import('./lighting.js').RigContext} RigContext
 * @typedef {import('./postfx.js').PostFX} PostFX
 * @typedef {import('./postfx.js').PostFXOptions} PostFXOptions
 * @typedef {import('./postfx.js').AOOptions} AOOptions
 * @typedef {import('./frame.js').FrameView} FrameView
 * @typedef {import('./frame.js').FrameOptions} FrameOptions
 * @typedef {import('./environment.js').Environment} Environment
 * @typedef {import('./environment.js').EnvironmentOptions} EnvironmentOptions
 * @typedef {import('./envpresets.js').EnvParams} EnvParams
 * @typedef {import('./envpresets.js').EnvName} EnvName
 * @typedef {import('./envpresets.js').EnvTier} EnvTier
 */
