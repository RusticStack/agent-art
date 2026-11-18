//! Linear blend skinning with correctives: the port of `skinCorrectedAt` and of
//! `skinLinear(withCorrectives(...))` in `src/core3d/rig/corrective.ts`.

/// Influences per vertex (`INFLUENCES` in `rig/weights.ts`).
pub const INFLUENCES: usize = 4;

/// The inputs of one skinning call, all flat arrays.
pub struct SkinIn<'a> {
    /// Rest positions, 3 per vertex.
    pub rest: &'a [f64],
    /// Corrective offsets, corrective after corrective, each 3 per vertex.
    pub offsets: &'a [f64],
    /// One weight per corrective; 0 or NaN leaves it off.
    pub weights: &'a [f64],
    /// Bone per influence (negative: none), 4 per vertex.
    pub joints: &'a [i16],
    /// Share per influence, 4 per vertex.
    pub shares: &'a [f64],
    /// Rest-to-posed rotation per bone (x, y, z, w).
    pub bone_q: &'a [f64],
    /// Rest-to-posed translation per bone.
    pub bone_t: &'a [f64],
}

#[inline]
fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// One vertex: correctives added to the rest point, then the linear blend.
#[inline]
pub fn skin_vertex(s: &SkinIn, v: usize) -> [f64; 3] {
    let n3 = s.rest.len();
    let mut p = [0.0f64; 3];
    for (a, pa) in p.iter_mut().enumerate() {
        let i = 3 * v + a;
        let mut x = s.rest[i];
        for (k, &w) in s.weights.iter().enumerate() {
            if w == 0.0 || w.is_nan() {
                continue;
            }
            x += s.offsets[k * n3 + i] * w;
        }
        *pa = x;
    }
    let mut q = [0.0f64; 3];
    for k in 0..INFLUENCES {
        let b = s.joints[v * INFLUENCES + k];
        if b < 0 {
            continue;
        }
        let b = b as usize;
        let r = [s.bone_q[b * 4], s.bone_q[b * 4 + 1], s.bone_q[b * 4 + 2], s.bone_q[b * 4 + 3]];
        let u = [r[0], r[1], r[2]];
        let c1 = cross(u, p);
        let c2 = cross(u, c1);
        let rot = [
            p[0] + 2.0 * (r[3] * c1[0] + c2[0]),
            p[1] + 2.0 * (r[3] * c1[1] + c2[1]),
            p[2] + 2.0 * (r[3] * c1[2] + c2[2]),
        ];
        let moved = [rot[0] + s.bone_t[b * 3], rot[1] + s.bone_t[b * 3 + 1], rot[2] + s.bone_t[b * 3 + 2]];
        let sh = s.shares[v * INFLUENCES + k];
        q = [q[0] + moved[0] * sh, q[1] + moved[1] * sh, q[2] + moved[2] * sh];
    }
    q
}

/// Skins the listed vertices (all when `verts` is None) into `out` (3 per vertex of the whole
/// mesh; other vertices are left as they are).
pub fn skin_into(s: &SkinIn, verts: Option<&[u32]>, out: &mut [f64]) {
    let mut put = |v: usize| {
        let q = skin_vertex(s, v);
        out[3 * v] = q[0];
        out[3 * v + 1] = q[1];
        out[3 * v + 2] = q[2];
    };
    match verts {
        Some(list) => list.iter().for_each(|&v| put(v as usize)),
        None => (0..s.rest.len() / 3).for_each(put),
    }
}
