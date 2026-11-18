//! JavaScript number semantics where Rust's differ.

/// `Math.min(a, b)`: NaN if either is NaN; -0 is below +0.
#[inline]
pub fn min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == b {
        if a.is_sign_negative() {
            a
        } else {
            b
        }
    } else if a < b {
        a
    } else {
        b
    }
}

/// `Math.max(a, b)`: NaN if either is NaN; +0 is above -0.
#[inline]
pub fn max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == b {
        if a.is_sign_negative() {
            b
        } else {
            a
        }
    } else if a > b {
        a
    } else {
        b
    }
}

/// `Math.hypot` as V8 computes it (builtins `math.tq`): absolute values, Infinity before
/// NaN, scaled by the largest, then a compensated (Kahan) sum of squares in argument order.
pub fn hypot(v: &[f64]) -> f64 {
    let mut mx = 0.0f64;
    let mut nan = false;
    let mut abs = [0.0f64; 4];
    for (i, x) in v.iter().enumerate() {
        let a = x.abs();
        abs[i] = a;
        if a.is_nan() {
            nan = true;
        } else if a > mx {
            mx = a;
        }
    }
    if mx == f64::INFINITY {
        return f64::INFINITY;
    }
    if nan {
        return f64::NAN;
    }
    if mx == 0.0 {
        return 0.0;
    }
    let mut sum = 0.0f64;
    let mut comp = 0.0f64;
    for a in abs.iter().take(v.len()) {
        let n = a / mx;
        let s = n * n - comp;
        let p = sum + s;
        comp = (p - sum) - s;
        sum = p;
    }
    sum.sqrt() * mx
}

#[inline]
pub fn hypot2(a: f64, b: f64) -> f64 {
    hypot(&[a, b])
}

#[inline]
pub fn hypot3(a: f64, b: f64, c: f64) -> f64 {
    hypot(&[a, b, c])
}

/// ECMAScript ToInt32 (what storing a number in an `Int32Array` does).
pub fn to_int32(x: f64) -> i32 {
    if !x.is_finite() || x == 0.0 {
        return 0;
    }
    let m = x.trunc().rem_euclid(4294967296.0);
    (m as u64 as u32) as i32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn min_max_zero_and_nan() {
        assert!(min(0.0, -0.0).is_sign_negative());
        assert!(min(-0.0, 0.0).is_sign_negative());
        assert!(!max(0.0, -0.0).is_sign_negative());
        assert!(min(1.0, f64::NAN).is_nan());
        assert!(max(f64::NAN, 1.0).is_nan());
    }

    #[test]
    fn int32() {
        assert_eq!(to_int32(2147483648.0), -2147483648);
        assert_eq!(to_int32(-1.5), -1);
        assert_eq!(to_int32(f64::INFINITY), 0);
        assert_eq!(to_int32(4294967297.0), 1);
    }

    #[test]
    fn hypot_special() {
        assert_eq!(hypot3(3.0, 4.0, 0.0), 5.0);
        assert_eq!(hypot2(f64::NAN, f64::INFINITY), f64::INFINITY);
        assert!(hypot2(f64::NAN, 1.0).is_nan());
        assert_eq!(hypot2(0.0, -0.0).to_bits(), 0);
    }
}
