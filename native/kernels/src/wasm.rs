//! The WebAssembly build: plain exports over (pointer, length) pairs in the module's memory.
//! JavaScript allocates with `alloc`, writes inputs once through typed-array views, calls,
//! reads outputs through views, and frees with `free`. No wasm-bindgen.

use std::alloc::{alloc as raw_alloc, dealloc, Layout};
use std::slice;

use crate::cross;
use crate::skin::{skin_into, SkinIn};

const ALIGN: usize = 8;

#[no_mangle]
pub extern "C" fn abi() -> u32 {
    crate::ABI
}

/// `bytes` of memory aligned to 8, or 0.
#[no_mangle]
pub extern "C" fn alloc(bytes: usize) -> *mut u8 {
    if bytes == 0 {
        return ALIGN as *mut u8;
    }
    match Layout::from_size_align(bytes, ALIGN) {
        Ok(l) => unsafe { raw_alloc(l) },
        Err(_) => std::ptr::null_mut(),
    }
}

#[no_mangle]
pub extern "C" fn free(ptr: *mut u8, bytes: usize) {
    if bytes == 0 || ptr.is_null() {
        return;
    }
    if let Ok(l) = Layout::from_size_align(bytes, ALIGN) {
        unsafe { dealloc(ptr, l) }
    }
}

unsafe fn rd<'a, T>(ptr: *const T, n: usize) -> &'a [T] {
    if n == 0 {
        &[]
    } else {
        slice::from_raw_parts(ptr, n)
    }
}
unsafe fn wr<'a, T>(ptr: *mut T, n: usize) -> &'a mut [T] {
    if n == 0 {
        &mut []
    } else {
        slice::from_raw_parts_mut(ptr, n)
    }
}

/// # Safety
/// Pointers come from `alloc` with the stated element counts.
#[no_mangle]
pub unsafe extern "C" fn weld_map(p: *const f64, np: usize, out: *mut u32) {
    let p = rd(p, np);
    wr(out, np / 3).copy_from_slice(&cross::weld_map(p));
}

/// # Safety
/// As `weld_map`; `nw == 0` welds here. Outputs hold `nt / 3` entries.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn crossings(
    p: *const f64,
    np: usize,
    tri: *const u32,
    nt: usize,
    weld: *const u32,
    nw: usize,
    pairs: *mut u32,
    coplanar: *mut u8,
    at: *mut f64,
) -> u32 {
    let (p, tri) = (rd(p, np), rd(tri, nt));
    let m = nt / 3;
    let (pairs, coplanar, at) = (wr(pairs, m * 2), wr(coplanar, m), wr(at, m * 3));
    if nw == 0 {
        let w = cross::weld_map(p);
        cross::self_intersections_into(p, tri, &w, pairs, coplanar, at)
    } else {
        cross::self_intersections_into(p, tri, rd(weld, nw), pairs, coplanar, at)
    }
}

/// # Safety
/// As `crossings`; outputs hold `(nta + ntb) / 3` entries.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn crossings_two(
    pa: *const f64,
    npa: usize,
    ta: *const u32,
    nta: usize,
    pb: *const f64,
    npb: usize,
    tb: *const u32,
    ntb: usize,
    pairs: *mut u32,
    coplanar: *mut u8,
    at: *mut f64,
) -> u32 {
    let (p, t) = cross::join(rd(pa, npa), rd(ta, nta), rd(pb, npb), rd(tb, ntb));
    let w = cross::weld_map(&p);
    let m = t.len() / 3;
    cross::self_intersections_into(&p, &t, &w, wr(pairs, m * 2), wr(coplanar, m), wr(at, m * 3))
}

/// # Safety
/// Pointers come from `alloc` with the stated element counts; `out` holds `nrest` values.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn skin(
    rest: *const f64,
    nrest: usize,
    offsets: *const f64,
    noff: usize,
    weights: *const f64,
    nweights: usize,
    joints: *const i16,
    shares: *const f64,
    bone_q: *const f64,
    bone_t: *const f64,
    nbones: usize,
    verts: *const u32,
    nverts: usize,
    all: u32,
    out: *mut f64,
) {
    let nv = nrest / 3;
    let s = SkinIn {
        rest: rd(rest, nrest),
        offsets: rd(offsets, noff),
        weights: rd(weights, nweights),
        joints: rd(joints, nv * 4),
        shares: rd(shares, nv * 4),
        bone_q: rd(bone_q, nbones * 4),
        bone_t: rd(bone_t, nbones * 3),
    };
    let list = rd(verts, nverts);
    skin_into(&s, if all != 0 { None } else { Some(list) }, wr(out, nrest));
}

/// # Safety
/// `s` comes from `alloc` and holds `ns` values (grip.rs header layout); `s[0]` is written.
#[no_mangle]
pub unsafe extern "C" fn grip_cost(s: *mut f64, ns: usize) -> f64 {
    crate::grip::grip_cost(wr(s, ns))
}

/// # Safety
/// Pointers come from `alloc` with the stated element counts; `open` holds `nframes / 14` values.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn occlusion(
    boxes: *const f64,
    nboxes: usize,
    node: *const i32,
    nnode: usize,
    tv: *const f64,
    ntv: usize,
    frames: *const f64,
    nframes: usize,
    dirs: *const f64,
    ndirs: usize,
    dist: f64,
    open: *mut u32,
) {
    let t = crate::occl::Tree { boxes: rd(boxes, nboxes), node: rd(node, nnode), tv: rd(tv, ntv) };
    let open = wr(open, nframes / 14);
    crate::occl::occlusion_into(&t, rd(frames, nframes), rd(dirs, ndirs), dist, open);
}