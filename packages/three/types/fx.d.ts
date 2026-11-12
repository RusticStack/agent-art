/**
 * @typedef {object} FXControl
 * @property {(seconds: number) => number} update Set the effect's clock (seconds since it started); returns the live pieces.
 * @property {(seconds?: number) => void} restart A one-shot effect (flash, sparks, explosion) starts again at this clock time (default: the last update's).
 * @property {Group} group Holds the meshes (added to the parent).
 * @property {InstancedMesh} mesh The lit (or additive) pieces.
 * @property {InstancedMesh | null} glow The glowing hot pieces of a solid effect with hot colours (explosion, smoke).
 * @property {import('./fxsim.js').FxResolved} spec The resolved parameters.
 * @property {() => void} dispose Remove and free it.
 */
/**
 * @typedef {object} FXSet
 * @property {FXControl[]} effects
 * @property {string[]} missing Socket names that were not found.
 * @property {(seconds: number) => void} update
 * @property {() => void} dispose
 */
/** A BufferGeometry of an fx shape (flat normals). @param {import('./fxsim.js').FxShape} shape @param {number} seed */
export function fxGeometry(shape: import("./fxsim.js").FxShape, seed?: number): BufferGeometry<import("three").NormalBufferAttributes, import("three").BufferGeometryEventMap>;
/**
 * One effect under parent (its `at` and `dir` are in the parent's space).
 * @param {import('three').Object3D} parent
 * @param {import('./fxsim.js').FxSpec} spec
 * @param {{ intensity?: number, unit?: number }} [opts] intensity scales the glow of additive and hot pieces (default 1.6, so bloom catches them); unit = parent units per metre (default 1).
 * @returns {FXControl}
 */
export function createFX(parent: import("three").Object3D, spec: import("./fxsim.js").FxSpec, opts?: {
    intensity?: number;
    unit?: number;
}): FXControl;
/**
 * Effects on a model's sockets by name: { engine: {kind:'exhaust'}, muzzle: {kind:'flash'} }. A socket group name
 * (engine for engine_l and engine_r) gives every socket of the group its own copy. `dir` and `at` are in the socket's
 * frame (exhaust defaults to -z, flash and tracers to +z); lengths are metres whatever the model's scale.
 * @param {import('three').Object3D} root
 * @param {Record<string, import('./fxsim.js').FxSpec>} bySocket
 * @param {{ intensity?: number }} [opts]
 * @returns {FXSet}
 */
export function attachFX(root: import("three").Object3D, bySocket: Record<string, import("./fxsim.js").FxSpec>, opts?: {
    intensity?: number;
}): FXSet;
/**
 * The effects a model was exported with: every `fx` part left a node with extras {marker:"fx", fx:{..}, dir} at its
 * place; each becomes a live effect there.
 * @param {import('three').Object3D} root
 * @param {{ intensity?: number }} [opts]
 * @returns {FXSet}
 */
export function createFXFromModel(root: import("three").Object3D, opts?: {
    intensity?: number;
}): FXSet;
export type FXControl = {
    /**
     * Set the effect's clock (seconds since it started); returns the live pieces.
     */
    update: (seconds: number) => number;
    /**
     * A one-shot effect (flash, sparks, explosion) starts again at this clock time (default: the last update's).
     */
    restart: (seconds?: number) => void;
    /**
     * Holds the meshes (added to the parent).
     */
    group: Group;
    /**
     * The lit (or additive) pieces.
     */
    mesh: InstancedMesh;
    /**
     * The glowing hot pieces of a solid effect with hot colours (explosion, smoke).
     */
    glow: InstancedMesh | null;
    /**
     * The resolved parameters.
     */
    spec: import("./fxsim.js").FxResolved;
    /**
     * Remove and free it.
     */
    dispose: () => void;
};
export type FXSet = {
    effects: FXControl[];
    /**
     * Socket names that were not found.
     */
    missing: string[];
    update: (seconds: number) => void;
    dispose: () => void;
};
import { BufferGeometry } from 'three';
import { Group } from 'three';
import { InstancedMesh } from 'three';
export { FX_KINDS, FX_KIND_NAMES, resolveFX, fxInstances } from "./fxsim.js";
