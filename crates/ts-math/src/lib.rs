use wasm_bindgen::prelude::*;

/// Apply the first three rows of a 4x4 matrix to (x, y, z, 1).
/// The final row computes the homogeneous w coordinate, which this XYZ result omits.
#[wasm_bindgen]
pub fn transform_vector(
    x: f32,
    y: f32,
    z: f32,
    m00: f32,
    m01: f32,
    m02: f32,
    m03: f32,
    m10: f32,
    m11: f32,
    m12: f32,
    m13: f32,
    m20: f32,
    m21: f32,
    m22: f32,
    m23: f32,
    _m30: f32,
    _m31: f32,
    _m32: f32,
    _m33: f32,
) -> Vec<f32> {
    let rx = m00 * x + m01 * y + m02 * z + m03;
    let ry = m10 * x + m11 * y + m12 * z + m13;
    let rz = m20 * x + m21 * y + m22 * z + m23;
    vec![rx, ry, rz]
}

/// Cross product of two 3D vectors
#[wasm_bindgen]
pub fn cross_product(ax: f32, ay: f32, az: f32, bx: f32, by: f32, bz: f32) -> Vec<f32> {
    vec![ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx]
}

/// Normalize a 3D vector
#[wasm_bindgen]
pub fn normalize(x: f32, y: f32, z: f32) -> Vec<f32> {
    let len = (x * x + y * y + z * z).sqrt();
    if len > 0.0 {
        vec![x / len, y / len, z / len]
    } else {
        vec![0.0, 0.0, 0.0]
    }
}

/// Dot product of two 3D vectors
#[wasm_bindgen]
pub fn dot_product(ax: f32, ay: f32, az: f32, bx: f32, by: f32, bz: f32) -> f32 {
    ax * bx + ay * by + az * bz
}

/// Distance between two 3D points
#[wasm_bindgen]
pub fn distance(ax: f32, ay: f32, az: f32, bx: f32, by: f32, bz: f32) -> f32 {
    let dx = ax - bx;
    let dy = ay - by;
    let dz = az - bz;
    (dx * dx + dy * dy + dz * dz).sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn approx(a: f32, b: f32) {
        assert!((a - b).abs() < 1e-5, "{a} != {b}");
    }

    #[test]
    fn dot_product_exact_for_integers() {
        approx(dot_product(1.0, 2.0, 3.0, 4.0, 5.0, 6.0), 32.0);
        approx(dot_product(1.0, 0.0, 0.0, 0.0, 1.0, 0.0), 0.0);
    }

    #[test]
    fn distance_3_4_5_triangle() {
        approx(distance(0.0, 0.0, 0.0, 3.0, 4.0, 0.0), 5.0);
        approx(distance(1.0, 1.0, 1.0, 1.0, 1.0, 1.0), 0.0);
    }

    #[test]
    fn normalize_3_4_5() {
        let v = normalize(3.0, 4.0, 0.0);
        approx(v[0], 0.6);
        approx(v[1], 0.8);
        approx(v[2], 0.0);
    }

    #[test]
    fn normalize_zero_vector_is_zero_not_nan() {
        assert_eq!(normalize(0.0, 0.0, 0.0), vec![0.0, 0.0, 0.0]);
    }

    #[test]
    fn cross_product_axes() {
        assert_eq!(
            cross_product(1.0, 0.0, 0.0, 0.0, 1.0, 0.0),
            vec![0.0, 0.0, 1.0]
        );
        assert_eq!(
            cross_product(0.0, 1.0, 0.0, 0.0, 0.0, 1.0),
            vec![1.0, 0.0, 0.0]
        );
        // Anti-commutative.
        assert_eq!(
            cross_product(0.0, 1.0, 0.0, 1.0, 0.0, 0.0),
            vec![0.0, 0.0, -1.0]
        );
    }

    #[test]
    fn transform_vector_translation() {
        // Row-major identity + translation column (10,20,30).
        let v = transform_vector(
            1.0, 2.0, 3.0, //
            1.0, 0.0, 0.0, 10.0, //
            0.0, 1.0, 0.0, 20.0, //
            0.0, 0.0, 1.0, 30.0, //
            0.0, 0.0, 0.0, 1.0,
        );
        assert_eq!(v, vec![11.0, 22.0, 33.0]);
    }

    #[test]
    fn transform_vector_rotation_then_translation() {
        // Rz(90°) then translate (1,2,3): (1,0,0) -> (0,1,0) -> (1,3,3).
        let v = transform_vector(
            1.0, 0.0, 0.0, //
            0.0, -1.0, 0.0, 1.0, //
            1.0, 0.0, 0.0, 2.0, //
            0.0, 0.0, 1.0, 3.0, //
            0.0, 0.0, 0.0, 1.0,
        );
        assert_eq!(v, vec![1.0, 3.0, 3.0]);
    }
}
