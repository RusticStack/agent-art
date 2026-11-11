/**
 * The haze of an environment as TSL: { color, factor } nodes (factor 0..1 = how much of the haze colour), the same maths
 * as the GLSL patch (start distance, height falloff integrated along the view ray, sun glow). Values are read by
 * reference every frame, so env.set() changes show at once.
 * @param {import('./environment.js').Environment} env
 */
export function hazeColorFactor(env: import("./environment.js").Environment): {
    color: import("three/webgpu").Node<"vec3">;
    factor: import("three/webgpu").Node<"float">;
};
/** The haze as a fog node: fog(color, factor). @param {import('./environment.js').Environment} env */
export function hazeFogNode(env: import("./environment.js").Environment): import("three/webgpu").Node<"vec4">;
/**
 * Make the renderer's node-material layer use the environment's haze whenever scene.fog is env.fog (other fogs keep
 * three's own). The renderer must come from createRenderer({ nodes: true }) (or mountNodes). Hooks the handler's
 * per-scene context (WebGLNodesHandler keeps one per scene and asks it for the fog node); scenes drawn before the call are
 * picked up when you pass them, and their node materials are rebuilt (node programs do not follow a fog change by themselves).
 * Mount it before the first draw, or pass the scenes. Returns an undo function.
 * @param {import('./environment.js').Environment} env @param {import('three').WebGLRenderer} renderer
 * @param {import('three').Scene[]} [scenes] scenes already drawn with this renderer (default: none; new ones are hooked as they come)
 * @returns {() => void}
 */
export function mountNodeHaze(env: import("./environment.js").Environment, renderer: import("three").WebGLRenderer, scenes?: import("three").Scene[]): () => void;
