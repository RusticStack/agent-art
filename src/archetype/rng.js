// Seeded randomness for archetypes (A1). Every decision draws from its own stream (seed + key), so
// keeping one trait in `vary` never shifts the draws of another, and the same recipe gives the same bytes.
import { mulberry32 } from '../util.js';

/** FNV-1a 32-bit hash of a string. */
export function hashStr(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
/** A random stream for one decision: () -> [0, 1). */
export function stream(seed, key) { return mulberry32(hashStr(`${seed}|${key}`)); }
/** One draw in [0, 1) for a decision. */
export function draw(seed, key) { return stream(seed, key)(); }
/** The default seed of a model with no seed: from its name (deterministic, 4 digits). */
export function seedFromName(name) { return 1000 + (hashStr(`seed:${name}`) % 9000); }
