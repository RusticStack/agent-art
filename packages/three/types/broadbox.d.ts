/**
 * @param {import('three').Object3D | import('three').Object3D[]} roots
 * @param {{ strength?: number }} [opts] strength = the box's radiance (linear; 0 = off). Default 8.
 * @returns {{ materials: number, update: (camera: import('three').Camera, keyDir?: number[] | null) => void, dispose: () => void }}
 */
export function applyBroadSoftbox(roots: import("three").Object3D | import("three").Object3D[], opts?: {
    strength?: number;
}): {
    materials: number;
    update: (camera: import("three").Camera, keyDir?: number[] | null) => void;
    dispose: () => void;
};
