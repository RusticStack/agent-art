/**
 * Make the plants under root sway. Only meshes whose geometry has a `_wind` attribute are touched.
 * @param {import('three').Object3D} root
 * @param {WindOptions} [opts]
 * @returns {WindControl}
 */
export function applyWind(root: import("three").Object3D, opts?: WindOptions): WindControl;
/** The GLSL injected after <begin_vertex> (uses the attribute normal, declared by three for every mesh material). */
export const WIND_GLSL: "\n{\n  float aaW = _wind.x * _wind.x;\n  float aaT = uAAWindTime * uAAWindSpeed + _winddir.w;\n  float aaS = 0.55 + 0.3 * sin(aaT) + 0.15 * sin(aaT * 2.37 + 1.3);\n  transformed += _winddir.xyz * (uAAWindStrength * aaW * aaS);\n  transformed += normal * (uAAWindFlutter * _wind.y * _wind.x * sin(aaT * 6.1 + dot(position, vec3(2.1, 1.7, 2.9))));\n}";
export type WindOptions = {
    /**
     * Sway at the top of a plant, metres. Default 0.12.
     */
    strength?: number | undefined;
    /**
     * Leaf flutter along the normal, metres. Default 0.025.
     */
    flutter?: number | undefined;
    /**
     * Sway speed, radians per second. Default 1.3.
     */
    speed?: number | undefined;
    /**
     * World wind direction (normalised). Default [1, 0, 0.35].
     */
    direction?: [number, number, number] | undefined;
    /**
     * The 'three/tsl' module: needed only when a patched material is a node material.
     */
    tsl?: any;
};
export type WindControl = {
    /**
     * Set the wind clock (call once per frame with your clock time).
     */
    update: (seconds: number) => void;
    /**
     * Change strength / flutter / speed live (the bounds follow).
     */
    set: (o: {
        strength?: number;
        flutter?: number;
        speed?: number;
    }) => void;
    /**
     * Change the world direction (rewrites _winddir).
     */
    setDirection: (dir: [number, number, number]) => void;
    /**
     * Recompute _winddir and the bounds after instances moved (meshes added later need a new applyWind).
     */
    refresh: () => void;
    /**
     * Meshes that sway (they have _WIND).
     */
    meshes: number;
    /**
     * Swaying material clones made.
     */
    materials: number;
    /**
     * Put the original materials and geometries back and free what applyWind made.
     */
    dispose: () => void;
};
