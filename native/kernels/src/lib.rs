//! Numeric kernels of the Agent Art 3D core.
//!
//! Identity rule: every kernel performs the same IEEE 754 binary64 operations, in the same
//! order, as its TypeScript reference, so native, WASM and TypeScript give the same bits.
//! No `mul_add`, no general power, no transcendental (a kernel that needs a sine takes it
//! from JavaScript in its input, as `grip` does). The only library calls are `sqrt`,
//! `floor`, `trunc` and `abs`, which are exact. `Math.min`, `Math.max` and `Math.hypot` are
//! ported with V8's semantics in [`jsmath`].

pub mod cross;
pub mod grip;
pub mod jsmath;
pub mod occl;
pub mod skin;

#[cfg(all(feature = "node", not(target_arch = "wasm32")))]
mod node;

#[cfg(target_arch = "wasm32")]
mod wasm;

/// Interface version. The loader refuses a binary whose version differs.
pub const ABI: u32 = 3;
