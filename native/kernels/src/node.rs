//! The Node addon (napi-rs). Typed arrays come in as borrowed views: no copy, valid for the
//! call only. Outputs are caller-allocated arrays written in place. No napi value is made or
//! dropped while a view is held, and JavaScript is blocked for the whole call, so the
//! mutable views (`as_mut`) have no concurrent writer.

use napi::bindgen_prelude::{Float64ArraySlice, Uint32ArraySlice, Uint8ArraySlice};
use napi_derive::napi;

use crate::cross;
use crate::skin::{skin_into, SkinIn};

#[napi]
pub fn abi() -> u32 {
    crate::ABI
}

#[napi]
pub fn weld_map(p: &[f64], mut out: Uint32ArraySlice) {
    // SAFETY: see the file header.
    unsafe { out.as_mut() }.copy_from_slice(&cross::weld_map(p));
}

/// Self-intersections of one mesh. An empty `weld` means: weld here.
#[napi]
pub fn crossings(
    p: &[f64],
    tri: &[u32],
    weld: &[u32],
    mut pairs: Uint32ArraySlice,
    mut coplanar: Uint8ArraySlice,
    mut at: Float64ArraySlice,
) -> u32 {
    // SAFETY: see the file header.
    let (pairs, coplanar, at) = unsafe { (pairs.as_mut(), coplanar.as_mut(), at.as_mut()) };
    if weld.is_empty() {
        let w = cross::weld_map(p);
        cross::self_intersections_into(p, tri, &w, pairs, coplanar, at)
    } else {
        cross::self_intersections_into(p, tri, weld, pairs, coplanar, at)
    }
}

/// Self-intersections of two meshes joined (A first), welded here.
#[napi]
pub fn crossings_two(
    pa: &[f64],
    ta: &[u32],
    pb: &[f64],
    tb: &[u32],
    mut pairs: Uint32ArraySlice,
    mut coplanar: Uint8ArraySlice,
    mut at: Float64ArraySlice,
) -> u32 {
    let (p, t) = cross::join(pa, ta, pb, tb);
    let w = cross::weld_map(&p);
    // SAFETY: see the file header.
    let (pairs, coplanar, at) = unsafe { (pairs.as_mut(), coplanar.as_mut(), at.as_mut()) };
    cross::self_intersections_into(&p, &t, &w, pairs, coplanar, at)
}

/// Linear blend skinning with correctives. `all` skins every vertex, else the `verts` list.
#[napi]
#[allow(clippy::too_many_arguments)]
pub fn skin(
    rest: &[f64],
    offsets: &[f64],
    weights: &[f64],
    joints: &[i16],
    shares: &[f64],
    bone_q: &[f64],
    bone_t: &[f64],
    verts: &[u32],
    all: bool,
    mut out: Float64ArraySlice,
) {
    let s = SkinIn { rest, offsets, weights, joints, shares, bone_q, bone_t };
    // SAFETY: see the file header.
    skin_into(&s, if all { None } else { Some(verts) }, unsafe { out.as_mut() });
}

/// The grip search's cost on one chain (grip.rs header layout); writes `s[0]`.
#[napi]
pub fn grip_cost(mut s: Float64ArraySlice) -> f64 {
    // SAFETY: see the file header.
    crate::grip::grip_cost(unsafe { s.as_mut() })
}

/// Open rays per texel of the occlusion bake (occl.rs header layout), on `threads` threads.
#[napi]
#[allow(clippy::too_many_arguments)]
pub fn occlusion(
    boxes: &[f64],
    node: &[i32],
    tv: &[f64],
    frames: &[f64],
    dirs: &[f64],
    dist: f64,
    threads: u32,
    mut open: Uint32ArraySlice,
) {
    let t = crate::occl::Tree { boxes, node, tv };
    // SAFETY: see the file header.
    let open = unsafe { open.as_mut() };
    crate::occl::occlusion_threads(&t, frames, dirs, dist, open, threads as usize);
}