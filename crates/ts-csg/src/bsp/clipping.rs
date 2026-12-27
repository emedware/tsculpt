use super::geometry::{point_plane_dist, v3_dot, Plane, EPSILON, V3};
use super::tree::BspNode;
use super::Polygon;

pub(super) fn is_convex_polys(polygons: &[Polygon]) -> bool {
    for plane_poly in polygons {
        for poly in polygons {
            for vertex in &poly.vertices {
                if point_plane_dist(vertex, &plane_poly.plane) > EPSILON {
                    return false;
                }
            }
        }
    }
    true
}

/// True when every vertex of `poly` lies on `plane` (within EPSILON).
pub(super) fn is_coplanar_with(poly: &Polygon, plane: &Plane) -> bool {
    poly.vertices
        .iter()
        .all(|v| point_plane_dist(v, plane).abs() <= EPSILON)
}

/// Which coincident faces this operand contributes to the result.
#[derive(Clone, Copy)]
pub(crate) enum Boundary {
    Same,
    Opposite,
    Neither,
}

impl Boundary {
    pub(super) fn keeps(self, normal_dot: f32) -> bool {
        match self {
            Self::Same => normal_dot > 0.0,
            Self::Opposite => normal_dot < 0.0,
            Self::Neither => false,
        }
    }
}

/// Clip against every cutter plane before deciding ownership of a shared face.
pub(super) fn clip_outside_convex(
    polygons: &[Polygon],
    cutter: &[Polygon],
    boundary: Boundary,
) -> Vec<Polygon> {
    let mut remaining = polygons.to_vec();
    let mut outside = Vec::new();

    for cutter_poly in cutter {
        let mut next_remaining = Vec::new();

        for poly in remaining {
            let (front, back, coplanar) = poly.split(&cutter_poly.plane);
            for f in front {
                if is_coplanar_with(&f, &cutter_poly.plane) {
                    next_remaining.push(f);
                } else {
                    outside.push(f);
                }
            }
            next_remaining.extend(back);
            next_remaining.extend(coplanar);
        }

        remaining = next_remaining;
        if remaining.is_empty() {
            break;
        }
    }

    if !matches!(boundary, Boundary::Neither) {
        for poly in remaining {
            if cutter.iter().any(|c| {
                is_coplanar_with(&poly, &c.plane)
                    && boundary.keeps(v3_dot(&poly.plane.0, &c.plane.0))
            }) {
                outside.push(poly);
            }
        }
    }

    outside
}

/// Polygons of `polygons` inside the convex solid enclosed by `clipper`.
/// With `keep_coplanar_same`, same-normal coincident fragments continue
/// clipping (they are on the inside boundary, e.g. the shared face planes
/// of an intersection) and survive at the end; without it they are dropped
/// (difference hole walls, and the second operand of an intersection whose
/// coincident faces are already supplied by the first).
pub(super) fn clip_inside_convex(
    polygons: &[Polygon],
    clipper: &[Polygon],
    keep_coplanar_same: bool,
) -> Vec<Polygon> {
    let mut remaining = polygons.to_vec();

    for clipper_poly in clipper {
        let mut next_remaining = Vec::new();

        for poly in remaining {
            if is_coplanar_with(&poly, &clipper_poly.plane) {
                if keep_coplanar_same && v3_dot(&poly.plane.0, &clipper_poly.plane.0) > 0.0 {
                    next_remaining.push(poly);
                }
            } else {
                let (_, back, _) = poly.split(&clipper_poly.plane);
                next_remaining.extend(back);
            }
        }

        remaining = next_remaining;
        if remaining.is_empty() {
            break;
        }
    }

    remaining
}

/// Polygons of `polygons` inside the (possibly non-convex) solid enclosed
/// by `clipper`, dropping coincident faces. `clip_inside_convex` treats
/// the clipper as an intersection of half-spaces, which is only the solid
/// when the clipper is convex; for a non-convex clipper the infinite
/// planes of reflex faces slice away parts of the solid (e.g. the cap a
/// box cutter leaves on a socketed hub), so route those planes through a
/// BSP tree of the clipper instead.
pub(super) fn clip_inside_solid(polygons: &[Polygon], clipper: &[Polygon]) -> Vec<Polygon> {
    if is_convex_polys(clipper) {
        return clip_inside_convex(polygons, clipper, false);
    }
    match BspNode::build(clipper.to_vec()) {
        Some(tree) => tree.clip_polygons(polygons, true, Boundary::Neither),
        None => Vec::new(),
    }
}

/// Split polygons into connected components via vertex sharing.
pub(super) fn split_into_components(polygons: &[Polygon]) -> Vec<Vec<Polygon>> {
    if polygons.is_empty() {
        return vec![];
    }
    let n = polygons.len();
    let mut parent: Vec<usize> = (0..n).collect();
    fn dsu_find(parent: &mut [usize], x: usize) -> usize {
        if parent[x] != x {
            parent[x] = dsu_find(parent, parent[x]);
        }
        parent[x]
    }
    let union = |parent: &mut [usize], a: usize, b: usize| {
        let ra = dsu_find(parent, a);
        let rb = dsu_find(parent, b);
        if ra != rb {
            parent[ra] = rb;
        }
    };
    let inv_eps = 1.0 / EPSILON;
    let mut vertex_faces: std::collections::HashMap<(i64, i64, i64), Vec<usize>> =
        std::collections::HashMap::new();
    for (fi, poly) in polygons.iter().enumerate() {
        for v in &poly.vertices {
            let key = (
                (v[0] * inv_eps).round() as i64,
                (v[1] * inv_eps).round() as i64,
                (v[2] * inv_eps).round() as i64,
            );
            vertex_faces.entry(key).or_default().push(fi);
        }
    }
    for faces in vertex_faces.values() {
        for w in faces.windows(2) {
            union(&mut parent, w[0], w[1]);
        }
    }
    let mut groups: std::collections::HashMap<usize, Vec<Polygon>> =
        std::collections::HashMap::new();
    for (fi, poly) in polygons.iter().enumerate() {
        let root = dsu_find(&mut parent, fi);
        groups.entry(root).or_default().push(poly.clone());
    }
    // HashMap iteration order varies per process, which made the
    // sequential decomposed difference nondeterministic. Order components
    // by geometry (lexicographic minimum vertex, then centroid, then size)
    // so equivalent cutter orders produce identical clipping sequences.
    let mut components: Vec<Vec<Polygon>> = groups.into_values().collect();
    let cmp3 = |a: &V3, b: &V3| {
        a[0].total_cmp(&b[0])
            .then(a[1].total_cmp(&b[1]))
            .then(a[2].total_cmp(&b[2]))
    };
    let component_key = |comp: &[Polygon]| {
        let mut min_v = [f32::INFINITY; 3];
        let mut sum = [0.0f32; 3];
        let mut count = 0f32;
        for poly in comp {
            for v in &poly.vertices {
                if cmp3(v, &min_v) == std::cmp::Ordering::Less {
                    min_v = *v;
                }
                for i in 0..3 {
                    sum[i] += v[i];
                }
                count += 1.0;
            }
        }
        let centroid = [sum[0] / count, sum[1] / count, sum[2] / count];
        (min_v, centroid, comp.len())
    };
    components.sort_by(|a, b| {
        let (amin, acent, alen) = component_key(a);
        let (bmin, bcent, blen) = component_key(b);
        cmp3(&amin, &bmin)
            .then(cmp3(&acent, &bcent))
            .then(alen.cmp(&blen))
    });
    components
}
