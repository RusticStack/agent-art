export { createPostFX } from "./postfx.js";
export { frameObject } from "./frame.js";
/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 */
export type RendererOptions = import("./renderer.js").RendererOptions;
/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 */
export type LoadedAsset = import("./loader.js").LoadedAsset;
/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 */
export type AssetMeta = import("./loader.js").AssetMeta;
/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 */
export type InstanceStats = import("./loader.js").InstanceStats;
/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 */
export type SceneMeta = import("./loader.js").SceneMeta;
/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 */
export type LightingRig = import("./lighting.js").LightingRig;
/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 */
export type RigName = import("./lighting.js").RigName;
/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 */
export type RigParams = import("./lighting.js").RigParams;
/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 */
export type LoadOptions = import("./loader.js").LoadOptions;
/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 */
export type RigContext = import("./lighting.js").RigContext;
/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 */
export type PostFX = import("./postfx.js").PostFX;
/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 */
export type PostFXOptions = import("./postfx.js").PostFXOptions;
/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 */
export type AOOptions = import("./postfx.js").AOOptions;
/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 */
export type FrameView = import("./frame.js").FrameView;
/**
 * Types, for JSDoc consumers: `import('@rusticstack/agent-art-three').LoadedAsset` and so on.
 */
export type FrameOptions = import("./frame.js").FrameOptions;
export { createRenderer, mountNodes, disposeRenderer } from "./renderer.js";
export { contextState, onContextLost, onContextRestored, warmFrames, markFrame, registerBusy, isIdle, idleReport, whenIdle } from "./state.js";
export { loadAsset, readMeta, isLinearFiltered, instanceStats } from "./loader.js";
export { findSocket, listSockets } from "./sockets.js";
export { createLightingRig, RIG_NAMES } from "./lighting.js";
export { disposeModel, disposeObject } from "./dispose.js";
export { sunDirection, sunVector } from "./sun.js";
