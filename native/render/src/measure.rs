//! Numbers measured on masks: outline, exact distance transform, largest outline gap. Ports of
//! `outlineOf`, `edt` and `largestGap` in `src/core3d/look/page/studio.js`, with the same f64
//! operations in the same order, so on the same masks they give the same numbers.

/// Outline pixels of a mask: set pixels on the picture border or with an unset 4-neighbour.
pub fn outline(mask: &[u8], w: usize, h: usize) -> Vec<u8> {
    let mut o = vec![0u8; w * h];
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            if mask[i] == 0 {
                continue;
            }
            if x == 0
                || y == 0
                || x == w - 1
                || y == h - 1
                || mask[i - 1] == 0
                || mask[i + 1] == 0
                || mask[i - w] == 0
                || mask[i + w] == 0
            {
                o[i] = 1;
            }
        }
    }
    o
}

const INF: f64 = 1e20;

/// Exact squared Euclidean distance to the nearest set pixel (Felzenszwalb and Huttenlocher).
pub fn edt(feature: &[u8], w: usize, h: usize) -> Vec<f64> {
    let mut d: Vec<f64> = feature
        .iter()
        .map(|&f| if f != 0 { 0.0 } else { INF })
        .collect();
    let n = w.max(h);
    let mut f = vec![0.0f64; n];
    let mut out = vec![0.0f64; n];
    let mut v = vec![0i64; n];
    let mut z = vec![0.0f64; n + 1];
    let pass = |len: usize, f: &[f64], out: &mut [f64], v: &mut [i64], z: &mut [f64]| {
        let mut k: usize = 0;
        v[0] = 0;
        z[0] = -INF;
        z[1] = INF;
        let par = |q: i64, vk: i64, f: &[f64]| {
            let (qf, vf) = (q as f64, vk as f64);
            (f[q as usize] + qf * qf - (f[vk as usize] + vf * vf)) / (2.0 * qf - 2.0 * vf)
        };
        for q in 1..len as i64 {
            let mut s = par(q, v[k], f);
            while s <= z[k] {
                k -= 1;
                s = par(q, v[k], f);
            }
            k += 1;
            v[k] = q;
            z[k] = s;
            z[k + 1] = INF;
        }
        k = 0;
        for q in 0..len {
            while z[k + 1] < q as f64 {
                k += 1;
            }
            let dq = (q as i64 - v[k]) as f64;
            out[q] = dq * dq + f[v[k] as usize];
        }
    };
    for x in 0..w {
        for y in 0..h {
            f[y] = d[y * w + x];
        }
        pass(h, &f, &mut out, &mut v, &mut z);
        for y in 0..h {
            d[y * w + x] = out[y];
        }
    }
    for y in 0..h {
        f[..w].copy_from_slice(&d[y * w..y * w + w]);
        pass(w, &f, &mut out, &mut v, &mut z);
        d[y * w..y * w + w].copy_from_slice(&out[..w]);
    }
    d
}

/// The largest distance from an outline pixel of one mask to the other's outline, both ways.
#[derive(Clone, Debug, PartialEq)]
pub struct Gap {
    pub px: f64,
    pub x: usize,
    pub y: usize,
    /// true: a model (first mask) outline pixel away from the reference; false: the other way.
    pub on_model: bool,
}

/// `largestGap(a, b)`; None when either mask has no outline. Also returns `a`'s outline.
pub fn largest_gap(a: &[u8], b: &[u8], w: usize, h: usize) -> (Option<Gap>, Vec<u8>) {
    let oa = outline(a, w, h);
    let ob = outline(b, w, h);
    let da = edt(&oa, w, h);
    let db = edt(&ob, w, h);
    let mut best = Gap {
        px: 0.0,
        x: 0,
        y: 0,
        on_model: true,
    };
    let (mut any_a, mut any_b) = (false, false);
    for i in 0..w * h {
        if oa[i] != 0 {
            any_a = true;
            if db[i] > best.px * best.px {
                best = Gap {
                    px: db[i].sqrt(),
                    x: i % w,
                    y: i / w,
                    on_model: true,
                };
            }
        }
        if ob[i] != 0 {
            any_b = true;
            if da[i] > best.px * best.px {
                best = Gap {
                    px: da[i].sqrt(),
                    x: i % w,
                    y: i / w,
                    on_model: false,
                };
            }
        }
    }
    (if any_a && any_b { Some(best) } else { None }, oa)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edt_matches_brute_force() {
        let (w, h) = (23, 17);
        let mut f = vec![0u8; w * h];
        for &(x, y) in &[(3, 4), (20, 1), (11, 15), (0, 0)] {
            f[y * w + x] = 1;
        }
        let d = edt(&f, w, h);
        for y in 0..h {
            for x in 0..w {
                let mut best = f64::INFINITY;
                for yy in 0..h {
                    for xx in 0..w {
                        if f[yy * w + xx] != 0 {
                            let dx = x as f64 - xx as f64;
                            let dy = y as f64 - yy as f64;
                            best = best.min(dx * dx + dy * dy);
                        }
                    }
                }
                assert_eq!(d[y * w + x], best);
            }
        }
    }

    #[test]
    fn gap_of_shifted_squares() {
        let (w, h) = (30, 30);
        let sq = |x0: usize| {
            let mut m = vec![0u8; w * h];
            for y in 5..20 {
                for x in x0..x0 + 10 {
                    m[y * w + x] = 1;
                }
            }
            m
        };
        let (g, _) = largest_gap(&sq(5), &sq(8), w, h);
        assert_eq!(g.unwrap().px, 3.0);
    }
}
