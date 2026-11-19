//! The renderer's WASM exports: (pointer, length) pairs in the module's memory, allocated with
//! the kernels' `alloc` and `free`. One thread.

use std::slice;

use crate::{check_scene, draws_of, measure, raster};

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

#[no_mangle]
pub extern "C" fn render_abi() -> u32 {
    crate::RENDER_ABI
}

/// # Safety
/// Pointers come from `alloc` with the stated element counts; `out` holds w * h.
/// Returns the covered samples, or -1 when the arrays do not fit together.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn raster_ids(
    pos: *const f64,
    npos: usize,
    tri: *const u32,
    ntri: usize,
    ids: *const u32,
    nids: usize,
    mats: *const f64,
    nmats: usize,
    draws: *const u32,
    ndraws: usize,
    view_proj: *const f64,
    w: u32,
    h: u32,
    cull: u32,
    tile: u32,
    out: *mut u32,
) -> f64 {
    let (pos, tri, ids, mats) = (rd(pos, npos), rd(tri, ntri), rd(ids, nids), rd(mats, nmats));
    let d = draws_of(rd(draws, ndraws));
    let vp = rd(view_proj, 16);
    let out = wr(out, w as usize * h as usize);
    if check_scene(
        pos.len(),
        tri,
        ids.len(),
        mats.len(),
        &d,
        vp.len(),
        w,
        h,
        out.len(),
    )
    .is_err()
    {
        return -1.0;
    }
    let s = raster::Scene {
        pos,
        tri,
        ids,
        mats,
        draws: &d,
        view_proj: vp,
        cull: raster::Cull::from_code(cull),
    };
    let p = raster::ids_pass(&s, w as usize, h as usize, tile as usize, 1);
    out.copy_from_slice(&p.ids);
    p.covered as f64
}

/// # Safety
/// `mask` and `out` hold w * h bytes.
#[no_mangle]
pub unsafe extern "C" fn mask_outline(mask: *const u8, w: u32, h: u32, out: *mut u8) {
    let n = w as usize * h as usize;
    wr(out, n).copy_from_slice(&measure::outline(rd(mask, n), w as usize, h as usize));
}

/// # Safety
/// `feature` holds w * h bytes, `out` w * h numbers.
#[no_mangle]
pub unsafe extern "C" fn mask_edt(feature: *const u8, w: u32, h: u32, out: *mut f64) {
    let n = w as usize * h as usize;
    wr(out, n).copy_from_slice(&measure::edt(rd(feature, n), w as usize, h as usize));
}

/// # Safety
/// `a`, `b` and `outline` hold w * h bytes; `res` 4 numbers.
#[no_mangle]
pub unsafe extern "C" fn mask_gap(
    a: *const u8,
    b: *const u8,
    w: u32,
    h: u32,
    res: *mut f64,
    outline: *mut u8,
) {
    let n = w as usize * h as usize;
    let (g, oa) = measure::largest_gap(rd(a, n), rd(b, n), w as usize, h as usize);
    wr(outline, n).copy_from_slice(&oa);
    let r = wr(res, 4);
    match g {
        Some(g) => r.copy_from_slice(&[
            g.px,
            g.x as f64,
            g.y as f64,
            if g.on_model { 1.0 } else { 0.0 },
        ]),
        None => r.copy_from_slice(&[0.0, 0.0, 0.0, -1.0]),
    }
}

/// # Safety
/// Pointers come from `alloc` with the stated element counts; `out` holds w * h * 4 bytes.
/// The lit pass (shade.rs) on one thread. Returns the covered samples, or -1 when the arrays
/// do not fit together.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub unsafe extern "C" fn shade_lit(
    pos: *const f64,
    npos: usize,
    tri: *const u32,
    ntri: usize,
    nrm: *const f64,
    nnrm: usize,
    col: *const f64,
    ncol: usize,
    lines: *const f64,
    nlines: usize,
    view_proj: *const f64,
    params: *const f64,
    nparams: usize,
    boxes: *const f64,
    nboxes: usize,
    node: *const i32,
    nnode: usize,
    tv: *const f64,
    ntv: usize,
    w: u32,
    h: u32,
    tile: u32,
    out: *mut u8,
) -> f64 {
    let m = crate::shade::Mesh {
        pos: rd(pos, npos),
        tri: rd(tri, ntri),
        nrm: rd(nrm, nnrm),
        col: rd(col, ncol),
        lines: rd(lines, nlines),
    };
    let vp = rd(view_proj, 16);
    let Ok(l) = crate::shade::Lit::parse(rd(params, nparams)) else {
        return -1.0;
    };
    let tree = kernels::occl::Tree {
        boxes: rd(boxes, nboxes),
        node: rd(node, nnode),
        tv: rd(tv, ntv),
    };
    let tree = if nnode == 0 { None } else { Some(&tree) };
    let out = wr(out, w as usize * h as usize * 4);
    if crate::shade::check(&m, 16, tree, w, h, out.len()).is_err() {
        return -1.0;
    }
    if let Some(t) = tree {
        kernels::occl::check(t);
    }
    crate::shade::draw(
        &m,
        vp,
        &l,
        tree,
        w as usize,
        h as usize,
        tile as usize,
        1,
        None,
        out,
    ) as f64
}

/// # Safety
/// `a` holds 44 (pointer, count) pairs as numbers in the order of the native `shade_surface`
/// inputs before w: pos, tri, nrm, col, lines, view_proj, params, boxes, node, tv, uv, tan,
/// mat_of, mats, extra, four maps, env, contact, shadow_of; `out` holds w * h * 4 bytes. Returns the
/// covered samples, or -1 when the arrays do not fit together.
#[no_mangle]
pub unsafe extern "C" fn shade_surface(
    a: *const f64,
    w: u32,
    h: u32,
    tile: u32,
    out: *mut u8,
) -> f64 {
    let a = rd(a, 44);
    let p = |i: usize| (a[i * 2] as usize, a[i * 2 + 1] as usize);
    let f64s = |i: usize| {
        let (ptr, n) = p(i);
        rd(ptr as *const f64, n)
    };
    let u32s = |i: usize| {
        let (ptr, n) = p(i);
        rd(ptr as *const u32, n)
    };
    let u8s = |i: usize| {
        let (ptr, n) = p(i);
        rd(ptr as *const u8, n)
    };
    let f32s = |i: usize| {
        let (ptr, n) = p(i);
        rd(ptr as *const f32, n)
    };
    let (np, nn) = p(8);
    let node = rd(np as *const i32, nn);
    let m = crate::shade::Mesh {
        pos: f64s(0),
        tri: u32s(1),
        nrm: f64s(2),
        col: f64s(3),
        lines: f64s(4),
    };
    let vp = f64s(5);
    let Ok(l) = crate::shade::Lit::parse(f64s(6)) else {
        return -1.0;
    };
    let tree = kernels::occl::Tree {
        boxes: f64s(7),
        node,
        tv: f64s(9),
    };
    let tree = if node.is_empty() { None } else { Some(&tree) };
    let out = wr(out, w as usize * h as usize * 4);
    if crate::shade::check(&m, vp.len(), tree, w, h, out.len()).is_err() {
        return -1.0;
    }
    if let Some(t) = tree {
        kernels::occl::check(t);
    }
    let Ok(s) = crate::pbr::Surface::build(
        crate::pbr::SurfaceIn {
            uv: f64s(10),
            tan: f64s(11),
            mat_of: u32s(12),
            mats: f64s(13),
            extra: f64s(14),
            maps: [u8s(15), u8s(16), u8s(17), u8s(18)],
            env: f32s(19),
            contact: f32s(20),
            shadow_of: {
                let (sp, sn) = p(21);
                rd(sp as *const i32, sn)
            },
        },
        m.tri.len() / 3,
    ) else {
        return -1.0;
    };
    crate::shade::draw(
        &m,
        vp,
        &l,
        tree,
        w as usize,
        h as usize,
        tile as usize,
        1,
        Some(&s),
        out,
    ) as f64
}

/// # Safety
/// `base` holds 6 x 256 x 256 x 3 floats, `out` `env_length()` floats.
#[no_mangle]
pub unsafe extern "C" fn env_prefilter(base: *const f32, out: *mut f32) {
    let s = crate::pbr::ENV_SIZE;
    crate::pbr::prefilter(rd(base, 6 * s * s * 3), 1, wr(out, crate::pbr::env_len()));
}

#[no_mangle]
pub extern "C" fn env_length() -> u32 {
    crate::pbr::env_len() as u32
}
