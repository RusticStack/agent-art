//! The renderer's exports in the Node addon (napi-rs). Typed arrays come in as borrowed views;
//! outputs are caller-allocated and written in place (see kernels/src/node.rs).

use napi::bindgen_prelude::{
    Float32ArraySlice, Float64ArraySlice, Uint32ArraySlice, Uint8ArraySlice,
};
use napi_derive::napi;

use crate::{check_scene, draws_of, measure, raster};

#[napi]
pub fn render_abi() -> u32 {
    crate::RENDER_ABI
}

/// Id pass (`ids` empty: a mask pass writing 1). Writes `out` (w x h ids, 0 = none) and returns
/// the covered samples.
#[napi]
#[allow(clippy::too_many_arguments)]
pub fn raster_ids(
    pos: &[f64],
    tri: &[u32],
    ids: &[u32],
    mats: &[f64],
    draws: &[u32],
    view_proj: &[f64],
    w: u32,
    h: u32,
    cull: u32,
    tile: u32,
    threads: u32,
    mut out: Uint32ArraySlice,
) -> napi::Result<f64> {
    let d = draws_of(draws);
    // SAFETY: see kernels/src/node.rs.
    let out = unsafe { out.as_mut() };
    check_scene(
        pos.len(),
        tri,
        ids.len(),
        mats.len(),
        &d,
        view_proj.len(),
        w,
        h,
        out.len(),
    )
    .map_err(|e| napi::Error::from_reason(format!("raster: {e}")))?;
    let s = raster::Scene {
        pos,
        tri,
        ids,
        mats,
        draws: &d,
        view_proj,
        cull: raster::Cull::from_code(cull),
    };
    let p = raster::ids_pass(&s, w as usize, h as usize, tile as usize, threads as usize);
    out.copy_from_slice(&p.ids);
    Ok(p.covered as f64)
}

/// Outline of a mask into `out`.
#[napi]
pub fn mask_outline(mask: &[u8], w: u32, h: u32, mut out: Uint8ArraySlice) {
    // SAFETY: see kernels/src/node.rs.
    unsafe { out.as_mut() }.copy_from_slice(&measure::outline(mask, w as usize, h as usize));
}

/// Squared distance transform of a feature mask into `out`.
#[napi]
pub fn mask_edt(feature: &[u8], w: u32, h: u32, mut out: Float64ArraySlice) {
    // SAFETY: see kernels/src/node.rs.
    unsafe { out.as_mut() }.copy_from_slice(&measure::edt(feature, w as usize, h as usize));
}

/// Largest outline gap: `res` = [px, x, y, side (1 model, 0 reference, -1 none)]; `outline` = a's outline.
#[napi]
pub fn mask_gap(
    a: &[u8],
    b: &[u8],
    w: u32,
    h: u32,
    mut res: Float64ArraySlice,
    mut outline: Uint8ArraySlice,
) {
    let (g, oa) = measure::largest_gap(a, b, w as usize, h as usize);
    // SAFETY: see kernels/src/node.rs.
    let (res, outline) = unsafe { (res.as_mut(), outline.as_mut()) };
    outline.copy_from_slice(&oa);
    match g {
        Some(g) => res.copy_from_slice(&[
            g.px,
            g.x as f64,
            g.y as f64,
            if g.on_model { 1.0 } else { 0.0 },
        ]),
        None => res.copy_from_slice(&[0.0, 0.0, 0.0, -1.0]),
    }
}

/// The lit pass (shade.rs): `params` as `shade::Lit::parse` reads it; the shadow tree may be
/// empty (no shadows). Writes `out` (w x h RGBA) and returns the covered samples.
#[napi]
#[allow(clippy::too_many_arguments)]
pub fn shade_lit(
    pos: &[f64],
    tri: &[u32],
    nrm: &[f64],
    col: &[f64],
    lines: &[f64],
    view_proj: &[f64],
    params: &[f64],
    boxes: &[f64],
    node: &[i32],
    tv: &[f64],
    w: u32,
    h: u32,
    tile: u32,
    threads: u32,
    mut out: Uint8ArraySlice,
) -> napi::Result<f64> {
    // SAFETY: see kernels/src/node.rs.
    let out = unsafe { out.as_mut() };
    let err = |e: String| napi::Error::from_reason(format!("shade: {e}"));
    let l = crate::shade::Lit::parse(params).map_err(err)?;
    let m = crate::shade::Mesh {
        pos,
        tri,
        nrm,
        col,
        lines,
    };
    let tree = kernels::occl::Tree { boxes, node, tv };
    let tree = if node.is_empty() { None } else { Some(&tree) };
    crate::shade::check(&m, view_proj.len(), tree, w, h, out.len()).map_err(err)?;
    if let Some(t) = tree {
        kernels::occl::check(t);
    }
    let n = crate::shade::draw(
        &m,
        view_proj,
        &l,
        tree,
        w as usize,
        h as usize,
        tile as usize,
        threads as usize,
        None,
        out,
    );
    Ok(n as f64)
}

/// The lit pass with a surface (pbr.rs): uv, tangents, material per triangle, the materials,
/// `extra` as `pbr::Extra::parse` reads it, four maps (RGBA bytes, borrowed; empty: none), the
/// prefiltered environment (empty: none), the contact grid (empty: none) and the triangle of each
/// shadow tree item (empty: whole triangles cast).
#[napi]
#[allow(clippy::too_many_arguments)]
pub fn shade_surface(
    pos: &[f64],
    tri: &[u32],
    nrm: &[f64],
    col: &[f64],
    lines: &[f64],
    view_proj: &[f64],
    params: &[f64],
    boxes: &[f64],
    node: &[i32],
    tv: &[f64],
    uv: &[f64],
    tan: &[f64],
    mat_of: &[u32],
    mats: &[f64],
    extra: &[f64],
    map_base: &[u8],
    map_mr: &[u8],
    map_emissive: &[u8],
    map_normal: &[u8],
    env: &[f32],
    contact: &[f32],
    shadow_of: &[i32],
    w: u32,
    h: u32,
    tile: u32,
    threads: u32,
    mut out: Uint8ArraySlice,
) -> napi::Result<f64> {
    // SAFETY: see kernels/src/node.rs.
    let out = unsafe { out.as_mut() };
    let err = |e: String| napi::Error::from_reason(format!("shade: {e}"));
    let l = crate::shade::Lit::parse(params).map_err(err)?;
    let m = crate::shade::Mesh {
        pos,
        tri,
        nrm,
        col,
        lines,
    };
    let tree = kernels::occl::Tree { boxes, node, tv };
    let tree = if node.is_empty() { None } else { Some(&tree) };
    crate::shade::check(&m, view_proj.len(), tree, w, h, out.len()).map_err(err)?;
    if let Some(t) = tree {
        kernels::occl::check(t);
    }
    let s = crate::pbr::Surface::build(
        crate::pbr::SurfaceIn {
            uv,
            tan,
            mat_of,
            mats,
            extra,
            maps: [map_base, map_mr, map_emissive, map_normal],
            env,
            contact,
            shadow_of,
        },
        tri.len() / 3,
    )
    .map_err(err)?;
    let n = crate::shade::draw(
        &m,
        view_proj,
        &l,
        tree,
        w as usize,
        h as usize,
        tile as usize,
        threads as usize,
        Some(&s),
        out,
    );
    Ok(n as f64)
}

/// The environment prefilter (pbr.rs): a base cube (6 x 256 x 256 rgb, linear) into `out`
/// (`envLength()` floats: levels, irradiance, DFG).
#[napi]
pub fn env_prefilter(base: &[f32], threads: u32, mut out: Float32ArraySlice) -> napi::Result<()> {
    let s = crate::pbr::ENV_SIZE;
    if base.len() != 6 * s * s * 3 {
        return Err(napi::Error::from_reason(format!(
            "prefilter: base of {} floats, not {}",
            base.len(),
            6 * s * s * 3
        )));
    }
    // SAFETY: see kernels/src/node.rs.
    let out = unsafe { out.as_mut() };
    if out.len() != crate::pbr::env_len() {
        return Err(napi::Error::from_reason(format!(
            "prefilter: output of {} floats, not {}",
            out.len(),
            crate::pbr::env_len()
        )));
    }
    crate::pbr::prefilter(base, threads as usize, out);
    Ok(())
}

/// Floats in a prefiltered environment.
#[napi]
pub fn env_length() -> u32 {
    crate::pbr::env_len() as u32
}
