/**
 * Petals or leaves falling from the tree crowns under root (the mesh is added to root).
 * @param {import('three').Object3D} root
 * @param {LeavesOptions} [opts]
 * @returns {LeavesControl}
 */
export function createLeaves(root: import("three").Object3D, opts?: LeavesOptions): LeavesControl;
export type LeavesOptions = {
    /**
     * Particle count 120 / 360 / 900 (times density). Default medium.
     */
    tier?: "low" | "medium" | "high" | undefined;
    /**
     * Scales the count (0..3). Default 1.
     */
    density?: number | undefined;
    /**
     * Which crowns shed: auto = blossom crowns when there are any, else leaves.
     */
    kind?: "auto" | "petals" | "leaves" | undefined;
    /**
     * World wind direction. Default [1, 0, 0.35] (the wind helper's).
     */
    direction?: [number, number, number] | undefined;
    /**
     * Drift in metres per metre fallen. Default 0.6.
     */
    wind?: number | undefined;
    /**
     * Particle size, metres. Default 0.07 (petals) / 0.1 (leaves).
     */
    size?: number | undefined;
    /**
     * Default 1.
     */
    seed?: number | undefined;
    /**
     * World height they land on. Default the lowest point under root.
     */
    ground?: number | undefined;
    /**
     * F1: no crowns under root (or kind asks for none of them)? Particles start in this box (world metres) instead.
     */
    volume?: {
        min: number[];
        max: number[];
    } | undefined;
    /**
     * F1: '#rrggbb' for volume particles (default petal pink / leaf green).
     */
    color?: string | undefined;
};
export type LeavesControl = {
    /**
     * Set the clock.
     */
    update: (seconds: number) => void;
    /**
     * Particles.
     */
    count: number;
    /**
     * Crown points they start from.
     */
    sources: number;
    /**
     * The InstancedMesh (null when no crown was found).
     */
    mesh: any;
    /**
     * Remove the mesh and free it.
     */
    dispose: () => void;
};
