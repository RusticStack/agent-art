/** The spawn box of the options as {min, size} (checked). @param {ParticleOptions['volume']} v */
export function particleVolume(v: ParticleOptions["volume"]): {
    min: number[];
    size: number[];
};
/** The particle count for a kind in a volume. @param {string} kind @param {{ size: number[] }} vol @param {number} [density] */
export function particleCount(kind: string, vol: {
    size: number[];
}, density?: number): number;
/**
 * @param {import('three').Object3D} parent
 * @param {ParticleOptions} opts
 * @returns {ParticleControl}
 */
export function createParticles(parent: import("three").Object3D, opts: ParticleOptions): ParticleControl;
export namespace PARTICLE_KINDS {
    namespace embers {
        let density: number;
        let fall: number;
        let wander: number;
        let size: number[];
        let spin: number;
        let color: string;
        let additive: boolean;
        let stretch: number;
        let life: number;
    }
    namespace sparks {
        let density_1: number;
        export { density_1 as density };
        let fall_1: number;
        export { fall_1 as fall };
        let wander_1: number;
        export { wander_1 as wander };
        let size_1: number[];
        export { size_1 as size };
        let spin_1: number;
        export { spin_1 as spin };
        let color_1: string;
        export { color_1 as color };
        let additive_1: boolean;
        export { additive_1 as additive };
        let stretch_1: number;
        export { stretch_1 as stretch };
        let life_1: number;
        export { life_1 as life };
    }
    namespace dust {
        let density_2: number;
        export { density_2 as density };
        let fall_2: number;
        export { fall_2 as fall };
        let wander_2: number;
        export { wander_2 as wander };
        let size_2: number[];
        export { size_2 as size };
        let spin_2: number;
        export { spin_2 as spin };
        let color_2: string;
        export { color_2 as color };
        let additive_2: boolean;
        export { additive_2 as additive };
        let stretch_2: number;
        export { stretch_2 as stretch };
        let life_2: number;
        export { life_2 as life };
    }
    namespace snow {
        let density_3: number;
        export { density_3 as density };
        let fall_3: number;
        export { fall_3 as fall };
        let wander_3: number;
        export { wander_3 as wander };
        let size_3: number[];
        export { size_3 as size };
        let spin_3: number;
        export { spin_3 as spin };
        let color_3: string;
        export { color_3 as color };
        let additive_3: boolean;
        export { additive_3 as additive };
        let stretch_3: number;
        export { stretch_3 as stretch };
        let life_3: number;
        export { life_3 as life };
    }
    namespace rain {
        let density_4: number;
        export { density_4 as density };
        let fall_4: number;
        export { fall_4 as fall };
        let wander_4: number;
        export { wander_4 as wander };
        let size_4: number[];
        export { size_4 as size };
        let spin_4: number;
        export { spin_4 as spin };
        let color_4: string;
        export { color_4 as color };
        let additive_4: boolean;
        export { additive_4 as additive };
        let stretch_4: number;
        export { stretch_4 as stretch };
        let life_4: number;
        export { life_4 as life };
    }
    namespace petals {
        let density_5: number;
        export { density_5 as density };
        let fall_5: number;
        export { fall_5 as fall };
        let wander_5: number;
        export { wander_5 as wander };
        let size_5: number[];
        export { size_5 as size };
        let spin_5: number;
        export { spin_5 as spin };
        let color_5: string;
        export { color_5 as color };
        let additive_5: boolean;
        export { additive_5 as additive };
        let stretch_5: number;
        export { stretch_5 as stretch };
        let life_5: number;
        export { life_5 as life };
    }
    namespace leaves {
        let density_6: number;
        export { density_6 as density };
        let fall_6: number;
        export { fall_6 as fall };
        let wander_6: number;
        export { wander_6 as wander };
        let size_6: number[];
        export { size_6 as size };
        let spin_6: number;
        export { spin_6 as spin };
        let color_6: string;
        export { color_6 as color };
        let additive_6: boolean;
        export { additive_6 as additive };
        let stretch_6: number;
        export { stretch_6 as stretch };
        let life_6: number;
        export { life_6 as life };
    }
}
export const PARTICLE_KIND_NAMES: string[];
export type ParticleOptions = {
    /**
     * embers | sparks | dust | snow | rain | petals | leaves
     */
    kind: string;
    /**
     * Spawn box in the parent's space, metres. Default 20 x 10 x 20 m on y = 0.
     */
    volume?: {
        min: number[];
        max: number[];
    } | {
        center: number[];
        size: number[];
    } | undefined;
    /**
     * Particles (default from the volume and the kind's density, at most 20000).
     */
    count?: number | undefined;
    /**
     * Scales the count. Default 1.
     */
    density?: number | undefined;
    /**
     * Wind direction (the wind helper's default [1, 0, 0.35]).
     */
    direction?: number[] | undefined;
    /**
     * Wind drift, m/s. Default 1.
     */
    wind?: number | undefined;
    /**
     * Scales the particle size. Default 1.
     */
    size?: number | undefined;
    /**
     * '#rrggbb'.
     */
    color?: string | undefined;
    /**
     * Default 1.
     */
    seed?: number | undefined;
};
export type ParticleControl = {
    update: (seconds: number) => void;
    setWind: (opts: {
        direction?: number[];
        wind?: number;
    }) => void;
    mesh: InstancedMesh;
    count: number;
    dispose: () => void;
};
import { InstancedMesh } from 'three';
