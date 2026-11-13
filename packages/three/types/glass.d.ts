/**
 * Apply the glass of every material under root that carries extras.glass. Returns how many materials changed and an
 * undo (restores envMapIntensity, depthWrite and the shader).
 * @param {import('three').Object3D} root
 * @returns {{ materials: number, dispose: () => void }}
 */
export function applyGlass(root: import("three").Object3D): {
    materials: number;
    dispose: () => void;
};
export type GlassParams = {
    reflect: number;
    streak: number;
};
