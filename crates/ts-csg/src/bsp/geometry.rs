pub(super) type V3 = [f32; 3];
pub(super) type Tri = [u32; 3];
pub(super) type Plane = ([f32; 3], f32);

pub(super) const EPSILON: f32 = 1e-5;

// ── Vector helpers ──

pub(super) fn v3_sub(a: &V3, b: &V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
pub(super) fn v3_scale(a: &V3, s: f32) -> V3 {
    [a[0] * s, a[1] * s, a[2] * s]
}
pub(super) fn v3_dot(a: &V3, b: &V3) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
pub(super) fn v3_cross(a: &V3, b: &V3) -> V3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
pub(super) fn v3_normalize(v: &V3) -> V3 {
    let len = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
    if len < EPSILON * EPSILON {
        [0.0, 0.0, 0.0]
    } else {
        [v[0] / len, v[1] / len, v[2] / len]
    }
}
fn v3_lerp(a: &V3, b: &V3, t: f32) -> V3 {
    [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
    ]
}

// ── Plane helpers ──

pub(super) fn point_plane_dist(point: &V3, plane: &Plane) -> f32 {
    v3_dot(point, &plane.0) - plane.1
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Side {
    Front,
    Back,
    Coplanar,
}

pub(super) fn classify_point(point: &V3, plane: &Plane) -> Side {
    let d = point_plane_dist(point, plane);
    if d > EPSILON {
        Side::Front
    } else if d < -EPSILON {
        Side::Back
    } else {
        Side::Coplanar
    }
}

pub(super) fn plane_from_triangle(a: &V3, b: &V3, c: &V3) -> Plane {
    let normal = v3_normalize(&v3_cross(&v3_sub(b, a), &v3_sub(c, a)));
    let offset = v3_dot(&normal, a);
    (normal, offset)
}

// ── Polygon ──

#[derive(Debug, Clone)]
pub struct Polygon {
    pub vertices: [V3; 3],
    pub plane: Plane,
}

impl Polygon {
    pub(super) fn new(a: V3, b: V3, c: V3) -> Self {
        let plane = plane_from_triangle(&a, &b, &c);
        Self {
            vertices: [a, b, c],
            plane,
        }
    }
    pub fn flip(&self) -> Self {
        Self::new(self.vertices[2], self.vertices[1], self.vertices[0])
    }
    pub(super) fn split(&self, plane: &Plane) -> (Vec<Polygon>, Vec<Polygon>, Vec<Polygon>) {
        let sides: Vec<Side> = self
            .vertices
            .iter()
            .map(|v| classify_point(v, plane))
            .collect();
        let all_coplanar = sides.iter().all(|s| *s == Side::Coplanar);
        if all_coplanar {
            // All vertices lie on the plane. Route to front/back based on
            // normal direction so the polygon continues being clipped against
            // other planes deeper in the tree.
            let d = v3_dot(&self.plane.0, &plane.0);
            return if d > 0.0 {
                (vec![self.clone()], vec![], vec![])
            } else if d < 0.0 {
                (vec![], vec![self.clone()], vec![])
            } else {
                (vec![], vec![], vec![self.clone()])
            };
        }
        if sides.iter().all(|s| *s == Side::Front) {
            return (vec![self.clone()], vec![], vec![]);
        }
        if sides.iter().all(|s| *s == Side::Back) {
            return (vec![], vec![self.clone()], vec![]);
        }

        let mut front_verts = Vec::new();
        let mut back_verts = Vec::new();
        for i in 0..3 {
            let j = (i + 1) % 3;
            let (vi, vj) = (&self.vertices[i], &self.vertices[j]);
            let (si, sj) = (sides[i], sides[j]);
            if si != Side::Back {
                front_verts.push(*vi);
            }
            if si != Side::Front {
                back_verts.push(*vi);
            }
            if (si == Side::Front && sj == Side::Back) || (si == Side::Back && sj == Side::Front) {
                let t = point_plane_dist(vi, plane)
                    / (point_plane_dist(vi, plane) - point_plane_dist(vj, plane));
                let inter = v3_lerp(vi, vj, t);
                front_verts.push(inter);
                back_verts.push(inter);
            }
        }

        let mut front_polys = Vec::new();
        let mut back_polys = Vec::new();
        if front_verts.len() >= 3 {
            let a = front_verts[0];
            for i in 1..front_verts.len() - 1 {
                front_polys.push(Polygon::new(a, front_verts[i], front_verts[i + 1]));
            }
        }
        if back_verts.len() >= 3 {
            let a = back_verts[0];
            for i in 1..back_verts.len() - 1 {
                back_polys.push(Polygon::new(a, back_verts[i], back_verts[i + 1]));
            }
        }
        (front_polys, back_polys, vec![])
    }
}

pub(super) fn bounds(polygons: &[Polygon]) -> (V3, V3) {
    let mut lo = [f32::INFINITY; 3];
    let mut hi = [f32::NEG_INFINITY; 3];
    for poly in polygons {
        for v in &poly.vertices {
            for i in 0..3 {
                lo[i] = lo[i].min(v[i]);
                hi[i] = hi[i].max(v[i]);
            }
        }
    }
    (lo, hi)
}

pub(super) fn bbox_diagonal(polygons: &[Polygon]) -> f32 {
    let (lo, hi) = bounds(polygons);
    if lo.iter().any(|x| !x.is_finite()) {
        return 1.0;
    }
    let d = v3_sub(&hi, &lo);
    let diag = v3_dot(&d, &d).sqrt();
    if diag > 0.0 && diag.is_finite() {
        diag
    } else {
        1.0
    }
}
