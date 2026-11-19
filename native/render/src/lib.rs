//! The Rust CPU renderer of the Agent Art 3D core (docs/plans/3d-replan/render-spec.md).
//!
//! Identity rule: the same input gives the same bytes in the native addon on any thread count
//! and in the WASM build. Floats use only `+ - * /`, `sqrt`, `abs`, `floor`, `ceil`, `round`, `libm` (`pow`, `sin`, `cos`)
//! and casts; no `mul_add`, no std transcendental; NaN becomes 0 before any quantisation; no
//! float bits leave the crate except the measured numbers, which are ports of the TypeScript.
//! This crate is linked into the same addon and WASM file as `kernels`.

pub mod edges;
pub mod measure;
pub mod pbr;
pub mod raster;
pub mod shade;

// the kernels' exports (napi registrations and WASM functions) live in that crate; naming it
// here links them into this library
pub use kernels;

#[cfg(all(feature = "node", not(target_arch = "wasm32")))]
mod node;

#[cfg(target_arch = "wasm32")]
mod wasm;

/// Interface version of the renderer's exports. The loader refuses a binary whose version differs.
pub const RENDER_ABI: u32 = 3;

/// Draws from (first, count) pairs.
pub fn draws_of(d: &[u32]) -> Vec<raster::Draw> {
    d.chunks_exact(2)
        .map(|p| raster::Draw {
            first: p[0] as usize,
            count: p[1] as usize,
        })
        .collect()
}

/// Checks a scene's array lengths; a message naming the first bad one.
#[allow(clippy::too_many_arguments)]
pub fn check_scene(
    pos: usize,
    tri: &[u32],
    ids: usize,
    mats: usize,
    draws: &[raster::Draw],
    vp: usize,
    w: u32,
    h: u32,
    out: usize,
) -> Result<(), String> {
    let nv = pos / 3;
    if vp != 16 {
        return Err(format!("view_proj has {vp} numbers, not 16"));
    }
    if mats != draws.len() * 16 {
        return Err(format!("{} matrices for {} draws", mats / 16, draws.len()));
    }
    let nt = tri.len() / 3;
    if ids != 0 && ids != nt {
        return Err(format!("{ids} ids for {nt} triangles"));
    }
    for d in draws {
        if d.first + d.count > nt {
            return Err(format!("draw {}+{} past {nt} triangles", d.first, d.count));
        }
    }
    if let Some(v) = tri.iter().find(|&&v| v as usize >= nv) {
        return Err(format!("vertex index {v} past {nv} vertices"));
    }
    if out != w as usize * h as usize {
        return Err(format!("output of {out} for {w} x {h}"));
    }
    Ok(())
}
