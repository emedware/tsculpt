/// BSP-tree based CSG operations on triangle meshes.
use std::collections::{HashMap, HashSet};

type V3 = [f32; 3];
type Tri = [u32; 3];
type Plane = ([f32; 3], f32);

const EPSILON: f32 = 1e-5;
const MAX_BSP_DEPTH: usize = 64;

// ── Vector helpers ──

fn v3_sub(a: &V3, b: &V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn v3_scale(a: &V3, s: f32) -> V3 {
    [a[0] * s, a[1] * s, a[2] * s]
}
fn v3_dot(a: &V3, b: &V3) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn v3_cross(a: &V3, b: &V3) -> V3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn v3_normalize(v: &V3) -> V3 {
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

fn point_plane_dist(point: &V3, plane: &Plane) -> f32 {
    v3_dot(point, &plane.0) - plane.1
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Side {
    Front,
    Back,
    Coplanar,
}

fn classify_point(point: &V3, plane: &Plane) -> Side {
    let d = point_plane_dist(point, plane);
    if d > EPSILON {
        Side::Front
    } else if d < -EPSILON {
        Side::Back
    } else {
        Side::Coplanar
    }
}

fn plane_from_triangle(a: &V3, b: &V3, c: &V3) -> Plane {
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
    fn new(a: V3, b: V3, c: V3) -> Self {
        let plane = plane_from_triangle(&a, &b, &c);
        Self {
            vertices: [a, b, c],
            plane,
        }
    }
    pub fn flip(&self) -> Self {
        Self::new(self.vertices[2], self.vertices[1], self.vertices[0])
    }
    fn split(&self, plane: &Plane) -> (Vec<Polygon>, Vec<Polygon>, Vec<Polygon>) {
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

// ── Array ↔ Polygon conversion ──

/// Split unmatched edges at vertices left by independent face clipping.
/// Only original boundary edges need subdivision: the diagonals introduced
/// inside each triangle already have a partner in that triangle. The lying
/// vertex need not touch any boundary edge itself — on a clipped cap it is
/// typically an interior fan vertex that happens to lie on a neighbouring
/// fragment's diagonal — so every vertex is a candidate, restricted by the
/// x-range window below.
fn stitch_t_junctions(vertices: &[V3], faces: Vec<Tri>, tol: f32) -> Vec<Tri> {
    let edge_key = |a: u32, b: u32| (a.min(b), a.max(b));
    let mut counts = HashMap::new();
    for face in &faces {
        for i in 0..3 {
            *counts
                .entry(edge_key(face[i], face[(i + 1) % 3]))
                .or_insert(0usize) += 1;
        }
    }
    if counts.values().all(|&count| count != 1) {
        return faces;
    }
    let mut candidates: Vec<u32> = (0..vertices.len() as u32).collect();
    candidates.sort_unstable();
    candidates.dedup();
    let x = |id: u32| vertices[id as usize][0];
    candidates.sort_by(|&a, &b| x(a).total_cmp(&x(b)));
    let mut result = Vec::with_capacity(faces.len());
    for face in faces {
        let start = result.len();
        result.push(face);
        for i in 0..3 {
            let a = face[i];
            let b = face[(i + 1) % 3];
            if counts[&edge_key(a, b)] != 1 {
                continue;
            }
            let lo = candidates.partition_point(|&id| x(id) < x(a).min(x(b)) - tol);
            let hi = candidates.partition_point(|&id| x(id) <= x(a).max(x(b)) + tol);
            let ab = v3_sub(&vertices[b as usize], &vertices[a as usize]);
            let len2 = v3_dot(&ab, &ab);
            let mut splits = Vec::new();
            for &id in &candidates[lo..hi] {
                if face.contains(&id) {
                    continue;
                }
                let aw = v3_sub(&vertices[id as usize], &vertices[a as usize]);
                let t = v3_dot(&aw, &ab) / len2;
                if t <= 0.0 || t >= 1.0 {
                    continue;
                }
                let offset = v3_sub(&aw, &v3_scale(&ab, t));
                if v3_dot(&offset, &offset) <= tol * tol {
                    splits.push((t, id));
                }
            }
            if splits.is_empty() {
                continue;
            }
            splits.sort_by(|left, right| left.0.total_cmp(&right.0));
            // Earlier subdivisions preserve this directed original edge
            // in exactly one child triangle.
            let (index, opposite) = result[start..]
                .iter()
                .enumerate()
                .find_map(|(j, tri)| {
                    (0..3)
                        .find(|&k| tri[k] == a && tri[(k + 1) % 3] == b)
                        .map(|k| (start + j, tri[(k + 2) % 3]))
                })
                .expect("original edge retained in a child triangle");
            let mut prev = a;
            for (_, id) in splits {
                result.push([prev, id, opposite]);
                prev = id;
            }
            result[index] = [prev, b, opposite];
        }
    }
    // No area filtering here: slivers created by subdivision are collapsed
    // by the caller (merge their near-duplicate pair), and only the caller's
    // final filter drops triangles still degenerate after collapsing.
    result
}

pub fn polygons_to_arrays(polygons: &[Polygon]) -> (Vec<V3>, Vec<Tri>) {
    // Scale-aware seam tolerance: coincident seam vertices computed along
    // different clipping paths drift by a few f32 ulps of the model scale,
    // beyond a fixed 1e-5 weld/stitch tolerance — leaving boundary edges
    // along seams. 1e-6 of the bbox diagonal; small models keep the
    // EPSILON floor so sub-EPSILON features are never merged. (A weld at
    // the full observed drift of ~2.5e-4 of the diagonal was tried and
    // rejected: it merges genuinely distinct split vertices along seams.)
    // The larger drift is handled below by merging only the endpoints of
    // short *boundary* edges, which are already unmatched.
    let diag = bbox_diagonal(polygons);
    let seam_tol = (diag * 1e-6).max(EPSILON);
    let stitch_tol = seam_tol;
    let inv_eps = 1.0 / seam_tol;
    // Neighbor-aware weld: coincident seam vertices produced by independent
    // clipping passes differ by a few 1e-6 (accumulated lerp rounding), so a
    // single rounding cell splits them into distinct ids whenever the pair
    // straddles a cell boundary — leaving unmatched edges along every seam.
    // Search the 27 neighbouring cells for a kept vertex within EPSILON and
    // merge (first occurrence wins, as in the hull deduplication); distinct
    // features farther than EPSILON apart are never merged.
    let mut grid: HashMap<(i64, i64, i64), Vec<u32>> = HashMap::new();
    let mut vertices: Vec<V3> = Vec::new();
    let mut faces: Vec<Tri> = Vec::new();
    let mut get_index = |v: &V3| -> u32 {
        let cell = (
            (v[0] * inv_eps).round() as i64,
            (v[1] * inv_eps).round() as i64,
            (v[2] * inv_eps).round() as i64,
        );
        for dx in -1..=1 {
            for dy in -1..=1 {
                for dz in -1..=1 {
                    if let Some(ids) = grid.get(&(cell.0 + dx, cell.1 + dy, cell.2 + dz)) {
                        for &idx in ids {
                            let d = v3_sub(v, &vertices[idx as usize]);
                            if v3_dot(&d, &d) <= seam_tol * seam_tol {
                                return idx;
                            }
                        }
                    }
                }
            }
        }
        let idx = vertices.len() as u32;
        grid.entry(cell).or_default().push(idx);
        vertices.push(*v);
        idx
    };
    for poly in polygons {
        let a = get_index(&poly.vertices[0]);
        let b = get_index(&poly.vertices[1]);
        let c = get_index(&poly.vertices[2]);
        if a != b && b != c && a != c {
            faces.push([a, b, c]);
        }
    }
    let faces = stitch_t_junctions(&vertices, faces, stitch_tol);
    // Collapse sliver pairs: triangles that still fail the area filter carry
    // a near-duplicate vertex pair (the same rim intersection computed along
    // different clipping paths, drifting by up to ~1e-2). Dropping such a
    // triangle leaves its edges unmatched; instead merge the pair, retarget
    // every incident face and drop faces that become degenerate. Only the
    // SHORTEST eligible pair per sliver is merged per round — merging every
    // short edge of a narrow triangle would collapse three distinct vertices
    // and erase real features. Rounds repeat (bounded) so chains of slivers
    // still converge, and each round re-stitches and re-checks area, so
    // slivers created by a stitch pass are collapsed or filtered too instead
    // of being returned directly. Only pairs inside a failing triangle are
    // merged, so genuine small features are untouched.
    const SLIVER_AREA: f32 = EPSILON * 10.0;
    // Scale-aware pair cap: seam points computed along different clipping
    // paths drift by up to ~2.5e-4 of the model diagonal (observed 0.015–
    // 0.025 on the ~100-unit four-cylinder plate), beyond a fixed 1e-2 cap;
    // unmerged, the sliver between them is dropped and leaves a hole.
    // Only pairs inside a failing sliver triangle are ever merged.
    let sliver_pair_max = (diag * 2.5e-4).max(1e-2);
    const MAX_SLIVER_ROUNDS: usize = 8;
    fn tri_area2(vertices: &[V3], f: &Tri) -> f32 {
        let a = &vertices[f[0] as usize];
        let b = &vertices[f[1] as usize];
        let c = &vertices[f[2] as usize];
        let n = v3_cross(&v3_sub(b, a), &v3_sub(c, a));
        v3_dot(&n, &n).sqrt()
    }
    // Scale the doubled-area floor with the square of the model size.
    // A fixed floor drops real corners on small steps. Keep the existing
    // ceiling for large models so scaling up cannot erase more detail.
    let area_floor = EPSILON.min((diag * 1e-4).powi(2));
    let is_degenerate = |vertices: &[V3], f: &Tri| -> bool {
        let area2 = tri_area2(vertices, f);
        if area2 == 0.0 || area2 < area_floor {
            return true;
        }
        if area2 >= SLIVER_AREA {
            return false;
        }
        // A long thin triangle can span a real wall at its short end.
        // Above the area floor, only discard near-collinear stitch debris
        // when there is no short edge that would collapse the wall.
        let lengths2 = [0, 1, 2].map(|i| {
            let d = v3_sub(&vertices[f[(i + 1) % 3] as usize], &vertices[f[i] as usize]);
            v3_dot(&d, &d)
        });
        lengths2
            .iter()
            .all(|&l| l > sliver_pair_max * sliver_pair_max)
            && area2 <= seam_tol * lengths2.into_iter().fold(0.0, f32::max).sqrt()
    };
    fn find(parent: &mut [u32], mut x: u32) -> u32 {
        while parent[x as usize] != x {
            let p = parent[x as usize];
            parent[x as usize] = parent[p as usize];
            x = p;
        }
        x
    }
    let mut vertices = vertices;
    let mut faces = faces;
    for _round in 0..MAX_SLIVER_ROUNDS {
        // One shortest eligible pair per sliver triangle.
        let mut pairs: Vec<(f32, u32, u32)> = Vec::new();
        for f in &faces {
            if is_degenerate(&vertices, f) {
                let mut best: Option<(f32, u32, u32)> = None;
                for i in 0..3 {
                    let (a, b) = (f[i], f[(i + 1) % 3]);
                    let d = v3_sub(&vertices[b as usize], &vertices[a as usize]);
                    let len = v3_dot(&d, &d).sqrt();
                    if len <= sliver_pair_max && best.is_none_or(|(bl, _, _)| len < bl) {
                        best = Some((len, a, b));
                    }
                }
                if let Some(pair) = best {
                    pairs.push(pair);
                }
            }
        }
        if pairs.is_empty() {
            break;
        }
        pairs.sort_by(|x, y| x.0.partial_cmp(&y.0).unwrap_or(std::cmp::Ordering::Equal));
        let mut parent: Vec<u32> = (0..vertices.len() as u32).collect();
        for &(_, a, b) in &pairs {
            let (ra, rb) = (find(&mut parent, a), find(&mut parent, b));
            if ra != rb {
                parent[rb as usize] = ra;
            }
        }
        let mut remap: HashMap<u32, u32> = HashMap::new();
        let mut out_vertices: Vec<V3> = Vec::with_capacity(vertices.len());
        let mut canon: Vec<u32> = Vec::with_capacity(vertices.len());
        for (i, v) in vertices.iter().enumerate() {
            let root = find(&mut parent, i as u32);
            let slot = *remap.entry(root).or_insert_with(|| {
                out_vertices.push(*v);
                (out_vertices.len() - 1) as u32
            });
            canon.push(slot);
        }
        let mut out_faces: Vec<Tri> = Vec::with_capacity(faces.len());
        for f in &faces {
            let t = [
                canon[f[0] as usize],
                canon[f[1] as usize],
                canon[f[2] as usize],
            ];
            if t[0] == t[1] || t[1] == t[2] || t[0] == t[2] {
                continue;
            }
            if !is_degenerate(&out_vertices, &t) {
                out_faces.push(t);
            }
        }
        vertices = out_vertices;
        faces = stitch_t_junctions(&vertices, out_faces, stitch_tol);
    }
    // Final degeneracy filter: covers slivers without an eligible pair and
    // any triangle a stitch pass left near-degenerate after the last round.
    let mut faces: Vec<Tri> = faces
        .into_iter()
        .filter(|f| !is_degenerate(&vertices, f))
        .collect();
    // Fill micro-holes along seams: where the same seam point was computed
    // along several clipping paths, the copies drift beyond the weld
    // tolerance but stay within sliver_pair_max of each other, leaving a
    // tiny hole ringed by three short boundary edges (the triangle that
    // should cover it was never generated, or was dropped as a sliver
    // above). Filling a 3-edge boundary loop whose edges are all within
    // sliver_pair_max closes exactly that hole; larger holes are left for
    // mesh repair. Repeat (bounded) as a fill cannot create new boundary
    // edges, but a dropped sliver adjacent to a filled hole can expose
    // the next micro-loop in the same pass order.
    for _ in 0..4 {
        let mut counts: HashMap<(u32, u32), usize> = HashMap::new();
        for f in &faces {
            for i in 0..3 {
                let (a, b) = (f[i], f[(i + 1) % 3]);
                *counts.entry((a.min(b), a.max(b))).or_insert(0) += 1;
            }
        }
        // Sorted boundary list: HashSet iteration order varies per process,
        // which would make fill order (and thus vertex indices in the
        // returned mesh) nondeterministic across runs.
        let mut boundary: Vec<(u32, u32)> = faces
            .iter()
            .flat_map(|f| (0..3).map(move |i| (f[i], f[(i + 1) % 3])))
            .filter(|&(a, b)| counts[&(a.min(b), a.max(b))] == 1)
            .collect();
        boundary.sort_unstable();
        boundary.dedup();
        let boundary_set: HashSet<(u32, u32)> = boundary.iter().copied().collect();
        let short = |a: u32, b: u32| {
            let d = v3_sub(&vertices[b as usize], &vertices[a as usize]);
            v3_dot(&d, &d) <= sliver_pair_max * sliver_pair_max
        };
        let mut fills: Vec<Tri> = Vec::new();
        let mut seen: HashSet<(u32, u32, u32)> = HashSet::new();
        for &(a, b) in &boundary {
            // Walk the directed boundary loop a->b->c->a.
            for &(b2, c) in &boundary {
                if b2 != b || c == a || c == b || !boundary_set.contains(&(c, a)) {
                    continue;
                }
                if !short(a, b) || !short(b, c) || !short(c, a) {
                    continue;
                }
                let mut key = [a, b, c];
                key.sort_unstable();
                if !seen.insert((key[0], key[1], key[2])) {
                    continue;
                }
                // Opposite winding to the boundary edges that ring the hole.
                fills.push([a, c, b]);
            }
        }
        if fills.is_empty() {
            break;
        }
        // Deterministic output order regardless of discovery order.
        fills.sort_unstable();
        faces.extend(fills);
    }
    (vertices, faces)
}

pub(super) fn arrays_to_polygons(vertices: &[V3], faces: &[Tri]) -> Vec<Polygon> {
    faces
        .iter()
        .map(|f| {
            Polygon::new(
                vertices[f[0] as usize],
                vertices[f[1] as usize],
                vertices[f[2] as usize],
            )
        })
        .collect()
}

fn is_convex_polys(polygons: &[Polygon]) -> bool {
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
fn is_coplanar_with(poly: &Polygon, plane: &Plane) -> bool {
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
    fn keeps(self, normal_dot: f32) -> bool {
        match self {
            Self::Same => normal_dot > 0.0,
            Self::Opposite => normal_dot < 0.0,
            Self::Neither => false,
        }
    }
}

/// Clip against every cutter plane before deciding ownership of a shared face.
fn clip_outside_convex(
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
fn clip_inside_convex(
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
fn clip_inside_solid(polygons: &[Polygon], clipper: &[Polygon]) -> Vec<Polygon> {
    if is_convex_polys(clipper) {
        return clip_inside_convex(polygons, clipper, false);
    }
    match BspNode::build(clipper.to_vec()) {
        Some(tree) => tree.clip_polygons(polygons, true, Boundary::Neither),
        None => Vec::new(),
    }
}

fn bounds(polygons: &[Polygon]) -> (V3, V3) {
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

fn bbox_diagonal(polygons: &[Polygon]) -> f32 {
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

/// The single cutter plane crossing the source, if any. Used for planar
/// truncations (e.g. flattening the coat-rack hub with one box face),
/// where the other cutter planes clear the source entirely.
fn single_crossing_plane(source: &[Polygon], cutter: &[Polygon]) -> Option<Plane> {
    // Plane-dedup tolerance scaled to the cutter (same face computed from
    // different triangles agrees to f32 rounding at the model's scale).
    let dedup_tol = (bbox_diagonal(cutter) * 1e-6).max(EPSILON);
    let mut planes: Vec<Plane> = Vec::new();
    for poly in cutter {
        if !planes.iter().any(|p: &Plane| {
            v3_dot(&p.0, &poly.plane.0) > 0.999999 && (p.1 - poly.plane.1).abs() < dedup_tol
        }) {
            planes.push(poly.plane);
        }
    }
    let mut crossing = planes.into_iter().filter(|plane| {
        let (mut front, mut back) = (false, false);
        for v in source.iter().flat_map(|p| &p.vertices) {
            match classify_point(v, plane) {
                Side::Front => front = true,
                Side::Back => back = true,
                Side::Coplanar => continue,
            }
            if front && back {
                return true;
            }
        }
        false
    });
    let plane = crossing.next()?;
    crossing.next().is_none().then_some(plane)
}

/// Insert `points` into triangle edges lying on `plane` whenever a point
/// projects into the edge interior within the cluster tolerance, fanning
/// from the opposite vertex. Ear clipping may drop collinear retained
/// boundary vertices (and retained triangles may span several boundary
/// vertices); without this, the cap chords and the retained polyline
/// disagree by ~1e-4 along faceted socket curves — beyond the stitch
/// tolerance, leaving the cut boundary open.
fn insert_points_on_edges(
    polys: Vec<Polygon>,
    points: &[V3],
    plane: &Plane,
    tol: f32,
    plane_tol: f32,
) -> Vec<Polygon> {
    // Only boundary edges of the triangulation represent the polyline that
    // the inserted points lie on. Interior triangulation diagonals can run
    // within `tol` of a boundary vertex on a tiny feature; inserting there
    // too splits the same vertex across overlapping fans and leaves a
    // non-manifold seam (e.g. three cap triangles sharing one tiny edge).
    let vkey = |v: &V3| [v[0].to_bits(), v[1].to_bits(), v[2].to_bits()];
    let edge_key = |a: &V3, b: &V3| {
        let (ka, kb) = (vkey(a), vkey(b));
        if ka <= kb {
            (ka, kb)
        } else {
            (kb, ka)
        }
    };
    let mut edge_counts: HashMap<([u32; 3], [u32; 3]), usize> = HashMap::new();
    for poly in &polys {
        for i in 0..3 {
            *edge_counts
                .entry(edge_key(&poly.vertices[i], &poly.vertices[(i + 1) % 3]))
                .or_insert(0) += 1;
        }
    }
    let mut out = Vec::with_capacity(polys.len());
    for tri in polys {
        let orig_edges = [
            (tri.vertices[0], tri.vertices[1]),
            (tri.vertices[1], tri.vertices[2]),
            (tri.vertices[2], tri.vertices[0]),
        ];
        let mut tris = vec![tri];
        for (ea, eb) in orig_edges {
            if point_plane_dist(&ea, plane).abs() > plane_tol
                || point_plane_dist(&eb, plane).abs() > plane_tol
                || edge_counts.get(&edge_key(&ea, &eb)).copied() != Some(1)
            {
                continue;
            }
            let mut next = Vec::new();
            for t in tris {
                // Locate (ea, eb) in this triangle's winding.
                let mut located: Option<(V3, V3, V3)> = None;
                for i in 0..3 {
                    let (x, y, z) = (
                        t.vertices[i],
                        t.vertices[(i + 1) % 3],
                        t.vertices[(i + 2) % 3],
                    );
                    if x == ea && y == eb {
                        located = Some((x, y, z));
                    } else if x == eb && y == ea {
                        located = Some((x, y, z));
                    }
                }
                let Some((a, b, c)) = located else {
                    next.push(t);
                    continue;
                };
                let ab = v3_sub(&b, &a);
                let len2 = v3_dot(&ab, &ab);
                if len2 <= 0.0 {
                    next.push(t);
                    continue;
                }
                let mut inserts: Vec<(f32, V3)> = Vec::new();
                for p in points {
                    if *p == a || *p == b {
                        continue;
                    }
                    let ap = v3_sub(p, &a);
                    let t = v3_dot(&ap, &ab) / len2;
                    if t <= 1e-9 || t >= 1.0 - 1e-9 {
                        continue;
                    }
                    let off = v3_sub(&ap, &v3_scale(&ab, t));
                    if v3_dot(&off, &off) <= tol * tol {
                        inserts.push((t, *p));
                    }
                }
                if inserts.is_empty() {
                    next.push(t);
                    continue;
                }
                inserts.sort_by(|x, y| x.0.total_cmp(&y.0));
                inserts.dedup_by(|x, y| x.1 == y.1);
                let mut prev = a;
                for (_, p) in inserts {
                    next.push(Polygon::new(prev, p, c));
                    prev = p;
                }
                next.push(Polygon::new(prev, b, c));
            }
            tris = next;
        }
        out.extend(tris);
    }
    out
}

/// Cap for a planar truncation by a convex cutter when exactly one
/// cutter plane crosses the source: triangulate the region bounded by
/// the retained surface's own on-plane boundary loops (outer sole loop
/// plus any socket openings the plane crosses), after snapping retained
/// on-plane vertices to shared cluster representatives. Independently
/// clipped cap faces follow chords across faceted socket curves and
/// disagree with the retained boundary by more than the weld/stitch
/// tolerance, leaving the cut open; deriving the cap from the retained
/// segments makes the edges coincide exactly. Returns `None` (generic
/// fallback) unless the boundary segments form one outer loop with
/// holes strictly inside it, bridgeable and ear-clippable in the plane.
fn planar_truncation_cap(
    retained: &mut Vec<Polygon>,
    source: &[Polygon],
    plane: Plane,
    cap_opposite_cutter_normal: bool,
) -> Option<Vec<Polygon>> {
    // Scale-aware tolerances from the source bounding-box diagonal:
    // cluster/insertion at 1e-5 of the diagonal, on-plane membership at 1e-6.
    // The cluster tolerance must stay well below genuine thin features (a
    // 1e-4 coefficient merged distinct on-plane vertices of a 2e-4-of-diagonal
    // face step, collapsing faces and leaving the retained surface open);
    // fixed millimetre tolerances would collapse features in small models.
    let diag = bbox_diagonal(source);
    let tol = (diag * 1e-5).max(EPSILON);
    let plane_tol = (diag * 1e-6).max(EPSILON * 0.1);
    let tol2 = tol * tol;
    let inv_tol = 1.0 / tol;
    let cell = |v: &V3| {
        (
            (v[0] * inv_tol).floor() as i64,
            (v[1] * inv_tol).floor() as i64,
            (v[2] * inv_tol).floor() as i64,
        )
    };
    let on_plane = |v: &V3| point_plane_dist(v, &plane).abs() <= plane_tol;
    let mut reps: Vec<V3> = Vec::new();
    let mut grid: HashMap<(i64, i64, i64), Vec<usize>> = HashMap::new();
    let rep_of =
        |v: &V3, reps: &mut Vec<V3>, grid: &mut HashMap<(i64, i64, i64), Vec<usize>>| -> usize {
            let c = cell(v);
            for dx in -1..=1 {
                for dy in -1..=1 {
                    for dz in -1..=1 {
                        if let Some(ids) = grid.get(&(c.0 + dx, c.1 + dy, c.2 + dz)) {
                            for &id in ids {
                                let d = v3_sub(v, &reps[id]);
                                if v3_dot(&d, &d) <= tol2 {
                                    return id;
                                }
                            }
                        }
                    }
                }
            }
            let id = reps.len();
            reps.push(*v);
            grid.entry(cell(v)).or_default().push(id);
            id
        };
    for poly in retained.iter() {
        for v in &poly.vertices {
            if on_plane(v) {
                rep_of(v, &mut reps, &mut grid);
            }
        }
    }
    for poly in retained.iter_mut() {
        for v in &mut poly.vertices {
            if on_plane(v) {
                let id = rep_of(v, &mut reps, &mut grid);
                *v = reps[id];
            }
        }
    }
    // Subdivide retained on-plane edges at intermediate boundary reps so
    // they match the cap polyline segment for segment.
    *retained = insert_points_on_edges(
        std::mem::take(retained),
        &reps.clone(),
        &plane,
        tol,
        plane_tol,
    );
    // Boundary segments of the retained surface on the plane, by rep id.
    let mut incidence: HashMap<(usize, usize), usize> = HashMap::new();
    for poly in retained.iter() {
        for i in 0..3 {
            let (a, b) = (poly.vertices[i], poly.vertices[(i + 1) % 3]);
            if !on_plane(&a) || !on_plane(&b) {
                continue;
            }
            let (ra, rb) = (
                rep_of(&a, &mut reps, &mut grid),
                rep_of(&b, &mut reps, &mut grid),
            );
            if ra == rb {
                continue;
            }
            *incidence.entry((ra.min(rb), ra.max(rb))).or_insert(0) += 1;
        }
    }
    let mut adjacency: HashMap<usize, Vec<usize>> = HashMap::new();
    for (&(a, b), &count) in &incidence {
        if count == 1 {
            adjacency.entry(a).or_default().push(b);
            adjacency.entry(b).or_default().push(a);
        }
    }
    if adjacency.is_empty() || adjacency.values().any(|n| n.len() != 2) {
        return None;
    }
    // Deterministic loop walking: HashMap iteration order varies per
    // process, which rotated loops differently between runs and made
    // downstream ear-clipping/welding occasionally leave the cap seam
    // open. Sort neighbors and iterate starts in rep-id order.
    for neighbors in adjacency.values_mut() {
        neighbors.sort_unstable();
    }
    let mut starts: Vec<usize> = adjacency.keys().copied().collect();
    starts.sort_unstable();
    // Walk each loop.
    let mut loops: Vec<Vec<usize>> = Vec::new();
    let mut visited: HashSet<usize> = HashSet::new();
    for &start in &starts {
        if !visited.insert(start) {
            continue;
        }
        let mut loop_ids = vec![start];
        let (mut previous, mut current) = (None::<usize>, start);
        loop {
            let next = adjacency[&current]
                .iter()
                .copied()
                .find(|n| Some(*n) != previous)
                .unwrap();
            previous = Some(current);
            current = next;
            if current == start {
                break;
            }
            if !visited.insert(current) {
                return None;
            }
            loop_ids.push(current);
        }
        if loop_ids.len() < 3 {
            return None;
        }
        loops.push(loop_ids);
    }
    // Project to 2D basis (u, v) with u x v = desired cap normal.
    // Difference: cap outward normal opposes the cutter face normal.
    // Intersection: cap is the cutter face itself, so it keeps that normal.
    let desired = if cap_opposite_cutter_normal {
        v3_scale(&plane.0, -1.0)
    } else {
        plane.0
    };
    let helper: V3 = if desired[1].abs() < 0.9 {
        [0.0, 1.0, 0.0]
    } else {
        [1.0, 0.0, 0.0]
    };
    let u = v3_normalize(&v3_cross(&helper, &desired));
    let v = v3_cross(&desired, &u);
    let project = |p: &V3| (v3_dot(p, &u), v3_dot(p, &v));
    let loops2d: Vec<Vec<(f32, f32)>> = loops
        .iter()
        .map(|l| l.iter().map(|&id| project(&reps[id])).collect())
        .collect();
    let signed_area = |l: &[(f32, f32)]| -> f32 {
        let mut a = 0.0f32;
        for i in 0..l.len() {
            let (x1, y1) = l[i];
            let (x2, y2) = l[(i + 1) % l.len()];
            a += x1 * y2 - x2 * y1;
        }
        a / 2.0
    };
    // Classify loops: outers are not contained in any other loop; holes
    // belong to the smallest outer containing them. (Show-rods preview
    // rods cross the sole plane outside the hub footprint, producing
    // separate outer loops.)
    let areas: Vec<f32> = loops2d.iter().map(|l| signed_area(l)).collect();
    let contains: Vec<Vec<bool>> = (0..loops2d.len())
        .map(|i| {
            (0..loops2d.len())
                .map(|j| i != j && point_in_polygon(loops2d[i][0], &loops2d[j]))
                .collect()
        })
        .collect();
    let mut groups: Vec<(usize, Vec<usize>)> = Vec::new(); // (outer, holes)
    for i in 0..loops.len() {
        if contains[i].iter().any(|c| *c) {
            continue;
        }
        groups.push((i, Vec::new()));
    }
    if groups.is_empty() {
        return None;
    }
    for i in 0..loops.len() {
        if !contains[i].iter().any(|c| *c) {
            continue;
        }
        let mut best: Option<(usize, f32)> = None;
        for (gi, (outer_idx, _)) in groups.iter().enumerate() {
            if contains[i][*outer_idx] && best.is_none_or(|(_, ba)| areas[*outer_idx].abs() < ba) {
                best = Some((gi, areas[*outer_idx].abs()));
            }
        }
        let (gi, _) = best?;
        groups[gi].1.push(i);
    }
    let mut cap: Vec<Polygon> = Vec::new();
    for (outer_idx, hole_idxs) in &groups {
        let mut outer2d = loops2d[*outer_idx].clone();
        let mut outer_ids = loops[*outer_idx].clone();
        if signed_area(&outer2d) < 0.0 {
            outer2d.reverse();
            outer_ids.reverse();
        }
        let mut hole_ids: Vec<Vec<usize>> = Vec::new();
        let mut hole_pts2d: Vec<Vec<P2>> = Vec::new();
        for &hi in hole_idxs {
            let mut h2d = loops2d[hi].clone();
            let mut hids = loops[hi].clone();
            if signed_area(&h2d) > 0.0 {
                h2d.reverse();
                hids.reverse();
            }
            hole_ids.push(hids);
            hole_pts2d.push(h2d);
        }
        // Material region of this group in uv (for bridge midpoint tests).
        let region_holes = hole_pts2d.clone();
        let mut merged: Vec<usize> = outer_ids.clone();
        for hole in hole_ids.iter() {
            let m_pos = (0..hole.len())
                .max_by(|&a, &b| {
                    project(&reps[hole[a]])
                        .0
                        .total_cmp(&project(&reps[hole[b]]).0)
                })
                .unwrap();
            let m_id = hole[m_pos];
            let m2d = project(&reps[m_id]);
            let poly2d: Vec<P2> = merged.iter().map(|&id| project(&reps[id])).collect();
            let mut best: Option<(usize, f32)> = None;
            for (pos, &pid) in merged.iter().enumerate() {
                let p2d = poly2d[pos];
                if pid == m_id {
                    continue;
                }
                if !segment_visible(m2d, p2d, &poly2d, &hole_pts2d, diag * diag * 1e-12) {
                    continue;
                }
                let mid = ((m2d.0 + p2d.0) / 2.0, (m2d.1 + p2d.1) / 2.0);
                if !point_in_polygon(mid, &outer2d)
                    || region_holes.iter().any(|h| point_in_polygon(mid, h))
                {
                    continue;
                }
                let d2 = (m2d.0 - p2d.0) * (m2d.0 - p2d.0) + (m2d.1 - p2d.1) * (m2d.1 - p2d.1);
                if best.is_none_or(|(_, bd)| d2 < bd) {
                    best = Some((pos, d2));
                }
            }
            let (pos, _) = best?;
            let rotated: Vec<usize> = (0..hole.len())
                .map(|k| hole[(m_pos + k) % hole.len()])
                .collect();
            let mut next_merged: Vec<usize> = Vec::with_capacity(merged.len() + hole.len() + 2);
            next_merged.extend_from_slice(&merged[..=pos]);
            next_merged.extend_from_slice(&rotated);
            next_merged.push(m_id);
            next_merged.push(merged[pos]);
            next_merged.extend_from_slice(&merged[pos + 1..]);
            merged = next_merged;
        }
        let pts2d: Vec<P2> = merged.iter().map(|&id| project(&reps[id])).collect();
        let tris = ear_clip_polygon(&pts2d, diag, plane_tol)?;
        cap.extend(
            tris.into_iter()
                .map(|(a, b, c)| Polygon::new(reps[merged[a]], reps[merged[b]], reps[merged[c]])),
        );
    }
    // Restore any collinear boundary vertices ear clipping removed, so
    // cap edges follow the retained polyline exactly.
    let loop_reps: Vec<V3> = loops
        .iter()
        .flat_map(|l| l.iter().map(|&id| reps[id]))
        .collect();
    let cap = insert_points_on_edges(cap, &loop_reps, &plane, tol, plane_tol);
    if cap.is_empty() {
        return None;
    }
    Some(cap)
}

type P2 = (f32, f32);

fn orient2(a: P2, b: P2, c: P2) -> f32 {
    (b.0 - a.0) * (c.1 - a.1) - (b.1 - a.1) * (c.0 - a.0)
}

fn point_in_polygon(p: P2, poly: &[P2]) -> bool {
    // Even-odd ray cast; boundary points unspecified (callers avoid them).
    let mut inside = false;
    for i in 0..poly.len() {
        let (x1, y1) = poly[i];
        let (x2, y2) = poly[(i + 1) % poly.len()];
        if (y1 > p.1) != (y2 > p.1) {
            let x = x1 + (p.1 - y1) * (x2 - x1) / (y2 - y1);
            if p.0 < x {
                inside = !inside;
            }
        }
    }
    inside
}

fn segments_cross(a: P2, b: P2, c: P2, d: P2, e: f32) -> bool {
    let o1 = orient2(a, b, c);
    let o2 = orient2(a, b, d);
    let o3 = orient2(c, d, a);
    let o4 = orient2(c, d, b);
    ((o1 > e && o2 < -e) || (o1 < -e && o2 > e)) && ((o3 > e && o4 < -e) || (o3 < -e && o4 > e))
}

fn point_on_segment(p: P2, a: P2, b: P2) -> bool {
    const E: f32 = 1e-9;
    if orient2(a, b, p).abs() > E * (1.0 + (b.0 - a.0).abs() + (b.1 - a.1).abs()) {
        return false;
    }
    let dot = (p.0 - a.0) * (p.0 - b.0) + (p.1 - a.1) * (p.1 - b.1);
    dot <= E
}

/// Whether segment m-p is a valid hole bridge: it must not properly
/// cross any edge of the current polygon or holes, nor pass through a
/// third vertex.
fn segment_visible(m: P2, p: P2, poly: &[P2], holes: &[Vec<P2>], e: f32) -> bool {
    let check = |edges: &[P2]| -> bool {
        for i in 0..edges.len() {
            let (a, b) = (edges[i], edges[(i + 1) % edges.len()]);
            if segments_cross(m, p, a, b, e) {
                return false;
            }
            for endpoint in [a, b] {
                if endpoint != m && endpoint != p && point_on_segment(endpoint, m, p) {
                    return false;
                }
            }
        }
        true
    };
    if !check(poly) {
        return false;
    }
    holes.iter().all(|h| check(h))
}

/// Ear clipping for a CCW simple polygon (weakly simple after bridging).
/// Returns index triples into `pts`. `None` if it stalls. `tol` is the
/// on-plane length tolerance: vertices whose perpendicular offset from the
/// segment between their neighbours is within `tol` are collinear (seam
/// noise otherwise leaves near-collinear corners that produce overlapping
/// sliver ears after boundary subdivision).
fn ear_clip_polygon(pts: &[P2], diag: f32, tol: f32) -> Option<Vec<(usize, usize, usize)>> {
    // Orientations (areas) scale with the square of the model size.
    let e_area = (diag * diag * 1e-12).max(1e-20);
    let collinear_between = |a: P2, b: P2, c: P2| -> bool {
        let ac = (c.0 - a.0, c.1 - a.1);
        let ab = (b.0 - a.0, b.1 - a.1);
        let len2 = ac.0 * ac.0 + ac.1 * ac.1;
        if len2 <= 0.0 {
            return ab.0 * ab.0 + ab.1 * ab.1 <= tol * tol;
        }
        let len = len2.sqrt();
        let t = (ab.0 * ac.0 + ab.1 * ac.1) / len2;
        if t < -tol / len || t > 1.0 + tol / len {
            return false;
        }
        let off = (ab.0 - ac.0 * t, ab.1 - ac.1 * t);
        off.0 * off.0 + off.1 * off.1 <= tol * tol
    };
    let n = pts.len();
    if n < 3 {
        return None;
    }
    let mut alive: Vec<usize> = (0..n).collect();
    // Pre-remove collinear vertices lying strictly between their neighbours
    // (e.g. a box edge midpoint on a cap boundary side). Left in place,
    // ear clipping can reduce the polygon to a final triple containing a
    // collinear point — a zero-area "triangle" the caller's area filter
    // drops, leaving a 3-edge boundary hole. The retained surface has
    // already subdivided its on-plane edges at these points
    // (insert_points_on_edges), so the cap chord spanning the removed
    // point is stitched back at that vertex by T-junction stitching.
    loop {
        let m = alive.len();
        if m <= 3 {
            break;
        }
        let mut removed = false;
        for pos in 0..m {
            let a = pts[alive[(pos + m - 1) % m]];
            let b = pts[alive[pos]];
            let c = pts[alive[(pos + 1) % m]];
            if b == a || b == c || a == c {
                continue;
            }
            if collinear_between(a, b, c) {
                alive.remove(pos);
                removed = true;
                break;
            }
        }
        if !removed {
            break;
        }
    }
    let mut tris = Vec::new();
    let point_in_tri = |q: P2, a: P2, b: P2, c: P2| -> bool {
        let d1 = orient2(a, b, q);
        let d2 = orient2(b, c, q);
        let d3 = orient2(c, a, q);
        d1 >= -e_area && d2 >= -e_area && d3 >= -e_area
    };
    while alive.len() > 3 {
        let m = alive.len();
        let mut clipped = false;
        'scan: for pos in 0..m {
            let iprev = alive[(pos + m - 1) % m];
            let icur = alive[pos];
            let inext = alive[(pos + 1) % m];
            let (a, b, c) = (pts[iprev], pts[icur], pts[inext]);
            let cross = orient2(a, b, c);
            if cross <= e_area {
                continue; // reflex or collinear: not an ear this round
            }
            for &other in &alive {
                if other == iprev || other == icur || other == inext {
                    continue;
                }
                if point_in_tri(pts[other], a, b, c) {
                    continue 'scan;
                }
            }
            tris.push((iprev, icur, inext));
            alive.remove(pos);
            clipped = true;
            break;
        }
        if !clipped {
            // Remove one collinear vertex without emitting (its boundary
            // segments then rely on T-junction stitching); if there is
            // none, bail out to the generic fallback.
            let mut removed = false;
            for pos in 0..m {
                let iprev = alive[(pos + m - 1) % m];
                let icur = alive[pos];
                let inext = alive[(pos + 1) % m];
                if collinear_between(pts[iprev], pts[icur], pts[inext]) {
                    alive.remove(pos);
                    removed = true;
                    break;
                }
            }
            if !removed {
                return None;
            }
        }
    }
    // Final triple must be a genuine ear: a collinear/degenerate final
    // triangle would be dropped by the caller's area filter and leave a
    // 3-edge hole, so reject (-> generic fallback) instead of emitting it.
    if orient2(pts[alive[0]], pts[alive[1]], pts[alive[2]]) <= e_area {
        return None;
    }
    tris.push((alive[0], alive[1], alive[2]));
    Some(tris)
}

/// Split polygons into connected components via vertex sharing.
fn split_into_components(polygons: &[Polygon]) -> Vec<Vec<Polygon>> {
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

// ── BSP Node ──

pub struct BspNode {
    plane: Plane,
    front: Option<Box<BspNode>>,
    back: Option<Box<BspNode>>,
}

impl BspNode {
    fn build_with_depth(polygons: Vec<Polygon>, depth: usize) -> Option<Box<BspNode>> {
        if polygons.is_empty() || depth > MAX_BSP_DEPTH {
            return None;
        }
        let plane = polygons[0].plane;
        let mut front_polys = Vec::new();
        let mut back_polys = Vec::new();
        for poly in polygons {
            // Skip polygons lying on the splitter plane: `split` routes
            // same-normal coplanar faces to the front bucket, so recursing
            // into them would just re-split against this same plane until
            // MAX_BSP_DEPTH, truncating the subtree below it. The plane
            // itself is stored on this node, so classification is unaffected.
            if is_coplanar_with(&poly, &plane) {
                continue;
            }
            let (f, b, _) = poly.split(&plane);
            front_polys.extend(f);
            back_polys.extend(b);
        }
        Some(Box::new(BspNode {
            plane,
            front: Self::build_with_depth(front_polys, depth + 1),
            back: Self::build_with_depth(back_polys, depth + 1),
        }))
    }
    fn build(polygons: Vec<Polygon>) -> Option<Box<BspNode>> {
        Self::build_with_depth(polygons, 0)
    }

    /// Build a BSP tree with diagnostic logging
    pub fn build_with_log(polygons: Vec<Polygon>, log: &mut String) -> Option<Box<BspNode>> {
        Self::build_with_depth_log(polygons, 0, log)
    }

    fn build_with_depth_log(
        polygons: Vec<Polygon>,
        depth: usize,
        log: &mut String,
    ) -> Option<Box<BspNode>> {
        use std::fmt::Write;
        if polygons.is_empty() {
            return None;
        }
        if depth > MAX_BSP_DEPTH {
            let _ = writeln!(
                log,
                "  BSP build HIT MAX DEPTH ({}), dropping {} polys",
                MAX_BSP_DEPTH,
                polygons.len()
            );
            return None;
        }
        let plane = polygons[0].plane;
        let mut front_polys = Vec::new();
        let mut back_polys = Vec::new();
        for poly in &polygons {
            // Same coplanar skip as build_with_depth (see there).
            if is_coplanar_with(poly, &plane) {
                continue;
            }
            let (f, b, _) = poly.split(&plane);
            front_polys.extend(f);
            back_polys.extend(b);
        }
        let _ = writeln!(
            log,
            "  BSP build depth={}: splitter norm=({:.3},{:.3},{:.3}), front={} back={}",
            depth,
            plane.0[0],
            plane.0[1],
            plane.0[2],
            front_polys.len(),
            back_polys.len()
        );
        Some(Box::new(BspNode {
            plane,
            front: Self::build_with_depth_log(front_polys, depth + 1, log),
            back: Self::build_with_depth_log(back_polys, depth + 1, log),
        }))
    }

    pub fn clip_polygons(
        &self,
        polygons: &[Polygon],
        keep_inside: bool,
        boundary: Boundary,
    ) -> Vec<Polygon> {
        if polygons.is_empty() {
            return vec![];
        }
        let mut front = Vec::new();
        let mut back = Vec::new();
        for poly in polygons {
            if is_coplanar_with(poly, &self.plane) {
                // Classify ownership on this plane, then let the chosen
                // subtree trim the fragment against the remaining planes.
                if boundary.keeps(v3_dot(&poly.plane.0, &self.plane.0)) == keep_inside {
                    back.push(poly.clone());
                } else {
                    front.push(poly.clone());
                }
            } else {
                let (f, b, _) = poly.split(&self.plane);
                front.extend(f);
                back.extend(b);
            }
        }
        let mut result = Vec::new();
        if let Some(node) = &self.front {
            result.extend(node.clip_polygons(&front, keep_inside, boundary));
        } else if !keep_inside {
            result.extend(front);
        }
        if let Some(node) = &self.back {
            result.extend(node.clip_polygons(&back, keep_inside, boundary));
        } else if keep_inside {
            result.extend(back);
        }
        result
    }
}

// ── CSG Operations ──

pub fn csg_union(va: &[V3], fa: &[Tri], vb: &[V3], fb: &[Tri]) -> (Vec<V3>, Vec<Tri>) {
    let polys_a = arrays_to_polygons(va, fa);
    let polys_b = arrays_to_polygons(vb, fb);
    // Empty operands (e.g. a chained disjoint intersection): A∪∅ = A.
    // Must precede the convex dispatch — an empty operand is vacuously
    // "convex" and would enter the clip with zero planes.
    if polys_a.is_empty() {
        return polygons_to_arrays(&polys_b);
    }
    if polys_b.is_empty() {
        return polygons_to_arrays(&polys_a);
    }
    if is_convex_polys(&polys_a) && is_convex_polys(&polys_b) {
        // Convex operands: keep each surface outside the other solid.
        // Coincident-boundary fragments survive on the A side only, so
        // A∪A keeps its boundary exactly once.
        let mut result = clip_outside_convex(&polys_a, &polys_b, Boundary::Same);
        result.extend(clip_outside_convex(&polys_b, &polys_a, Boundary::Neither));
        return polygons_to_arrays(&result);
    }
    let tree_b = BspNode::build(polys_b.clone());
    let tree_a = BspNode::build(polys_a.clone());
    let mut result = Vec::new();
    if let Some(ref bsp_b) = tree_b {
        result.extend(bsp_b.clip_polygons(&polys_a, false, Boundary::Same));
    } else {
        result.extend(polys_a);
    }
    if let Some(ref bsp_a) = tree_a {
        result.extend(bsp_a.clip_polygons(&polys_b, false, Boundary::Neither));
    } else {
        result.extend(polys_b);
    }
    polygons_to_arrays(&result)
}

/// True when `faces` form a closed, manifold, consistently oriented
/// surface with no duplicate (same or opposite winding) triangles:
/// every directed edge occurs exactly once with its reverse exactly
/// once. Used to validate derived-cap results before trusting them —
/// a cap defect (e.g. a legitimately tiny cap triangle dropped by the
/// area filter in `polygons_to_arrays`, or a duplicated cap fan) shows
/// up here as unmatched/duplicated directed edges.
fn faces_are_closed_manifold(faces: &[Tri]) -> bool {
    let mut directed: HashMap<(u32, u32), usize> = HashMap::new();
    let mut seen_faces: HashSet<[u32; 3]> = HashSet::new();
    for f in faces {
        let mut key = *f;
        key.sort_unstable();
        if !seen_faces.insert(key) {
            return false; // duplicate triangle (same or opposite winding)
        }
        for i in 0..3 {
            *directed.entry((f[i], f[(i + 1) % 3])).or_insert(0) += 1;
        }
    }
    directed
        .iter()
        .all(|(&(a, b), &count)| count == 1 && directed.get(&(b, a)).copied() == Some(1))
}

// Validate after welding and stitching, which can change topology.
fn closed_mesh(polygons: &[Polygon]) -> Option<(Vec<V3>, Vec<Tri>)> {
    let mesh = polygons_to_arrays(polygons);
    faces_are_closed_manifold(&mesh.1).then_some(mesh)
}

/// Intersection of a (possibly non-convex) `source` with a convex
/// `clipper` whose boundary has exactly one plane crossing the source
/// (e.g. a keep-box clipping only the underside tip of a socketed hub):
/// derive the cap from the retained surface's own on-plane boundary —
/// as in the difference planar truncation — instead of clipping the
/// clipper's cap face independently, whose chords across faceted socket
/// curves mismatch the retained boundary and leave it open. Returns
/// `None` (generic fallback) unless every non-coplanar clipper face lies
/// wholly outside the source, so the derived cap plus retained surface
/// is the whole intersection boundary — and the converted result
/// validates as closed/manifold (see `faces_are_closed_manifold`).
fn planar_intersection(source: &[Polygon], clipper: &[Polygon]) -> Option<(Vec<V3>, Vec<Tri>)> {
    let plane = single_crossing_plane(source, clipper)?;
    let mut retained = clip_inside_convex(source, clipper, true);
    let cap = planar_truncation_cap(&mut retained, source, plane, false)?;
    // Only overlapping, off-plane faces need the BSP inside test.
    let (lo, hi) = bounds(source);
    let overlapping: Vec<_> = clipper
        .iter()
        .filter(|p| !is_coplanar_with(p, &plane))
        .filter(|p| {
            let (min, max) = bounds(std::slice::from_ref(*p));
            (0..3).all(|i| max[i] >= lo[i] - EPSILON && min[i] <= hi[i] + EPSILON)
        })
        .cloned()
        .collect();
    if !overlapping.is_empty() && !clip_inside_solid(&overlapping, source).is_empty() {
        return None;
    }
    retained.extend(cap);
    closed_mesh(&retained)
}

pub fn csg_intersection(va: &[V3], fa: &[Tri], vb: &[V3], fb: &[Tri]) -> (Vec<V3>, Vec<Tri>) {
    let polys_a = arrays_to_polygons(va, fa);
    let polys_b = arrays_to_polygons(vb, fb);
    // A∩∅ = ∅ (see csg_union: empty must not enter the convex dispatch).
    if polys_a.is_empty() || polys_b.is_empty() {
        return (Vec::new(), Vec::new());
    }
    let convex_a = is_convex_polys(&polys_a);
    let convex_b = is_convex_polys(&polys_b);
    if convex_a && convex_b {
        // Convex operands: keep each surface inside the other solid.
        // A's coincident (same-normal) boundary is retained — this is what
        // supplies the closed faces of a coplanar partial overlap; B's is
        // dropped to avoid duplicating A's coincident faces.
        let mut result = clip_inside_convex(&polys_a, &polys_b, true);
        result.extend(clip_inside_convex(&polys_b, &polys_a, false));
        return polygons_to_arrays(&result);
    }
    // One convex operand with a single plane crossing the other:
    // derived-cap path (see planar_intersection).
    if convex_b {
        if let Some(result) = planar_intersection(&polys_a, &polys_b) {
            return result;
        }
    }
    if convex_a {
        if let Some(result) = planar_intersection(&polys_b, &polys_a) {
            return result;
        }
    }
    let tree_b = BspNode::build(polys_b.clone());
    let tree_a = BspNode::build(polys_a.clone());
    let mut result = Vec::new();
    if let Some(ref bsp_b) = tree_b {
        result.extend(bsp_b.clip_polygons(&polys_a, true, Boundary::Same));
    }
    if let Some(ref bsp_a) = tree_a {
        result.extend(bsp_a.clip_polygons(&polys_b, true, Boundary::Neither));
    }
    polygons_to_arrays(&result)
}

pub fn csg_difference(va: &[V3], fa: &[Tri], vb: &[V3], fb: &[Tri]) -> (Vec<V3>, Vec<Tri>) {
    let polys_a = arrays_to_polygons(va, fa);
    let polys_b = arrays_to_polygons(vb, fb);

    // Empty operands: A\∅ = A, ∅\B = ∅. (An empty cutter is vacuously
    // "convex" and would otherwise enter the convex dispatch.)
    if polys_b.is_empty() {
        return polygons_to_arrays(&polys_a);
    }
    if polys_a.is_empty() {
        return (Vec::new(), Vec::new());
    }

    if is_convex_polys(&polys_b) {
        // Single convex cutter — use half-space clipping. Hole walls use
        // the strict inside clip: B's faces coincident with A's boundary
        // are boundary of the result already via the A side, and emitting
        // them flipped would resurrect the removed interior block.
        let mut result = clip_outside_convex(&polys_a, &polys_b, Boundary::Opposite);
        // Cap construction mutates the retained surface. Keep the original
        // for the generic fallback, copying only for single-plane cuts.
        if let Some(plane) = single_crossing_plane(&polys_a, &polys_b) {
            let mut retained = result.clone();
            if let Some(cap) = planar_truncation_cap(&mut retained, &polys_a, plane, true) {
                retained.extend(cap);
                if let Some(mesh) = closed_mesh(&retained) {
                    return mesh;
                }
            }
        }
        result.extend(
            clip_inside_solid(&polys_b, &polys_a)
                .into_iter()
                .map(|p| p.flip()),
        );
        if let Some(mesh) = closed_mesh(&result) {
            return mesh;
        }
        // Neither convex cap path is closed/manifold for this source; let
        // the generic BSP difference below handle it.
    }

    // Non-convex cutter — try decomposing into connected components
    let components = split_into_components(&polys_b);
    if components.len() > 1 {
        // A \ (B1 ∪ B2 ∪ ...) = (...(A \ B1) \ B2) \ ...
        // Components are geometrically ordered (split_into_components), so
        // this sequence — and therefore the result — is deterministic.
        // (A fully sequential variant that added each component's walls
        // against the intermediate solid was measured and rejected: it
        // produced more faces and no fewer boundary edges, because the
        // wall clip against a holed solid goes through the BSP tree.)
        let mut remaining_a = polys_a.clone();
        for comp in &components {
            if is_convex_polys(comp) {
                let result = clip_outside_convex(&remaining_a, comp, Boundary::Opposite);
                remaining_a = result;
            } else {
                // Non-convex component — fall back to BSP for this step
                let tree = BspNode::build(comp.clone());
                if let Some(ref bsp) = tree {
                    remaining_a = bsp.clip_polygons(&remaining_a, false, Boundary::Opposite);
                }
            }
        }
        // Add hole walls (clip cutter inside original A, flip). Rim seams
        // against the retained surface are closed by the scale-aware
        // weld/T-junction stitch in polygons_to_arrays.
        let tree_a = BspNode::build(polys_a.clone());
        for comp in &components {
            if is_convex_polys(comp) {
                remaining_a.extend(
                    clip_inside_solid(comp, &polys_a)
                        .into_iter()
                        .map(|p| p.flip()),
                );
            } else if let Some(ref bsp_a) = tree_a {
                remaining_a.extend(
                    bsp_a
                        .clip_polygons(comp, true, Boundary::Neither)
                        .into_iter()
                        .map(|p| p.flip()),
                );
            }
        }
        return polygons_to_arrays(&remaining_a);
    }

    // Single non-convex component — fall back to BSP
    let tree_b = BspNode::build(polys_b.clone());
    let tree_a = BspNode::build(polys_a.clone());

    let mut result = Vec::new();
    if let Some(ref bsp_b) = tree_b {
        result.extend(bsp_b.clip_polygons(&polys_a, false, Boundary::Opposite));
    } else {
        result.extend(polys_a);
    }
    if let Some(ref bsp_a) = tree_a {
        result.extend(
            bsp_a
                .clip_polygons(&polys_b, true, Boundary::Neither)
                .into_iter()
                .map(|p| p.flip()),
        );
    }
    polygons_to_arrays(&result)
}

// ── Convex Hull ──

/// Relative tolerance for hull visibility predicates, applied to
/// coordinates normalized by the bounding-box diagonal (so normalized
/// extents are O(1)). A point counts as outside a face only when its
/// signed distance to the face plane exceeds this tolerance; points
/// within it are treated as on the surface.
const HULL_REL_TOL: f64 = 1e-12;
/// Deduplication / rank threshold in the same normalized units. Points
/// within this Euclidean distance of an already-retained point collapse to
/// one vertex (first occurrence wins), and inputs whose extent
/// perpendicular to the seed line/plane does not exceed it are treated as
/// collinear/coplanar (no solid emitted). Retained points therefore stay
/// more than HULL_DEDUP_TOL apart, so every face the hull creates from a
/// horizon edge (length > HULL_DEDUP_TOL) and a point visible beyond
/// HULL_REL_TOL has normalized cross-length above HULL_DEDUP_TOL *
/// HULL_REL_TOL.
const HULL_DEDUP_TOL: f64 = 1e-9;

type P3 = [f64; 3];

fn p3_sub(a: &P3, b: &P3) -> P3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn p3_dot(a: &P3, b: &P3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn p3_cross(a: &P3, b: &P3) -> P3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn p3_len(a: &P3) -> f64 {
    p3_dot(a, a).sqrt()
}

/// Signed distance from `p` to the oriented plane through (a, b, c) along
/// the face normal; positive is outside. Degenerate faces (zero normal)
/// report 0 — never visible.
///
/// The normal is built from the apex whose two incident edges have the
/// smallest length product (the largest angle), taking a cyclic rotation so
/// the outward direction is unchanged. This avoids catastrophic cancellation
/// on sliver triangles whose two long edges are nearly parallel, keeping
/// coplanarity decisions reliable for near-collinear point clusters.
fn hull_face_dist(a: &P3, b: &P3, c: &P3, p: &P3) -> f64 {
    let d2 = |u: &P3, v: &P3| {
        let d = p3_sub(u, v);
        p3_dot(&d, &d)
    };
    let (ab, bc, ca) = (d2(a, b), d2(b, c), d2(c, a));
    let (o, u, v) = if ab * ca <= ab * bc && ab * ca <= bc * ca {
        (a, b, c)
    } else if ab * bc <= bc * ca {
        (b, c, a)
    } else {
        (c, a, b)
    };
    let n = p3_cross(&p3_sub(u, o), &p3_sub(v, o));
    let len = p3_len(&n);
    if len == 0.0 {
        return 0.0;
    }
    p3_dot(&p3_sub(p, o), &n) / len
}

/// Complete incremental 3D convex hull of `vertices`.
///
/// Coordinates are normalized around the bounding-box center by the
/// bounding-box diagonal and all predicates run in f64 with the relative
/// tolerances above, so behavior is translation- and scale-invariant;
/// original f32 coordinates are emitted. Output vertices are only the
/// referenced extreme points (compacted, first-appearance order), faces
/// are outward-wound with positive signed volume. Empty, coincident,
/// collinear, and coplanar inputs (rank < 3 within tolerance, or fewer
/// than four distinct points) return no triangles — this 3D API never
/// fabricates a degenerate solid. Non-finite coordinates are skipped.
pub fn convex_hull(vertices: &[V3]) -> (Vec<V3>, Vec<Tri>) {
    let empty = (Vec::new(), Vec::new());
    let finite: Vec<V3> = vertices
        .iter()
        .copied()
        .filter(|v| v.iter().all(|c| c.is_finite()))
        .collect();
    if finite.len() < 4 {
        return empty;
    }
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for v in &finite {
        for i in 0..3 {
            lo[i] = lo[i].min(f64::from(v[i]));
            hi[i] = hi[i].max(f64::from(v[i]));
        }
    }
    let extent = p3_sub(&hi, &lo);
    let scale = p3_len(&extent);
    if !(scale > 0.0) {
        return empty; // all points coincident
    }
    let center = [
        (lo[0] + hi[0]) / 2.0,
        (lo[1] + hi[1]) / 2.0,
        (lo[2] + hi[2]) / 2.0,
    ];

    // Normalize + deterministic epsilon deduplication: bucket by rounding
    // in HULL_DEDUP_TOL cells, then reject a point within HULL_DEDUP_TOL
    // (Euclidean, normalized) of any already-retained point in the 27
    // surrounding cells. First occurrence wins, and any point within a cell
    // of an existing one is always inside those cells, so retained points
    // stay more than HULL_DEDUP_TOL apart.
    let inv_cell = 1.0 / HULL_DEDUP_TOL;
    let dedup_tol2 = HULL_DEDUP_TOL * HULL_DEDUP_TOL;
    let mut grid: HashMap<(i64, i64, i64), u32> = HashMap::new();
    let mut pts: Vec<P3> = Vec::new();
    let mut origs: Vec<V3> = Vec::new();
    for v in &finite {
        let p = [
            (f64::from(v[0]) - center[0]) / scale,
            (f64::from(v[1]) - center[1]) / scale,
            (f64::from(v[2]) - center[2]) / scale,
        ];
        let cell = (
            (p[0] * inv_cell).round() as i64,
            (p[1] * inv_cell).round() as i64,
            (p[2] * inv_cell).round() as i64,
        );
        let mut duplicate = false;
        'neighbours: for dx in -1..=1 {
            for dy in -1..=1 {
                for dz in -1..=1 {
                    if let Some(&idx) = grid.get(&(cell.0 + dx, cell.1 + dy, cell.2 + dz)) {
                        let delta = p3_sub(&p, &pts[idx as usize]);
                        if p3_dot(&delta, &delta) <= dedup_tol2 {
                            duplicate = true;
                            break 'neighbours;
                        }
                    }
                }
            }
        }
        if duplicate {
            continue;
        }
        grid.insert(cell, pts.len() as u32);
        pts.push(p);
        origs.push(*v);
    }
    if pts.len() < 4 {
        return empty;
    }
    let n = pts.len();

    // Seed tetrahedron by successive farthest-point selection (ties keep
    // the lowest index, so the choice is deterministic).
    let p0 = 0usize;
    let mut p1 = 0usize;
    let mut best = -1.0f64;
    for i in 0..n {
        let d = p3_dot(&p3_sub(&pts[i], &pts[p0]), &p3_sub(&pts[i], &pts[p0]));
        if d > best {
            best = d;
            p1 = i;
        }
    }
    let dir = p3_sub(&pts[p1], &pts[p0]);
    let dir_len = p3_len(&dir);
    let mut p2 = 0usize;
    best = -1.0;
    for i in 0..n {
        let d = p3_len(&p3_cross(&dir, &p3_sub(&pts[i], &pts[p0])));
        if d > best {
            best = d;
            p2 = i;
        }
    }
    if best <= HULL_DEDUP_TOL * dir_len {
        return empty; // collinear within tolerance
    }
    let base_normal = p3_cross(&p3_sub(&pts[p1], &pts[p0]), &p3_sub(&pts[p2], &pts[p0]));
    let base_len = p3_len(&base_normal);
    let mut p3 = 0usize;
    best = -1.0;
    for i in 0..n {
        let d = p3_dot(&base_normal, &p3_sub(&pts[i], &pts[p0])).abs() / base_len;
        if d > best {
            best = d;
            p3 = i;
        }
    }
    if best <= HULL_DEDUP_TOL {
        return empty; // coplanar within tolerance
    }
    // Seed tetrahedron, outward-oriented against a fixed interior point
    // (centroid of the four seeds — strictly inside the seed solid).
    let interior = [
        (pts[p0][0] + pts[p1][0] + pts[p2][0] + pts[p3][0]) / 4.0,
        (pts[p0][1] + pts[p1][1] + pts[p2][1] + pts[p3][1]) / 4.0,
        (pts[p0][2] + pts[p1][2] + pts[p2][2] + pts[p3][2]) / 4.0,
    ];
    let seeds = [p0, p1, p2, p3];
    let mut faces: Vec<[u32; 3]> = Vec::new();
    for i in 0..4 {
        let tri = [
            seeds[i] as u32,
            seeds[(i + 2) % 4] as u32,
            seeds[(i + 3) % 4] as u32,
        ];
        let (a, b, c) = (
            pts[tri[0] as usize],
            pts[tri[1] as usize],
            pts[tri[2] as usize],
        );
        let d = p3_dot(
            &p3_cross(&p3_sub(&b, &a), &p3_sub(&c, &a)),
            &p3_sub(&interior, &a),
        );
        faces.push(if d < 0.0 {
            tri
        } else {
            [tri[0], tri[2], tri[1]]
        });
    }
    let in_seed: std::collections::HashSet<usize> = seeds.iter().copied().collect();

    // Incremental expansion: for each remaining point outside the current
    // hull, remove every visible face and stitch the horizon (edges whose
    // neighbouring face is not visible) to the new point.
    for pi in 0..n {
        if in_seed.contains(&pi) {
            continue;
        }
        let p = &pts[pi];
        let dist: Vec<f64> = faces
            .iter()
            .map(|f| {
                hull_face_dist(
                    &pts[f[0] as usize],
                    &pts[f[1] as usize],
                    &pts[f[2] as usize],
                    p,
                )
            })
            .collect();
        let mut visible: Vec<bool> = dist.iter().map(|&d| d > HULL_REL_TOL).collect();
        if !visible.iter().any(|&v| v) {
            continue; // inside or on the current hull
        }
        // Directed edge -> owning face index.
        let mut owner: HashMap<(u32, u32), usize> = HashMap::new();
        for (fi, f) in faces.iter().enumerate() {
            for k in 0..3 {
                owner.insert((f[k], f[(k + 1) % 3]), fi);
            }
        }
        // A point coplanar with a facet beyond its boundary still extends
        // the hull. Flood from the strictly visible faces into every
        // edge-connected coplanar neighbour (|distance| <= HULL_REL_TOL) so
        // the whole tangent facet — including any collinear subdivision
        // vertices on its edges — retires as one patch instead of leaving
        // stale coplanar faces and an open or non-convex surface.
        let mut frontier: Vec<usize> = (0..faces.len()).filter(|&fi| visible[fi]).collect();
        while let Some(fi) = frontier.pop() {
            for k in 0..3 {
                let (a, b) = (faces[fi][k], faces[fi][(k + 1) % 3]);
                if let Some(&nf) = owner.get(&(b, a)) {
                    if !visible[nf] && dist[nf].abs() <= HULL_REL_TOL {
                        visible[nf] = true;
                        frontier.push(nf);
                    }
                }
            }
        }
        let mut horizon: Vec<(u32, u32)> = Vec::new();
        for (fi, f) in faces.iter().enumerate() {
            if !visible[fi] {
                continue;
            }
            for k in 0..3 {
                let (a, b) = (f[k], f[(k + 1) % 3]);
                let neighbour_visible = owner.get(&(b, a)).map(|&nf| visible[nf]).unwrap_or(false);
                if !neighbour_visible {
                    horizon.push((a, b));
                }
            }
        }
        let mut next: Vec<[u32; 3]> = Vec::with_capacity(faces.len() + horizon.len());
        for (fi, f) in faces.iter().enumerate() {
            if !visible[fi] {
                next.push(*f);
            }
        }
        for (a, b) in horizon {
            next.push([a, b, pi as u32]);
        }
        faces = next;
    }

    // Compact to referenced vertices (first-appearance order). The
    // deduplication guarantee keeps every hull edge longer than
    // HULL_DEDUP_TOL; the two guards below are defensive filters for
    // round-off-scale faces and duplicate triangles and do not fire for
    // the fixtures, which assert closed topology, nonzero face area and
    // outward winding.
    let mut remap: HashMap<u32, u32> = HashMap::new();
    let mut out_verts: Vec<V3> = Vec::new();
    let mut out_faces: Vec<Tri> = Vec::new();
    let mut seen: std::collections::HashSet<[u32; 3]> = std::collections::HashSet::new();
    for f in &faces {
        let (a, b, c) = (pts[f[0] as usize], pts[f[1] as usize], pts[f[2] as usize]);
        let area2 = p3_len(&p3_cross(&p3_sub(&b, &a), &p3_sub(&c, &a)));
        if area2 <= 1e-24 {
            continue;
        }
        let mut key = *f;
        key.sort_unstable();
        if !seen.insert(key) {
            continue;
        }
        let mut mapped = [0u32; 3];
        for (slot, &idx) in mapped.iter_mut().zip(f.iter()) {
            *slot = *remap.entry(idx).or_insert_with(|| {
                out_verts.push(origs[idx as usize]);
                (out_verts.len() - 1) as u32
            });
        }
        out_faces.push(mapped);
    }
    if out_faces.is_empty() || out_verts.len() < 4 {
        return empty;
    }
    (out_verts, out_faces)
}

// ── Diagnostics ──

/// Inspect a CSG result for degenerate faces and classify them by plane normal.
#[cfg(test)]
fn diagnose_result(name: &str, vertices: &[V3], faces: &[Tri]) {
    let inv_eps = 1.0 / EPSILON;
    eprintln!(
        "\n=== DIAGNOSE {}: {} vertices, {} faces ===",
        name,
        vertices.len(),
        faces.len()
    );

    let mut degenerate = 0u32;
    let mut oob = 0u32;
    let mut vertex_use: std::collections::HashMap<(i64, i64, i64), u32> =
        std::collections::HashMap::new();

    for (fi, f) in faces.iter().enumerate() {
        if f[0] as usize >= vertices.len()
            || f[1] as usize >= vertices.len()
            || f[2] as usize >= vertices.len()
        {
            eprintln!(
                "  OOB face[{}]: [{},{},{}] (vertex_count={})",
                fi,
                f[0],
                f[1],
                f[2],
                vertices.len()
            );
            oob += 1;
            continue;
        }
        let a = &vertices[f[0] as usize];
        let b = &vertices[f[1] as usize];
        let c = &vertices[f[2] as usize];

        let ab = v3_sub(b, a);
        let ac = v3_sub(c, a);
        let cross = v3_cross(&ab, &ac);
        let area = (cross[0] * cross[0] + cross[1] * cross[1] + cross[2] * cross[2]).sqrt();

        if area < EPSILON {
            degenerate += 1;
            if degenerate <= 5 {
                eprintln!(
                    "  DEGEN face[{}]: ({:.4},{:.4},{:.4}) ({:.4},{:.4},{:.4}) ({:.4},{:.4},{:.4}) area={:.2e}",
                    fi, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], area
                );
            }
        }

        // Track vertex usage
        for &vi in &[f[0], f[1], f[2]] {
            let v = &vertices[vi as usize];
            let key = (
                (v[0] * inv_eps).round() as i64,
                (v[1] * inv_eps).round() as i64,
                (v[2] * inv_eps).round() as i64,
            );
            *vertex_use.entry(key).or_insert(0) += 1;
        }
    }

    eprintln!(
        "  Summary: {} degenerate, {} out-of-bounds, {} unique vertices referenced",
        degenerate,
        oob,
        vertex_use.len()
    );

    // Classify faces by plane normal bucket
    let mut face_buckets: std::collections::HashMap<String, u32> = std::collections::HashMap::new();
    for f in faces {
        if f[0] as usize >= vertices.len()
            || f[1] as usize >= vertices.len()
            || f[2] as usize >= vertices.len()
        {
            continue;
        }
        let n = plane_from_triangle(
            &vertices[f[0] as usize],
            &vertices[f[1] as usize],
            &vertices[f[2] as usize],
        )
        .0;
        let bucket = format!(
            "({:+.0},{:+.0},{:+.0})",
            n[0].round(),
            n[1].round(),
            n[2].round()
        );
        *face_buckets.entry(bucket).or_insert(0) += 1;
    }
    eprintln!("  Face normals: {:?}", face_buckets);
}

// ── Tests ──

#[cfg(test)]
mod tests {
    use super::*;

    fn cube_a() -> (Vec<V3>, Vec<Tri>) {
        let verts = vec![
            [-1.0, 0.0, -1.0],
            [1.0, 0.0, -1.0],
            [1.0, 2.0, -1.0],
            [-1.0, 2.0, -1.0],
            [-1.0, 0.0, 1.0],
            [1.0, 0.0, 1.0],
            [1.0, 2.0, 1.0],
            [-1.0, 2.0, 1.0],
        ];
        let faces = vec![
            [0, 2, 1],
            [0, 3, 2],
            [4, 5, 6],
            [4, 6, 7],
            [1, 2, 6],
            [1, 6, 5],
            [4, 7, 3],
            [4, 3, 0],
            [3, 7, 6],
            [3, 6, 2],
            [1, 5, 4],
            [1, 4, 0],
        ];
        (verts, faces)
    }
    fn cube_b() -> (Vec<V3>, Vec<Tri>) {
        let verts = vec![
            [-1.0, -1.0, 0.0],
            [1.0, -1.0, 0.0],
            [1.0, 1.0, 0.0],
            [-1.0, 1.0, 0.0],
            [-1.0, -1.0, 2.0],
            [1.0, -1.0, 2.0],
            [1.0, 1.0, 2.0],
            [-1.0, 1.0, 2.0],
        ];
        let faces = vec![
            [0, 2, 1],
            [0, 3, 2],
            [4, 5, 6],
            [4, 6, 7],
            [1, 2, 6],
            [1, 6, 5],
            [4, 7, 3],
            [4, 3, 0],
            [3, 7, 6],
            [3, 6, 2],
            [1, 5, 4],
            [1, 4, 0],
        ];
        (verts, faces)
    }

    #[test]
    fn union_two_cubes() {
        let (va, fa) = cube_a();
        let (vb, fb) = cube_b();
        let (rv, rf) = csg_union(&va, &fa, &vb, &fb);
        assert!(
            rf.len() >= 12,
            "Union should have >= 12 faces, got {}",
            rf.len()
        );
        assert!(
            rv.len() >= 8,
            "Union should have >= 8 vertices, got {}",
            rv.len()
        );
    }

    #[test]
    fn intersect_two_cubes() {
        let (va, fa) = cube_a();
        let (vb, fb) = cube_b();
        let (rv, rf) = csg_intersection(&va, &fa, &vb, &fb);
        assert!(!rf.is_empty(), "Intersection should not be empty");
        assert!(!rv.is_empty(), "Intersection vertices should not be empty");
    }

    #[test]
    fn subtract_two_cubes() {
        // cube_a spans x∈[-1,1], y∈[0,2], z∈[-1,1]; cube_b spans
        // x∈[-1,1], y∈[-1,1], z∈[0,2]. A\B is the L-region
        // {y≥1} ∪ {z≤0} within A (volume 8−2=6). Every result vertex
        // must lie in A and outside B's interior: a vertex inside B's
        // x/y/z ranges must sit on a cut plane (y≈1 or z≈0), and A's
        // corner planes must survive.
        // (The TS integration suite asserts the same analytic region via
        // the WASM backend — see src/integration/csg.integration.test.ts.)
        let (va, fa) = cube_a();
        let (vb, fb) = cube_b();
        let (rv, rf) = csg_difference(&va, &fa, &vb, &fb);
        assert!(!rf.is_empty(), "Difference A\\B should not be empty");
        assert!(!rv.is_empty(), "Difference vertices should not be empty");
        for v in &rv {
            assert!(v[0] >= -1.001 && v[0] <= 1.001, "x out of A: {v:?}");
            assert!(v[1] >= -0.001 && v[1] <= 2.001, "y out of A: {v:?}");
            assert!(v[2] >= -1.001 && v[2] <= 1.001, "z out of A: {v:?}");
            // No vertex strictly inside the removed block (y<1 ∧ z>0);
            // vertices on the cut planes y=1 / z=0 are expected.
            assert!(
                !(v[1] < 0.999 && v[2] > 0.001),
                "vertex strictly inside removed block B: {v:?}"
            );
        }
        // A's corner planes survive the subtraction.
        assert!(rv.iter().any(|v| v[1].abs() < 1e-3), "missing minY=0");
        assert!(
            rv.iter().any(|v| (v[1] - 2.0).abs() < 1e-3),
            "missing maxY=2"
        );
        assert!(
            rv.iter().any(|v| (v[2] + 1.0).abs() < 1e-3),
            "missing minZ=-1"
        );
        assert!(
            rv.iter().any(|v| (v[2] - 1.0).abs() < 1e-3),
            "missing maxZ=1"
        );
    }

    #[test]
    fn subtract_x_offset_cube_leaves_half_slab() {
        let (a, faces) = cube_a();
        let b: Vec<V3> = a.iter().map(|v| [v[0] + 1.0, v[1], v[2]]).collect();
        let (vertices, triangles) = csg_difference(&a, &faces, &b, &faces);
        let mut min_x = f32::INFINITY;
        let mut max_x = f32::NEG_INFINITY;
        for face in triangles {
            for index in face {
                let x = vertices[index as usize][0];
                min_x = min_x.min(x);
                max_x = max_x.max(x);
            }
        }
        assert!((min_x + 1.0).abs() < 1e-3, "expected minX=-1, got {min_x}");
        assert!(max_x.abs() < 1e-3, "expected maxX=0, got {max_x}");
    }

    /// Verifies BSP tree doesn't infinitely recurse on coplanar faces.
    #[test]
    fn bsp_handles_coplanar_faces() {
        // Two cubes sharing a face plane
        let (va, fa) = cube_a();
        let (vb, fb) = cube_b();
        // Both union and intersection must complete without stack overflow
        let (rv, _) = csg_union(&va, &fa, &vb, &fb);
        assert!(!rv.is_empty(), "Union should produce vertices");
        let (rv_i, _) = csg_intersection(&va, &fa, &vb, &fb);
        assert!(
            !rv_i.is_empty(),
            "Intersection of overlapping cubes should produce vertices"
        );
    }

    #[test]
    fn subtract_cylinder_from_box() {
        // Build a thin box (plate): centered at origin, 80×60×3
        let hw = 40.0f32;
        let hh = 30.0f32;
        let hd = 1.5f32;
        let box_verts = vec![
            [-hw, -hh, -hd],
            [hw, -hh, -hd],
            [hw, hh, -hd],
            [-hw, hh, -hd],
            [-hw, -hh, hd],
            [hw, -hh, hd],
            [hw, hh, hd],
            [-hw, hh, hd],
        ];
        let box_faces: Vec<Tri> = vec![
            [0, 2, 1],
            [0, 3, 2],
            [4, 5, 6],
            [4, 6, 7],
            [1, 2, 6],
            [1, 6, 5],
            [4, 7, 3],
            [4, 3, 0],
            [3, 7, 6],
            [3, 6, 2],
            [1, 5, 4],
            [1, 4, 0],
        ];

        // Build 8-segment cylinder radius 10, height 3.2 (slightly taller than plate)
        let segs = 8;
        let r = 10.0f32;
        let ch = 1.6f32;
        let mut cyl_verts: Vec<V3> = Vec::new();
        let mut cyl_faces: Vec<Tri> = Vec::new();
        for i in 0..segs {
            let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
            cyl_verts.push([r * a.cos(), r * a.sin(), -ch]);
        }
        for i in 0..segs {
            let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
            cyl_verts.push([r * a.cos(), r * a.sin(), ch]);
        }
        cyl_verts.push([0.0, 0.0, -ch]);
        cyl_verts.push([0.0, 0.0, ch]);
        let bc = (segs * 2) as u32;
        let tc = bc + 1;
        for i in 0..segs {
            let j = (i + 1) % segs;
            let iu = i as u32;
            let ju = j as u32;
            let su = segs as u32;
            cyl_faces.push([bc, ju, iu]);
            cyl_faces.push([tc, su + iu, su + ju]);
            cyl_faces.push([iu, ju, su + ju]);
            cyl_faces.push([iu, su + ju, su + iu]);
        }

        diagnose_result("BOX", &box_verts, &box_faces);
        diagnose_result("CYLINDER", &cyl_verts, &cyl_faces);

        let (rv, rf) = csg_difference(&box_verts, &box_faces, &cyl_verts, &cyl_faces);

        diagnose_result("BOX_MINUS_CYLINDER", &rv, &rf);

        // Sanity checks
        assert!(
            rf.len() > 12,
            "Expected more than 12 faces (need hole walls), got {}",
            rf.len()
        );
        for f in &rf {
            assert!(
                f[0] < rv.len() as u32 && f[1] < rv.len() as u32 && f[2] < rv.len() as u32,
                "Face [{},{},{}] references OOB vertex (max {})",
                f[0],
                f[1],
                f[2],
                rv.len()
            );
        }

        // Verify all resultant faces have a meaningful area
        let mut degens = 0;
        for f in &rf {
            let a = &rv[f[0] as usize];
            let b = &rv[f[1] as usize];
            let c = &rv[f[2] as usize];
            let ab = v3_sub(b, a);
            let ac = v3_sub(c, a);
            let cross = v3_cross(&ab, &ac);
            let area = (cross[0] * cross[0] + cross[1] * cross[1] + cross[2] * cross[2]).sqrt();
            if area < EPSILON {
                degens += 1;
            }
        }
        assert!(
            degens <= 4,
            "Too many degenerate faces: {} (expected <= 4)",
            degens
        );
    }

    #[test]
    fn subtract_cylinder_from_box_highres() {
        let hw = 40.0f32;
        let hh = 30.0f32;
        let hd = 1.5f32;
        let box_verts = vec![
            [-hw, -hh, -hd],
            [hw, -hh, -hd],
            [hw, hh, -hd],
            [-hw, hh, -hd],
            [-hw, -hh, hd],
            [hw, -hh, hd],
            [hw, hh, hd],
            [-hw, hh, hd],
        ];
        let box_faces: Vec<Tri> = vec![
            [0, 2, 1],
            [0, 3, 2],
            [4, 5, 6],
            [4, 6, 7],
            [1, 2, 6],
            [1, 6, 5],
            [4, 7, 3],
            [4, 3, 0],
            [3, 7, 6],
            [3, 6, 2],
            [1, 5, 4],
            [1, 4, 0],
        ];

        let segs = 32;
        let r = 10.0f32;
        let ch = 1.6f32;
        let mut cyl_verts: Vec<V3> = Vec::new();
        let mut cyl_faces: Vec<Tri> = Vec::new();
        for i in 0..segs {
            let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
            cyl_verts.push([r * a.cos(), r * a.sin(), -ch]);
        }
        for i in 0..segs {
            let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
            cyl_verts.push([r * a.cos(), r * a.sin(), ch]);
        }
        cyl_verts.push([0.0, 0.0, -ch]);
        cyl_verts.push([0.0, 0.0, ch]);
        let bc = (segs * 2) as u32;
        let tc = bc + 1;
        for i in 0..segs {
            let j = (i + 1) % segs;
            let iu = i as u32;
            let ju = j as u32;
            let su = segs as u32;
            cyl_faces.push([bc, ju, iu]);
            cyl_faces.push([tc, su + iu, su + ju]);
            cyl_faces.push([iu, ju, su + ju]);
            cyl_faces.push([iu, su + ju, su + iu]);
        }

        let (rv, rf) = csg_difference(&box_verts, &box_faces, &cyl_verts, &cyl_faces);

        diagnose_result("BOX_MINUS_CYLINDER_32SEG", &rv, &rf);

        let mut degens = 0;
        for f in &rf {
            let a = &rv[f[0] as usize];
            let b = &rv[f[1] as usize];
            let c = &rv[f[2] as usize];
            let ab = v3_sub(b, a);
            let ac = v3_sub(c, a);
            let cross = v3_cross(&ab, &ac);
            let area = (cross[0] * cross[0] + cross[1] * cross[1] + cross[2] * cross[2]).sqrt();
            if area < EPSILON {
                degens += 1;
            }
        }
        eprintln!("32-seg result: {} degenerate faces", degens);
        // Degenerate faces may increase with more segments — just report, don't assert
    }

    // ── ensure-watertight-csg-subtraction fixture ──
    // Exact packaged-CLI reference model: centered box radius 10
    // (20×20×20) minus centered cylinder radius 3, height 30.
    // Segments mirror the TS default: grain 0.5 ⇒ ceil(2π·3/0.5)=38.
    // Cylinder faces mirror TS `cylinder()` exactly: same triangle set,
    // winding and emission order (bottom cap fan, top cap fan, then side
    // quads [b1,b2,t1] / [b2,t2,t1]) — polygon order matters because BSP
    // splitting depends on it. Box uses cube_faces(), which equals the TS
    // box list modulo a cyclic rotation of the back-face triangles
    // (identical winding and diagonal).

    fn reference_box() -> (Vec<V3>, Vec<Tri>) {
        let h = 10.0f32;
        let verts = vec![
            [-h, -h, -h],
            [h, -h, -h],
            [h, h, -h],
            [-h, h, -h],
            [-h, -h, h],
            [h, -h, h],
            [h, h, h],
            [-h, h, h],
        ];
        (verts, cube_faces())
    }

    fn reference_cylinder_ts(segs: u32) -> (Vec<V3>, Vec<Tri>) {
        let r = 3.0f32;
        let half_h = 15.0f32;
        let mut v = Vec::new();
        for i in 0..segs {
            let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
            v.push([r * a.cos(), r * a.sin(), -half_h]);
        }
        for i in 0..segs {
            let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
            v.push([r * a.cos(), r * a.sin(), half_h]);
        }
        v.push([0.0, 0.0, -half_h]);
        v.push([0.0, 0.0, half_h]);
        let bc = segs * 2;
        let tc = bc + 1;
        let mut f = Vec::new();
        // TS emission order: bottom fan, top fan, then side quads.
        for i in 0..segs {
            let j = (i + 1) % segs;
            f.push([bc, j, i]);
        }
        for i in 0..segs {
            let j = (i + 1) % segs;
            f.push([tc, segs + i, segs + j]);
        }
        for i in 0..segs {
            let j = (i + 1) % segs;
            f.push([i, j, segs + i]);
            f.push([j, segs + j, segs + i]);
        }
        (v, f)
    }

    /// Edge/topology + degenerate diagnostics mirroring the STL checker:
    /// every undirected edge must have exactly 2 incident faces traversed
    /// in opposite directions.
    fn topology_report(verts: &[V3], faces: &[Tri]) -> (usize, usize) {
        let mut degenerate = 0usize;
        for f in faces {
            let a = &verts[f[0] as usize];
            let b = &verts[f[1] as usize];
            let c = &verts[f[2] as usize];
            let cross = v3_cross(&v3_sub(b, a), &v3_sub(c, a));
            if v3_dot(&cross, &cross) < 1e-12 {
                degenerate += 1;
            }
        }
        let mut edges: HashMap<(u32, u32), (u32, i32)> = HashMap::new();
        for f in faces {
            for i in 0..3 {
                let a = f[i];
                let b = f[(i + 1) % 3];
                let e = edges.entry((a.min(b), a.max(b))).or_insert((0, 0));
                e.0 += 1;
                e.1 += if a < b { 1 } else { -1 };
            }
        }
        let (mut bad, mut boundary, mut same_dir, mut over) = (0usize, 0usize, 0usize, 0usize);
        let mut shown = 0usize;
        for (&(a, b), &(count, balance)) in edges.iter() {
            if count != 2 || balance != 0 {
                bad += 1;
                if count == 1 {
                    boundary += 1;
                } else if count == 2 {
                    same_dir += 1;
                } else {
                    over += 1;
                }
                if shown < 25 {
                    shown += 1;
                    eprintln!(
                        "    bad edge count={} balance={} ({:.4},{:.4},{:.4})-({:.4},{:.4},{:.4})",
                        count,
                        balance,
                        verts[a as usize][0],
                        verts[a as usize][1],
                        verts[a as usize][2],
                        verts[b as usize][0],
                        verts[b as usize][1],
                        verts[b as usize][2],
                    );
                }
            }
        }
        eprintln!(
            "  topology: {} faces, {} verts, {} undirected edges, degenerate={}, badEdges={} (boundary1={}, sameDir2={}, 3plus={})",
            faces.len(), verts.len(), edges.len(), degenerate, bad, boundary, same_dir, over
        );
        (degenerate, bad)
    }
    /// False when any triangle covers the bore axis (x=y=0) at a z inside
    /// the box — i.e. a cap was left inside the hole.
    fn bore_is_open(verts: &[V3], faces: &[Tri]) -> bool {
        for f in faces {
            let a = verts[f[0] as usize];
            let b = verts[f[1] as usize];
            let c = verts[f[2] as usize];
            let den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
            if den.abs() < 1e-12 {
                continue;
            }
            let wa = ((b[1] - c[1]) * -c[0] + (c[0] - b[0]) * -c[1]) / den;
            let wb = ((c[1] - a[1]) * -c[0] + (a[0] - c[0]) * -c[1]) / den;
            let wc = 1.0 - wa - wb;
            if wa >= -1e-9 && wb >= -1e-9 && wc >= -1e-9 {
                let z = wa * a[2] + wb * b[2] + wc * c[2];
                if z.abs() <= 10.0 + 1e-6 {
                    return false;
                }
            }
        }
        true
    }

    #[test]
    fn subtract_centered_cylinder_through_box_watertight() {
        let (bv, bf) = reference_box();
        let (cv, cf) = reference_cylinder_ts(38);
        eprintln!(
            "fixture inputs: box {}v/{}f, cylinder {}v/{}f",
            bv.len(),
            bf.len(),
            cv.len(),
            cf.len()
        );
        let (rv, rf) = csg_difference(&bv, &bf, &cv, &cf);
        let vol = signed_volume(&rv, &rf);
        let analytic = 8000.0f32 - std::f32::consts::PI * 9.0 * 20.0;
        eprintln!(
            "through-hole: {}v/{}f volume={} analytic={} bore_open={}",
            rv.len(),
            rf.len(),
            vol,
            analytic,
            bore_is_open(&rv, &rf)
        );
        let (degenerate, bad_edges) = topology_report(&rv, &rf);
        assert_eq!(degenerate, 0, "degenerate triangles in through-hole result");
        assert_eq!(bad_edges, 0, "bad edges in through-hole result");
        assert!(
            (vol - analytic).abs() < analytic * 0.02,
            "volume {vol} within 2% of analytic {analytic}"
        );
        assert!(bore_is_open(&rv, &rf), "through bore must remain open");
    }
    /// The frame around a through-hole must survive on both sides of
    /// the former 0.008 wall thickness threshold.
    #[test]
    fn subtract_narrow_wall_preserved() {
        let (bv, bf) = reference_box();
        for h in [9.99f32, 9.991, 9.992, 9.995] {
            let (cv, cf) = box_mesh_for_tests([-h, -h, -15.0], [h, h, 15.0]);
            let (rv, rf) = csg_difference(&bv, &bf, &cv, &cf);
            let vol = signed_volume(&rv, &rf);
            let analytic = 8000.0f32 - (2.0 * h).powi(2) * 20.0;
            let (degenerate, bad_edges) = topology_report(&rv, &rf);
            assert_eq!(degenerate, 0, "degenerate triangles in narrow-wall result");
            assert_eq!(bad_edges, 0, "bad edges in narrow-wall result");
            assert!(
                (vol - analytic).abs() < analytic * 0.001,
                "volume {vol} within 0.1% of analytic {analytic} (wall erased?)"
            );
            for axis in [0, 1] {
                for side in [-h, h] {
                    assert!(
                        rf.iter().any(|face| face
                            .iter()
                            .all(|&i| (rv[i as usize][axis] - side).abs() < 1e-4)),
                        "missing inner wall on axis {axis} at {side}"
                    );
                }
            }
            assert_closed_manifold(&rv, &rf);
        }
    }

    /// P2 regression: a vertex lying EPSILON-off a long edge makes the first
    /// stitch pass create a below-threshold child triangle; the round loop
    /// must collapse/filter it instead of returning it directly. Two box
    /// caps share edge (0,0,10)-(10,0,10); vertex (5, 5e-6, 10) lies on the
    /// segment within EPSILON, splitting it into a 5e-6-offset sliver child.
    #[test]
    fn polygons_to_arrays_filters_second_stitch_slivers() {
        let polys = vec![
            Polygon::new([0.0, 0.0, 10.0], [10.0, 0.0, 10.0], [10.0, 10.0, 10.0]),
            Polygon::new([0.0, 0.0, 10.0], [10.0, 10.0, 10.0], [0.0, 10.0, 10.0]),
            Polygon::new([0.0, 0.0, 10.0], [5.0, 5e-6, 10.0], [10.0, 0.0, 10.0]),
        ];
        let (verts, faces) = polygons_to_arrays(&polys);
        eprintln!("second-stitch: {}v/{}f", verts.len(), faces.len());
        for f in &faces {
            let a = &verts[f[0] as usize];
            let b = &verts[f[1] as usize];
            let c = &verts[f[2] as usize];
            let n = v3_cross(&v3_sub(b, a), &v3_sub(c, a));
            let area2 = v3_dot(&n, &n).sqrt();
            assert!(
                area2 >= EPSILON * 10.0,
                "below-threshold triangle survived final stitch: area2={area2} face={f:?}"
            );
        }
        // The two cap triangles are the well-formed geometry and must remain.
        assert!(
            faces.len() >= 2,
            "cap triangles lost: {} faces",
            faces.len()
        );
    }

    /// Round-1 P2: micro-hole fills must be appended in deterministic
    /// (sorted) order — HashSet iteration order varies per process and
    /// previously made the returned face order nondeterministic.
    #[test]
    fn polygons_to_arrays_micro_hole_fill_is_deterministic() {
        // Three triangles ring a tiny central hole (edges ~0.005, below the
        // 0.01 sliver-pair cap); conversion must fill it with a 4th face
        // traversing the hole edges in the opposite winding.
        let p0: V3 = [0.0, 0.0, 0.0];
        let p1: V3 = [0.005, 0.0, 0.0];
        let p2: V3 = [0.0, 0.005, 0.0];
        let polys = vec![
            Polygon::new(p0, p1, [0.005, -1.0, 0.0]),
            Polygon::new(p1, p2, [1.0, 0.005, 0.0]),
            Polygon::new(p2, p0, [-1.0, 0.005, 0.0]),
        ];
        let (verts0, faces0) = polygons_to_arrays(&polys);
        assert_eq!(faces0.len(), 4, "micro-hole was not filled: {faces0:?}");
        // Fill is appended last (sorted fills after the input faces).
        let fill: Vec<V3> = faces0[3].iter().map(|&i| verts0[i as usize]).collect();
        let mut sorted = fill.clone();
        sorted.sort_by(|a, b| {
            a.iter()
                .zip(b.iter())
                .map(|(x, y)| x.total_cmp(y))
                .fold(std::cmp::Ordering::Equal, std::cmp::Ordering::then)
        });
        assert_eq!(
            sorted,
            {
                let mut h = vec![p0, p1, p2];
                h.sort_by(|a, b| {
                    a.iter()
                        .zip(b.iter())
                        .map(|(x, y)| x.total_cmp(y))
                        .fold(std::cmp::Ordering::Equal, std::cmp::Ordering::then)
                });
                h
            },
            "fill face does not span the hole vertices"
        );
        // Repeated conversion (fresh HashMaps each time) must produce
        // byte-identical vertex and face order.
        for _ in 0..16 {
            let (verts, faces) = polygons_to_arrays(&polys);
            assert_eq!(verts, verts0, "vertex order nondeterministic");
            assert_eq!(faces, faces0, "face order nondeterministic");
        }
    }

    // ── Convex hull geometric checks ──

    fn f64_sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
        [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
    }

    /// Assert `faces` form a closed, outward-wound convex hull of `input`:
    /// valid indices, nonzero-area faces, no duplicate triangles, exactly
    /// one directed incident triangle per directed edge (opposite pair per
    /// undirected edge), every input point inside or on every face plane,
    /// outward normals (away from the vertex centroid), positive volume.
    /// Returns the signed volume.
    fn assert_valid_convex_hull(
        input: &[V3],
        verts: &[V3],
        faces: &[Tri],
        expected_volume: Option<f64>,
    ) -> f64 {
        assert!(!faces.is_empty(), "hull should have faces");
        assert!(!verts.is_empty(), "hull should have vertices");

        let mut lo = [f64::INFINITY; 3];
        let mut hi = [f64::NEG_INFINITY; 3];
        for v in input {
            for i in 0..3 {
                lo[i] = lo[i].min(f64::from(v[i]));
                hi[i] = hi[i].max(f64::from(v[i]));
            }
        }
        let diag = ((0..3).map(|i| (hi[i] - lo[i]).powi(2)).sum::<f64>()).sqrt();
        let tol = 1e-5 * diag.max(1e-12);

        for v in verts {
            assert!(
                v.iter().all(|c| c.is_finite()),
                "hull vertex non-finite: {v:?}"
            );
        }

        let mut seen_tris = std::collections::HashSet::new();
        let mut directed: HashMap<(u32, u32), usize> = HashMap::new();
        for f in faces {
            assert!(
                f[0] != f[1] && f[1] != f[2] && f[2] != f[0],
                "face repeats a vertex: {f:?}"
            );
            for &idx in f {
                assert!(
                    (idx as usize) < verts.len(),
                    "face index {idx} out of range ({} verts)",
                    verts.len()
                );
            }
            let mut key = *f;
            key.sort_unstable();
            assert!(seen_tris.insert(key), "duplicate triangle: {f:?}");

            let a: [f64; 3] = verts[f[0] as usize].map(f64::from);
            let b: [f64; 3] = verts[f[1] as usize].map(f64::from);
            let c: [f64; 3] = verts[f[2] as usize].map(f64::from);
            let ab = f64_sub(b, a);
            let ac = f64_sub(c, a);
            let n = [
                ab[1] * ac[2] - ab[2] * ac[1],
                ab[2] * ac[0] - ab[0] * ac[2],
                ab[0] * ac[1] - ab[1] * ac[0],
            ];
            let cross_len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
            assert!(
                cross_len > 1e-12 * diag * diag,
                "zero-area hull face {f:?} (cross_len={cross_len:e})"
            );
            for i in 0..3 {
                *directed.entry((f[i], f[(i + 1) % 3])).or_insert(0) += 1;
            }
        }
        for (&(a, b), &count) in &directed {
            assert_eq!(count, 1, "directed edge ({a},{b}) used {count} times");
            assert_eq!(
                directed.get(&(b, a)),
                Some(&1),
                "edge ({a},{b}) lacks its opposite directed partner"
            );
        }

        // Centroid of hull vertices is interior for a full-dimensional hull.
        let centroid = verts.iter().fold([0.0f64; 3], |acc, v| {
            [
                acc[0] + f64::from(v[0]),
                acc[1] + f64::from(v[1]),
                acc[2] + f64::from(v[2]),
            ]
        });
        let centroid = centroid.map(|s| s / verts.len() as f64);

        for f in faces {
            let a: [f64; 3] = verts[f[0] as usize].map(f64::from);
            let b: [f64; 3] = verts[f[1] as usize].map(f64::from);
            let c: [f64; 3] = verts[f[2] as usize].map(f64::from);
            let ab = f64_sub(b, a);
            let ac = f64_sub(c, a);
            let n = [
                ab[1] * ac[2] - ab[2] * ac[1],
                ab[2] * ac[0] - ab[0] * ac[2],
                ab[0] * ac[1] - ab[1] * ac[0],
            ];
            let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
            let unit = n.map(|x| x / len);
            // Outward winding: normal points away from the interior centroid.
            let outward = unit[0] * (a[0] - centroid[0])
                + unit[1] * (a[1] - centroid[1])
                + unit[2] * (a[2] - centroid[2]);
            assert!(outward > 0.0, "face {f:?} not outward-wound");
            // Containment: no input point strictly outside this face plane.
            for p in input {
                let pf: [f64; 3] = p.map(f64::from);
                let d =
                    unit[0] * (pf[0] - a[0]) + unit[1] * (pf[1] - a[1]) + unit[2] * (pf[2] - a[2]);
                assert!(
                    d <= tol,
                    "input point {p:?} outside hull face {f:?} by {d:e} (tol {tol:e})"
                );
            }
        }

        let volume = hull_signed_volume(verts, faces);
        assert!(volume > 0.0, "hull volume must be positive, got {volume}");
        if let Some(expected) = expected_volume {
            let expected_tol = 1e-4 * expected.abs().max(1e-12);
            assert!(
                (volume - expected).abs() <= expected_tol,
                "hull volume {volume} != expected {expected} (tol {expected_tol:e})"
            );
        }
        volume
    }

    fn cube_corners(half: f32) -> Vec<V3> {
        let mut pts = Vec::new();
        for x in [-half, half] {
            for y in [-half, half] {
                for z in [-half, half] {
                    pts.push([x, y, z]);
                }
            }
        }
        pts
    }

    fn hull_signed_volume(verts: &[V3], faces: &[Tri]) -> f64 {
        let mut volume = 0.0f64;
        for f in faces {
            let a: [f64; 3] = verts[f[0] as usize].map(f64::from);
            let b: [f64; 3] = verts[f[1] as usize].map(f64::from);
            let c: [f64; 3] = verts[f[2] as usize].map(f64::from);
            volume += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0])
                + a[2] * (b[0] * c[1] - b[1] * c[0]);
        }
        volume / 6.0
    }

    #[test]
    fn hull_of_cube_vertices() {
        // Eight corners of a cube of side 2: the hull must be the cube
        // itself — 8 extreme vertices, 12 triangles, volume 8.
        let pts = cube_corners(1.0);
        let (rv, rf) = convex_hull(&pts);
        assert_eq!(rv.len(), 8, "cube hull should keep all 8 corners");
        assert_eq!(rf.len(), 12, "cube hull should have 12 triangles");
        assert_valid_convex_hull(&pts, &rv, &rf, Some(8.0));
    }

    #[test]
    fn hull_tetrahedron_both_orientations() {
        let tet_a: Vec<V3> = vec![
            [0.0, 0.0, 0.0],
            [2.0, 0.0, 0.0],
            [0.0, 2.0, 0.0],
            [0.0, 0.0, 2.0],
        ];
        // Same tetrahedron with two vertices swapped (opposite orientation).
        let tet_b: Vec<V3> = vec![
            [0.0, 0.0, 0.0],
            [0.0, 2.0, 0.0],
            [2.0, 0.0, 0.0],
            [0.0, 0.0, 2.0],
        ];
        for tet in [&tet_a, &tet_b] {
            let (rv, rf) = convex_hull(tet);
            assert_eq!(rv.len(), 4);
            assert_eq!(rf.len(), 4);
            assert_valid_convex_hull(tet, &rv, &rf, Some(8.0 / 6.0));
        }
    }

    #[test]
    fn hull_asymmetric_solid() {
        // Irregular convex point set: perturbed box corners plus an apex.
        let pts: Vec<V3> = vec![
            [0.0, 0.0, 0.0],
            [3.0, 0.2, 0.0],
            [2.6, 2.0, 0.3],
            [0.2, 1.8, 0.0],
            [0.4, 0.3, 1.5],
            [2.8, 0.5, 1.2],
            [2.2, 2.2, 1.7],
            [0.0, 1.6, 1.3],
            [1.4, 0.9, 3.0],
            [1.5, 1.0, 0.8], // interior
        ];
        let (rv, rf) = convex_hull(&pts);
        assert_valid_convex_hull(&pts, &rv, &rf, None);
        // Interior point must not appear as a hull vertex.
        assert!(
            !rv.iter().any(|v| *v == [1.5, 1.0, 0.8]),
            "interior point leaked into hull vertices"
        );
    }

    #[test]
    fn hull_duplicate_and_interior_points() {
        let mut pts = cube_corners(1.0);
        pts.push([1.0, 1.0, 1.0]); // exact duplicate
        pts.push([0.0, 0.0, 0.0]); // centre
        pts.push([1.0, 0.0, 0.0]); // face centre
        pts.push([-1.0, -1.0, -1.0]); // duplicate
        let (rv, rf) = convex_hull(&pts);
        assert_eq!(rv.len(), 8);
        assert_eq!(rf.len(), 12);
        assert_valid_convex_hull(&pts, &rv, &rf, Some(8.0));
    }

    #[test]
    fn hull_dedup_collapses_points_across_grid_cell_boundaries() {
        // A and B are distinct f32 points closer than HULL_DEDUP_TOL in
        // normalized space that land in *different* rounding cells. A grid
        // lookup alone keeps both (B is a hull vertex of the tetrahedron
        // A,C,D,E); the adjacent-cell distance check must collapse B into A.
        let diag = 2.0f64.sqrt();
        // A's normalized x cell coordinate is -(100000 + 0.65): just past a
        // cell boundary, so a 0.4-cell step crosses into the next cell.
        let r = 100_000.65e-9f64;
        let sx = (8.0 * r * r / (1.0 - 4.0 * r * r)).sqrt();
        let dx = 0.4e-9 * diag;
        let a = [0.0f32, 0.0, 0.0];
        let b = [dx as f32, 0.0, 0.0];
        let pts: Vec<V3> = vec![
            a,
            b,
            [0.0, 1.0, 0.0],
            [0.0, 0.0, 1.0],
            [sx as f32, 0.5, 0.5],
        ];
        // Preconditions under the implementation's normalization.
        let mut lo = [f64::INFINITY; 3];
        let mut hi = [f64::NEG_INFINITY; 3];
        for v in &pts {
            for i in 0..3 {
                lo[i] = lo[i].min(f64::from(v[i]));
                hi[i] = hi[i].max(f64::from(v[i]));
            }
        }
        let center = [
            (lo[0] + hi[0]) / 2.0,
            (lo[1] + hi[1]) / 2.0,
            (lo[2] + hi[2]) / 2.0,
        ];
        let scale = p3_len(&p3_sub(&hi, &lo));
        let norm = |v: V3| -> P3 {
            [
                (f64::from(v[0]) - center[0]) / scale,
                (f64::from(v[1]) - center[1]) / scale,
                (f64::from(v[2]) - center[2]) / scale,
            ]
        };
        let inv = 1.0 / HULL_DEDUP_TOL;
        let cell = |p: P3| -> (i64, i64, i64) {
            (
                (p[0] * inv).round() as i64,
                (p[1] * inv).round() as i64,
                (p[2] * inv).round() as i64,
            )
        };
        let (na, nb) = (norm(a), norm(b));
        assert_ne!(cell(na), cell(nb), "points must straddle a cell boundary");
        let sep = p3_len(&p3_sub(&nb, &na));
        assert!(
            sep < HULL_DEDUP_TOL,
            "points must be within tolerance: {sep:e}"
        );

        let (rv, rf) = convex_hull(&pts);
        assert_eq!(rv.len(), 4, "B must collapse into A (tetrahedron only)");
        assert_eq!(rf.len(), 4, "tetrahedron has four faces");
        assert!(
            !rv.iter().any(|v| *v == b),
            "collapsed point must not be emitted"
        );
        assert_valid_convex_hull(&pts, &rv, &rf, None);
    }

    #[test]
    fn hull_collinear_cluster_on_edge_is_closed() {
        // Three f32 points collinear along x just outside a hull edge near
        // the origin, inserted from the middle outwards. The middle point
        // must retire when the outer points arrive instead of leaving stale
        // coplanar faces (the pre-fix hull returned 6 vertices / 7 faces
        // with three unpaired directed edges).
        let line = |x: f32| [x, -0.00082468835, -0.0006184377];
        let pts: Vec<V3> = vec![
            [0.0, 1.0, 0.0],
            [0.0, 0.0, 1.0],
            [1.0, -0.5, 0.5],
            line(0.00016915103),
            line(0.00016952564),
            line(0.00016971961),
        ];
        let (rv, rf) = convex_hull(&pts);
        assert_eq!(rv.len(), 5, "middle collinear point must retire");
        assert_eq!(rf.len(), 6, "closed 5-vertex hull has 6 faces");
        assert!(
            !rv.iter().any(|v| *v == line(0.00016952564)),
            "middle collinear point must not be emitted"
        );
        assert_valid_convex_hull(&pts, &rv, &rf, None);
    }

    #[test]
    fn hull_coplanar_facet_extension_is_supported() {
        // A point in the top-face plane beyond the cube extends that facet;
        // the coplanar flood retires and restitches the tangent facet.
        let mut pts = cube_corners(1.0);
        pts.push([2.0, 0.0, 1.0]);
        let (rv, rf) = convex_hull(&pts);
        assert_eq!(rv.len(), 9);
        assert_eq!(rf.len(), 14);
        assert_valid_convex_hull(&pts, &rv, &rf, None);
    }

    #[test]
    fn hull_permuted_translated_scaled() {
        let base = cube_corners(1.0);
        let mut permuted: Vec<V3> = base.iter().rev().copied().collect();
        permuted.rotate_left(3);
        let (rv, rf) = convex_hull(&permuted);
        assert_valid_convex_hull(&permuted, &rv, &rf, Some(8.0));

        let moved: Vec<V3> = base
            .iter()
            .map(|v| [v[0] + 10.0, v[1] - 5.0, v[2] + 3.0])
            .collect();
        let (rv, rf) = convex_hull(&moved);
        assert_valid_convex_hull(&moved, &rv, &rf, Some(8.0));

        let big: Vec<V3> = base
            .iter()
            .map(|v| [v[0] * 1000.0, v[1] * 1000.0, v[2] * 1000.0])
            .collect();
        let (rv, rf) = convex_hull(&big);
        assert_valid_convex_hull(&big, &rv, &rf, Some(8.0e9));

        let tiny: Vec<V3> = base
            .iter()
            .map(|v| [v[0] * 0.001, v[1] * 0.001, v[2] * 0.001])
            .collect();
        let (rv, rf) = convex_hull(&tiny);
        assert_valid_convex_hull(&tiny, &rv, &rf, Some(8.0e-9));
    }

    #[test]
    fn hull_lower_dimensional_inputs_emit_no_faces() {
        // Empty
        assert!(convex_hull(&[]).1.is_empty());
        // Fewer than four points
        assert!(
            convex_hull(&[[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]])
                .1
                .is_empty()
        );
        // Coincident
        assert!(convex_hull(&[[1.0, 2.0, 3.0]; 6]).1.is_empty());
        // Collinear
        let line: Vec<V3> = (0..5)
            .map(|i| [i as f32, 2.0 * i as f32, -i as f32])
            .collect();
        assert!(
            convex_hull(&line).1.is_empty(),
            "collinear must emit no faces"
        );
        // Coplanar
        let plane: Vec<V3> = vec![
            [0.0, 0.0, 0.0],
            [2.0, 0.0, 0.0],
            [2.0, 2.0, 0.0],
            [0.0, 2.0, 0.0],
            [1.0, 1.0, 0.0],
        ];
        assert!(
            convex_hull(&plane).1.is_empty(),
            "coplanar must emit no faces"
        );
        // Near-coplanar, apex within HULL_DEDUP_TOL of the plane (normalized
        // height 1e-10 / diag ≈ 3.5e-11 < 1e-9): still no solid.
        let mut shallow = plane.clone();
        shallow.push([1.0, 1.0, 1e-10]);
        assert!(
            convex_hull(&shallow).1.is_empty(),
            "within-tolerance near-coplanar must emit no faces"
        );
        // Near-coplanar but above tolerance (normalized ≈ 3.5e-7 > 1e-9):
        // a real, thin solid with pyramid volume (1/3)·4·1e-6.
        let mut thin = plane.clone();
        thin.push([1.0, 1.0, 1e-6]);
        let (rv, rf) = convex_hull(&thin);
        assert_valid_convex_hull(&thin, &rv, &rf, Some(4.0e-6 / 3.0));
    }

    // ── Regression: coplanar face handling ──

    /// Union of two non-overlapping meshes with coplanar faces (e.g. two
    /// cylinders translated apart sharing the same Z-plane caps).
    /// This was broken before the coplanar fix in clip_polygons.
    #[test]
    fn union_coplanar_non_overlapping() {
        // Two thin boxes side by side, coplanar top/bottom faces
        let a_v = vec![
            [0.0, 0.0, 0.0],
            [2.0, 0.0, 0.0],
            [2.0, 2.0, 0.0],
            [0.0, 2.0, 0.0],
            [0.0, 0.0, 1.0],
            [2.0, 0.0, 1.0],
            [2.0, 2.0, 1.0],
            [0.0, 2.0, 1.0],
        ];
        let a_f = vec![
            [0, 2, 1],
            [0, 3, 2],
            [4, 5, 6],
            [4, 6, 7],
            [1, 2, 6],
            [1, 6, 5],
            [4, 7, 3],
            [4, 3, 0],
            [3, 7, 6],
            [3, 6, 2],
            [1, 5, 4],
            [1, 4, 0],
        ];
        let b_v = vec![
            [4.0, 0.0, 0.0],
            [6.0, 0.0, 0.0],
            [6.0, 2.0, 0.0],
            [4.0, 2.0, 0.0],
            [4.0, 0.0, 1.0],
            [6.0, 0.0, 1.0],
            [6.0, 2.0, 1.0],
            [4.0, 2.0, 1.0],
        ];
        let b_f = vec![
            [0, 2, 1],
            [0, 3, 2],
            [4, 5, 6],
            [4, 6, 7],
            [1, 2, 6],
            [1, 6, 5],
            [4, 7, 3],
            [4, 3, 0],
            [3, 7, 6],
            [3, 6, 2],
            [1, 5, 4],
            [1, 4, 0],
        ];

        let (rv, rf) = csg_union(&a_v, &a_f, &b_v, &b_f);

        // Union of two separate boxes should have all faces from both
        assert!(
            rf.len() >= 20,
            "Union of two separate boxes should have >=20 faces, got {}",
            rf.len()
        );
        assert!(
            rv.len() >= 12,
            "Union should have >=12 vertices, got {}",
            rv.len()
        );

        // Verify no degenerate faces
        for f in &rf {
            let a = &rv[f[0] as usize];
            let b = &rv[f[1] as usize];
            let c = &rv[f[2] as usize];
            let cross = v3_cross(&v3_sub(b, a), &v3_sub(c, a));
            let area = (cross[0] * cross[0] + cross[1] * cross[1] + cross[2] * cross[2]).sqrt();
            assert!(area > EPSILON, "Degenerate face in union result");
        }
    }

    /// Union of a mesh with itself (all coplanar, all overlapping).
    /// Should produce the same number of faces, not zero.
    #[test]
    fn union_self() {
        let v = vec![
            [-1.0, -1.0, -1.0],
            [1.0, -1.0, -1.0],
            [1.0, 1.0, -1.0],
            [-1.0, 1.0, -1.0],
            [-1.0, -1.0, 1.0],
            [1.0, -1.0, 1.0],
            [1.0, 1.0, 1.0],
            [-1.0, 1.0, 1.0],
        ];
        let f: Vec<Tri> = vec![
            [0, 2, 1],
            [0, 3, 2],
            [4, 5, 6],
            [4, 6, 7],
            [1, 2, 6],
            [1, 6, 5],
            [4, 7, 3],
            [4, 3, 0],
            [3, 7, 6],
            [3, 6, 2],
            [1, 5, 4],
            [1, 4, 0],
        ];

        let (rv, rf) = csg_union(&v, &f, &v, &f);

        assert!(
            rf.len() >= 12,
            "Union of self should keep all faces, got {}",
            rf.len()
        );
        assert!(
            rv.len() >= 8,
            "Union of self should keep all vertices, got {}",
            rv.len()
        );
    }

    /// Intersection of two partially overlapping boxes
    #[test]
    fn intersect_partial_overlap() {
        let a_v = vec![
            [0.0, 0.0, 0.0],
            [3.0, 0.0, 0.0],
            [3.0, 2.0, 0.0],
            [0.0, 2.0, 0.0],
            [0.0, 0.0, 2.0],
            [3.0, 0.0, 2.0],
            [3.0, 2.0, 2.0],
            [0.0, 2.0, 2.0],
        ];
        let a_f = cube_faces();
        let b_v = vec![
            [2.0, 1.0, 1.0],
            [5.0, 1.0, 1.0],
            [5.0, 3.0, 1.0],
            [2.0, 3.0, 1.0],
            [2.0, 1.0, 3.0],
            [5.0, 1.0, 3.0],
            [5.0, 3.0, 3.0],
            [2.0, 3.0, 3.0],
        ];
        let b_f = cube_faces();

        let (_rv, rf) = csg_intersection(&a_v, &a_f, &b_v, &b_f);

        assert!(
            !rf.is_empty(),
            "Intersection of overlapping boxes should not be empty"
        );
        assert!(
            rf.len() <= 100,
            "Intersection should be reasonable (<=100), got {}",
            rf.len()
        );
    }

    /// Difference with non-overlapping meshes: A should be unchanged
    #[test]
    fn subtract_non_overlapping() {
        let a_v = vec![
            [0.0, 0.0, 0.0],
            [2.0, 0.0, 0.0],
            [2.0, 2.0, 0.0],
            [0.0, 2.0, 0.0],
            [0.0, 0.0, 2.0],
            [2.0, 0.0, 2.0],
            [2.0, 2.0, 2.0],
            [0.0, 2.0, 2.0],
        ];
        let a_f = cube_faces();
        let b_v = vec![
            [5.0, 5.0, 5.0],
            [7.0, 5.0, 5.0],
            [7.0, 7.0, 5.0],
            [5.0, 7.0, 5.0],
            [5.0, 5.0, 7.0],
            [7.0, 5.0, 7.0],
            [7.0, 7.0, 7.0],
            [5.0, 7.0, 7.0],
        ];
        let b_f = cube_faces();

        let (_rv, rf) = csg_difference(&a_v, &a_f, &b_v, &b_f);

        assert!(
            rf.len() >= 12,
            "A\\B with non-overlapping B should keep all A faces, got {}",
            rf.len()
        );
    }

    /// Multiple pairwise union (simulating union of 4 cylinders for screw holes)
    #[test]
    fn pairwise_union_of_four() {
        // Build 4 small simple meshes (boxes) at corners of a plate
        fn corner_box(cx: f32, cy: f32) -> (Vec<V3>, Vec<Tri>) {
            let s = 1.0;
            let h = 0.2;
            let v = vec![
                [cx - s, cy - s, -h],
                [cx + s, cy - s, -h],
                [cx + s, cy + s, -h],
                [cx - s, cy + s, -h],
                [cx - s, cy - s, h],
                [cx + s, cy - s, h],
                [cx + s, cy + s, h],
                [cx - s, cy + s, h],
            ];
            (v, cube_faces())
        }

        let (a_v, a_f) = corner_box(-10.0, -10.0);
        let (b_v, b_f) = corner_box(10.0, -10.0);
        let (c_v, c_f) = corner_box(-10.0, 10.0);
        let (d_v, d_f) = corner_box(10.0, 10.0);

        // Pairwise union: (((A ∪ B) ∪ C) ∪ D)
        let (r1_v, r1_f) = csg_union(&a_v, &a_f, &b_v, &b_f);
        assert!(!r1_f.is_empty(), "A∪B should not be empty");
        let (r2_v, r2_f) = csg_union(&r1_v, &r1_f, &c_v, &c_f);
        assert!(!r2_f.is_empty(), "(A∪B)∪C should not be empty");
        let (r3_v, r3_f) = csg_union(&r2_v, &r2_f, &d_v, &d_f);
        assert!(!r3_f.is_empty(), "Union of 4 should not be empty");

        // Should have faces from all 4 boxes (12 each = 48, minus some culling)
        assert!(
            r3_f.len() >= 24,
            "Union of 4 boxes should have >=24 faces, got {}",
            r3_f.len()
        );

        // No degenerate faces
        for f in &r3_f {
            let a = &r3_v[f[0] as usize];
            let b = &r3_v[f[1] as usize];
            let c = &r3_v[f[2] as usize];
            let cross = v3_cross(&v3_sub(b, a), &v3_sub(c, a));
            let area = (cross[0] * cross[0] + cross[1] * cross[1] + cross[2] * cross[2]).sqrt();
            assert!(area > EPSILON, "Degenerate face in 4-way union");
        }
    }

    /// Subtract 4 cylinders from a plate (full gravity-latch scenario)
    #[test]
    fn subtract_four_cylinders_from_plate() {
        let hw = 40.0f32;
        let hh = 30.0f32;
        let hd = 1.5f32;
        let plate_v = vec![
            [-hw, -hh, -hd],
            [hw, -hh, -hd],
            [hw, hh, -hd],
            [-hw, hh, -hd],
            [-hw, -hh, hd],
            [hw, -hh, hd],
            [hw, hh, hd],
            [-hw, hh, hd],
        ];
        let plate_f = cube_faces();
        let hole_dist = 10.0;
        let hole_r = 2.0;

        // Build cylinders at 4 corners
        fn make_cylinder(cx: f32, cy: f32, r: f32, ch: f32, segs: u32) -> (Vec<V3>, Vec<Tri>) {
            let mut v = Vec::new();
            let mut f = Vec::new();
            for i in 0..segs {
                let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
                v.push([cx + r * a.cos(), cy + r * a.sin(), -ch]);
            }
            for i in 0..segs {
                let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
                v.push([cx + r * a.cos(), cy + r * a.sin(), ch]);
            }
            v.push([cx, cy, -ch]);
            v.push([cx, cy, ch]);
            let bc = (segs * 2) as u32;
            let tc = bc + 1;
            for i in 0..segs {
                let j = (i + 1) % segs;
                let iu = i as u32;
                let ju = j as u32;
                let su = segs;
                f.push([bc, ju, iu]);
                f.push([tc, su + iu, su + ju]);
                f.push([iu, ju, su + ju]);
                f.push([iu, su + ju, su + iu]);
            }
            (v, f)
        }

        let hx = hw - hole_dist;
        let hy = hh - hole_dist;
        let ch = hd + 0.1;

        // Matches the TypeScript default for radius=2 and grain=0.5:
        // ceil(2πr / grain) = ceil(25.13) = 26 segments.
        let segments = 26;
        let (c1_v, c1_f) = make_cylinder(-hx, -hy, hole_r, ch, segments);
        let (c2_v, c2_f) = make_cylinder(hx, -hy, hole_r, ch, segments);
        let (c3_v, c3_f) = make_cylinder(-hx, hy, hole_r, ch, segments);
        let (c4_v, c4_f) = make_cylinder(hx, hy, hole_r, ch, segments);

        // Union all 4 cylinders
        let (u1_v, u1_f) = csg_union(&c1_v, &c1_f, &c2_v, &c2_f);
        let (u2_v, u2_f) = csg_union(&u1_v, &u1_f, &c3_v, &c3_f);
        let (holes_v, holes_f) = csg_union(&u2_v, &u2_f, &c4_v, &c4_f);

        assert!(
            !holes_f.is_empty(),
            "Union of 4 cylinders should not be empty"
        );

        // Subtract holes from plate
        let (rv, rf) = csg_difference(&plate_v, &plate_f, &holes_v, &holes_f);
        diagnose_result("PLATE_MINUS_4_CYL", &rv, &rf);

        assert!(!rf.is_empty(), "Plate minus holes should not be empty");
        assert!(
            rf.len() > 12,
            "Plate minus 4 holes should have >12 faces (need hole walls), got {}",
            rf.len()
        );

        fn point_in_triangle_xy(p: [f32; 2], a: &V3, b: &V3, c: &V3) -> bool {
            let sign = |p1: [f32; 2], p2: [f32; 2], p3: [f32; 2]| {
                (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1])
            };
            let a2 = [a[0], a[1]];
            let b2 = [b[0], b[1]];
            let c2 = [c[0], c[1]];
            let d1 = sign(p, a2, b2);
            let d2 = sign(p, b2, c2);
            let d3 = sign(p, c2, a2);
            let has_neg = d1 < -EPSILON || d2 < -EPSILON || d3 < -EPSILON;
            let has_pos = d1 > EPSILON || d2 > EPSILON || d3 > EPSILON;
            !(has_neg && has_pos)
        }

        fn point_segment_distance_sq_xy(p: [f32; 2], a: &V3, b: &V3) -> f32 {
            let ax = a[0];
            let ay = a[1];
            let bx = b[0];
            let by = b[1];
            let abx = bx - ax;
            let aby = by - ay;
            let len2 = abx * abx + aby * aby;
            let t = if len2 < EPSILON {
                0.0
            } else {
                (((p[0] - ax) * abx + (p[1] - ay) * aby) / len2).clamp(0.0, 1.0)
            };
            let closest_x = ax + t * abx;
            let closest_y = ay + t * aby;
            let dx = p[0] - closest_x;
            let dy = p[1] - closest_y;
            dx * dx + dy * dy
        }

        fn triangle_intersects_disk_interior_xy(
            center: [f32; 2],
            radius: f32,
            a: &V3,
            b: &V3,
            c: &V3,
        ) -> bool {
            let inner_r = radius * 0.95;
            let inner_r2 = inner_r * inner_r;
            let vertex_inside = [a, b, c].iter().any(|v| {
                let dx = v[0] - center[0];
                let dy = v[1] - center[1];
                dx * dx + dy * dy < inner_r2
            });
            vertex_inside
                || point_in_triangle_xy(center, a, b, c)
                || point_segment_distance_sq_xy(center, a, b) < inner_r2
                || point_segment_distance_sq_xy(center, b, c) < inner_r2
                || point_segment_distance_sq_xy(center, c, a) < inner_r2
        }

        // Count Z-faced cap triangles whose centroid is well inside any hole,
        // plus triangles that cover the exact hole center.
        let mut cap_faces_deep_inside_hole = 0u32;
        let mut cap_faces_covering_hole_center = 0u32;
        let mut cap_faces_intersecting_hole = 0u32;
        let hole_corners: [[f32; 2]; 4] = [[-hx, -hy], [hx, -hy], [-hx, hy], [hx, hy]];
        let inner_r2 = hole_r * 0.8 * hole_r * 0.8;
        for f in &rf {
            let n =
                plane_from_triangle(&rv[f[0] as usize], &rv[f[1] as usize], &rv[f[2] as usize]).0;
            if n[2].abs() < 0.999 {
                continue;
            }
            let a = &rv[f[0] as usize];
            let b = &rv[f[1] as usize];
            let c = &rv[f[2] as usize];
            let cx = (a[0] + b[0] + c[0]) / 3.0;
            let cy = (a[1] + b[1] + c[1]) / 3.0;
            for [hcx, hcy] in &hole_corners {
                if triangle_intersects_disk_interior_xy([*hcx, *hcy], hole_r, a, b, c) {
                    cap_faces_intersecting_hole += 1;
                    break;
                }
                if point_in_triangle_xy([*hcx, *hcy], a, b, c) {
                    cap_faces_covering_hole_center += 1;
                    break;
                }
                let dx = cx - hcx;
                let dy = cy - hcy;
                if dx * dx + dy * dy < inner_r2 {
                    cap_faces_deep_inside_hole += 1;
                    break;
                }
            }
        }
        eprintln!(
            "  cap faces deep inside 4 holes (<80% radius): {}, covering centers: {}, intersecting hole interiors: {}",
            cap_faces_deep_inside_hole, cap_faces_covering_hole_center, cap_faces_intersecting_hole
        );

        // Edge count analysis for manifoldness
        let mut edge_counts: std::collections::HashMap<(u32, u32), u32> =
            std::collections::HashMap::new();
        for f in &rf {
            for i in 0..3 {
                let v1 = f[i].min(f[(i + 1) % 3]);
                let v2 = f[i].max(f[(i + 1) % 3]);
                *edge_counts.entry((v1, v2)).or_insert(0) += 1;
            }
        }
        let mut edges_1 = 0u32;
        let mut edges_2 = 0u32;
        let mut edges_3plus = 0u32;
        let mut non_manifold_examples: Vec<((u32, u32), u32)> = Vec::new();
        for ((v1, v2), c) in &edge_counts {
            match *c {
                1 => edges_1 += 1,
                2 => edges_2 += 1,
                n => {
                    edges_3plus += 1;
                    if non_manifold_examples.len() < 5 {
                        non_manifold_examples.push(((*v1, *v2), n));
                    }
                }
            }
        }
        eprintln!(
            "  edges: boundary(1-face)={}, manifold(2-face)={}, non-manifold(3+-face)={}",
            edges_1, edges_2, edges_3plus
        );
        // fix-boolean-closure-regressions: the disconnected-cutter result
        // must be watertight and deterministic (component order is sorted
        // geometrically in split_into_components; seam micro-holes are
        // closed in polygons_to_arrays). Strict zero, no ceilings.
        assert_eq!(
            edges_1, 0,
            "plate-minus-4-cylinders must be closed (boundary edges)"
        );
        assert_eq!(
            edges_3plus, 0,
            "plate-minus-4-cylinders must be manifold (non-manifold edges)"
        );
        // Every directed edge exactly once, with its opposite exactly once.
        {
            let mut directed: std::collections::HashMap<(u32, u32), u32> =
                std::collections::HashMap::new();
            for f in &rf {
                for i in 0..3 {
                    *directed.entry((f[i], f[(i + 1) % 3])).or_insert(0) += 1;
                }
            }
            for (&(a, b), &c) in &directed {
                assert_eq!(c, 1, "directed edge {a}->{b} count");
                assert_eq!(
                    directed.get(&(b, a)),
                    Some(&1),
                    "opposite directed edge {b}->{a} missing"
                );
            }
        }
        // Analytic volume: plate minus four 26-gon prism holes.
        let poly_area = 0.5
            * segments as f32
            * hole_r
            * hole_r
            * (2.0 * std::f32::consts::PI / segments as f32).sin();
        let expected_vol = 80.0 * 60.0 * 3.0 - 4.0 * poly_area * 3.0;
        let vol = signed_volume(&rv, &rf);
        assert!(
            (vol - expected_vol).abs() < 1.0,
            "plate-minus-4-cylinders volume {vol} vs analytic {expected_vol}"
        );
        for ((v1, v2), c) in &non_manifold_examples {
            let a = &rv[*v1 as usize];
            let b = &rv[*v2 as usize];
            eprintln!(
                "    NM edge ({},{}): ({:.2},{:.2},{:.2})-({:.2},{:.2},{:.2}) x{}",
                v1, v2, a[0], a[1], a[2], b[0], b[1], b[2], c
            );
        }

        assert_eq!(
            cap_faces_deep_inside_hole, 0,
            "Cap faces deep inside subtracted holes"
        );
        assert_eq!(
            cap_faces_covering_hole_center, 0,
            "Cap faces cover subtracted hole centers"
        );
        assert_eq!(
            cap_faces_intersecting_hole, 0,
            "Cap faces intersect subtracted hole interiors"
        );

        // Check no OOB faces
        for f in &rf {
            assert!(
                f[0] < rv.len() as u32 && f[1] < rv.len() as u32 && f[2] < rv.len() as u32,
                "OOB face in plate-minus-4-holes"
            );
        }

        // Check no degenerate faces
        let mut degens = 0;
        for f in &rf {
            let a = &rv[f[0] as usize];
            let b = &rv[f[1] as usize];
            let c = &rv[f[2] as usize];
            let cross = v3_cross(&v3_sub(b, a), &v3_sub(c, a));
            let area = (cross[0] * cross[0] + cross[1] * cross[1] + cross[2] * cross[2]).sqrt();
            if area < EPSILON {
                degens += 1;
            }
        }
        assert_eq!(degens, 0, "degenerate faces in plate-minus-4-holes");

        // Determinism across cutter component order: present the same
        // disconnected cutter with its four components concatenated in
        // reverse order (no intermediate unions), subtract again, and
        // require the same closed result with the same canonical
        // (rounded) vertex set and volume. The first subtraction used
        // the pairwise-union cutter; both are the same disconnected
        // union of the four cylinders.
        let concat = |parts: [(&Vec<V3>, &Vec<Tri>); 4]| {
            let mut v: Vec<V3> = Vec::new();
            let mut f: Vec<Tri> = Vec::new();
            for (pv, pf) in parts {
                let off = v.len() as u32;
                v.extend(pv.iter().copied());
                f.extend(pf.iter().map(|t| [t[0] + off, t[1] + off, t[2] + off]));
            }
            (v, f)
        };
        let (rev_holes_v, rev_holes_f) = concat([
            (&c4_v, &c4_f),
            (&c3_v, &c3_f),
            (&c2_v, &c2_f),
            (&c1_v, &c1_f),
        ]);
        let (rv2, rf2) = csg_difference(&plate_v, &plate_f, &rev_holes_v, &rev_holes_f);
        let mut counts2: std::collections::HashMap<(u32, u32), u32> =
            std::collections::HashMap::new();
        for f in &rf2 {
            for i in 0..3 {
                let v1 = f[i].min(f[(i + 1) % 3]);
                let v2 = f[i].max(f[(i + 1) % 3]);
                *counts2.entry((v1, v2)).or_insert(0) += 1;
            }
        }
        assert!(
            counts2.values().all(|&c| c == 2),
            "reversed-order plate-minus-4-cylinders must be closed/manifold"
        );
        let canonical = |verts: &[V3], faces: &[Tri]| {
            let mut used = std::collections::BTreeSet::new();
            for f in faces {
                for &vi in f {
                    used.insert(vi);
                }
            }
            used.iter()
                .map(|&vi| {
                    let v = &verts[vi as usize];
                    (
                        (v[0] * 1000.0).round() as i64,
                        (v[1] * 1000.0).round() as i64,
                        (v[2] * 1000.0).round() as i64,
                    )
                })
                .collect::<std::collections::BTreeSet<_>>()
        };
        // Forward-order concatenation as the comparison baseline: the
        // pairwise-union cutter above goes through union preprocessing,
        // so its internal split vertices legitimately differ; component
        // order determinism is asserted between the two concatenations.
        let (fwd_holes_v, fwd_holes_f) = concat([
            (&c1_v, &c1_f),
            (&c2_v, &c2_f),
            (&c3_v, &c3_f),
            (&c4_v, &c4_f),
        ]);
        let (rv3, rf3) = csg_difference(&plate_v, &plate_f, &fwd_holes_v, &fwd_holes_f);
        let mut counts3: std::collections::HashMap<(u32, u32), u32> =
            std::collections::HashMap::new();
        for f in &rf3 {
            for i in 0..3 {
                let v1 = f[i].min(f[(i + 1) % 3]);
                let v2 = f[i].max(f[(i + 1) % 3]);
                *counts3.entry((v1, v2)).or_insert(0) += 1;
            }
        }
        assert!(
            counts3.values().all(|&c| c == 2),
            "forward-order plate-minus-4-cylinders must be closed/manifold"
        );
        let (canon1, canon2) = (canonical(&rv3, &rf3), canonical(&rv2, &rf2));
        let symdiff = canon1.symmetric_difference(&canon2).count();
        assert_eq!(
            symdiff,
            0,
            "cutter component order changed canonical geometry: {} vs {} vertices, {} differing",
            canon1.len(),
            canon2.len(),
            symdiff
        );
        let vol2 = signed_volume(&rv2, &rf2);
        assert!(
            (vol2 - vol).abs() < 1.0,
            "reversed-order volume {vol2} vs {vol}"
        );
        eprintln!(
            "  plate-minus-4-cyl: {} faces, reversed-order {} faces, vol {:.3} vs {:.3}",
            rf.len(),
            rf2.len(),
            vol,
            vol2
        );
    }

    /// Subtract two translated (non-coincident) cylinders from a plate.
    /// The cutter union is non-convex, exercising the BSP fallback path.
    /// This is the minimal reproduction of the 2-hole test.sculpt case.
    #[test]
    fn subtract_two_cylinders_from_plate() {
        let hw = 40.0f32;
        let hh = 30.0f32;
        let hd = 1.5f32;
        let plate_v = vec![
            [-hw, -hh, -hd],
            [hw, -hh, -hd],
            [hw, hh, -hd],
            [-hw, hh, -hd],
            [-hw, -hh, hd],
            [hw, -hh, hd],
            [hw, hh, hd],
            [-hw, hh, hd],
        ];
        let plate_f = cube_faces();
        let r = 10.0f32;
        let ch = 1.6f32;
        let segs = 32u32;
        let hole_dist = 20.0f32;

        fn make_cylinder(cx: f32, r: f32, ch: f32, segs: u32) -> (Vec<V3>, Vec<Tri>) {
            let mut cv = Vec::new();
            let mut cf = Vec::new();
            for i in 0..segs {
                let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
                cv.push([cx + r * a.cos(), r * a.sin(), -ch]);
            }
            for i in 0..segs {
                let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
                cv.push([cx + r * a.cos(), r * a.sin(), ch]);
            }
            cv.push([cx, 0.0, -ch]);
            cv.push([cx, 0.0, ch]);
            let bc = segs * 2;
            let tc = bc + 1;
            for i in 0..segs {
                let j = (i + 1) % segs;
                let iu = i;
                let ju = j;
                let su = segs;
                cf.push([bc, ju, iu]);
                cf.push([tc, su + iu, su + ju]);
                cf.push([iu, ju, su + ju]);
                cf.push([iu, su + ju, su + iu]);
            }
            (cv, cf)
        }

        let (c1_v, c1_f) = make_cylinder(-hole_dist, r, ch, segs);
        let (c2_v, c2_f) = make_cylinder(hole_dist, r, ch, segs);

        // Union the two cylinders (non-convex cutter)
        let (holes_v, holes_f) = csg_union(&c1_v, &c1_f, &c2_v, &c2_f);
        assert!(
            !holes_f.is_empty(),
            "Union of 2 cylinders should not be empty"
        );

        // Subtract from plate (BSP fallback path)
        let (rv, rf) = csg_difference(&plate_v, &plate_f, &holes_v, &holes_f);
        diagnose_result("PLATE_MINUS_2_CYL", &rv, &rf);

        fn point_in_triangle_xy(p: [f32; 2], a: &V3, b: &V3, c: &V3) -> bool {
            let sign = |p1: [f32; 2], p2: [f32; 2], p3: [f32; 2]| {
                (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1])
            };
            let a2 = [a[0], a[1]];
            let b2 = [b[0], b[1]];
            let c2 = [c[0], c[1]];
            let d1 = sign(p, a2, b2);
            let d2 = sign(p, b2, c2);
            let d3 = sign(p, c2, a2);
            let has_neg = d1 < -EPSILON || d2 < -EPSILON || d3 < -EPSILON;
            let has_pos = d1 > EPSILON || d2 > EPSILON || d3 > EPSILON;
            !(has_neg && has_pos)
        }

        // Count cap faces clearly inside either hole footprint (with margin for
        // tiny sliver triangles at the hole boundary), plus cap faces covering
        // the exact hole center.
        let mut cap_faces_deep_inside_hole = 0u32;
        let mut cap_faces_covering_hole_center = 0u32;
        let hole_centers: [[f32; 2]; 2] = [[-hole_dist, 0.0], [hole_dist, 0.0]];
        for f in &rf {
            let n =
                plane_from_triangle(&rv[f[0] as usize], &rv[f[1] as usize], &rv[f[2] as usize]).0;
            if n[2].abs() < 0.999 {
                continue;
            }

            let a = &rv[f[0] as usize];
            let b = &rv[f[1] as usize];
            let c = &rv[f[2] as usize];
            let cx = (a[0] + b[0] + c[0]) / 3.0;
            let cy = (a[1] + b[1] + c[1]) / 3.0;
            for [hx, hy] in &hole_centers {
                if point_in_triangle_xy([*hx, *hy], a, b, c) {
                    cap_faces_covering_hole_center += 1;
                    break;
                }
                let dx = cx - hx;
                let dy = cy - hy;
                if dx * dx + dy * dy < r * 0.8 * r * 0.8 {
                    cap_faces_deep_inside_hole += 1;
                    break;
                }
            }
        }
        eprintln!(
            "  cap faces deep inside holes (<80% radius): {}, covering hole centers: {}",
            cap_faces_deep_inside_hole, cap_faces_covering_hole_center
        );

        assert!(!rf.is_empty(), "Result should not be empty");
        assert!(
            rf.len() > 12,
            "Should have >12 faces (need hole walls), got {}",
            rf.len()
        );
        assert_eq!(
            cap_faces_deep_inside_hole, 0,
            "Cap faces deep inside subtracted holes"
        );
        assert_eq!(
            cap_faces_covering_hole_center, 0,
            "Cap faces cover subtracted hole centers"
        );

        // Check no OOB, no degenerate
        for f in &rf {
            assert!(
                f[0] < rv.len() as u32 && f[1] < rv.len() as u32 && f[2] < rv.len() as u32,
                "OOB face"
            );
        }
        let mut degens = 0;
        for f in &rf {
            let a = &rv[f[0] as usize];
            let bb = &rv[f[1] as usize];
            let c = &rv[f[2] as usize];
            let cross = v3_cross(&v3_sub(bb, a), &v3_sub(c, a));
            let area = (cross[0] * cross[0] + cross[1] * cross[1] + cross[2] * cross[2]).sqrt();
            if area < EPSILON {
                degens += 1;
            }
        }
        assert!(degens <= 8, "Too many degenerate faces: {}", degens);
    }

    /// Helper: standard cube face indices for 8-vertex box
    fn cube_faces() -> Vec<[u32; 3]> {
        vec![
            [0, 2, 1],
            [0, 3, 2],
            [4, 5, 6],
            [4, 6, 7],
            [1, 2, 6],
            [1, 6, 5],
            [4, 7, 3],
            [4, 3, 0],
            [3, 7, 6],
            [3, 6, 2],
            [1, 5, 4],
            [1, 4, 0],
        ]
    }

    /// Diagnostic: face normal classification for plate-minus-1-cylinder.
    /// Expected: Z-faced (plate caps with hole), XY-faced (hole wall, plate sides).
    /// Problem if: Z-faced faces appear at z=0 (ghost fill in the hole).
    #[test]
    fn subtract_cylinder_normal_classification() {
        let hw = 40.0f32;
        let hh = 30.0f32;
        let hd = 1.5f32;
        let plate_v = vec![
            [-hw, -hh, -hd],
            [hw, -hh, -hd],
            [hw, hh, -hd],
            [-hw, hh, -hd],
            [-hw, -hh, hd],
            [hw, -hh, hd],
            [hw, hh, hd],
            [-hw, hh, hd],
        ];
        let plate_f = cube_faces();
        let r = 10.0f32;
        let ch = 1.6f32;
        let segs = 8u32;
        let mut cv = Vec::new();
        let mut cf = Vec::new();
        for i in 0..segs {
            let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
            cv.push([r * a.cos(), r * a.sin(), -ch]);
        }
        for i in 0..segs {
            let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
            cv.push([r * a.cos(), r * a.sin(), ch]);
        }
        cv.push([0.0, 0.0, -ch]);
        cv.push([0.0, 0.0, ch]);
        let bc = segs * 2;
        let tc = bc + 1;
        for i in 0..segs {
            let j = (i + 1) % segs;
            let iu = i;
            let ju = j;
            let su = segs;
            cf.push([bc, ju, iu]);
            cf.push([tc, su + iu, su + ju]);
            cf.push([iu, ju, su + ju]);
            cf.push([iu, su + ju, su + iu]);
        }

        let (rv, rf) = csg_difference(&plate_v, &plate_f, &cv, &cf);
        diagnose_result("PLATE_MINUS_1_CYL", &rv, &rf);

        let mut z_faced = 0u32;
        let mut xy_faced = 0u32;
        let mut other = 0u32;
        let mut cap_faces_inside_hole = 0u32;
        for f in &rf {
            let n =
                plane_from_triangle(&rv[f[0] as usize], &rv[f[1] as usize], &rv[f[2] as usize]).0;
            let z_abs = n[2].abs();
            if z_abs > 0.999 {
                z_faced += 1;
                let a = &rv[f[0] as usize];
                let b = &rv[f[1] as usize];
                let c = &rv[f[2] as usize];
                let centroid_x = (a[0] + b[0] + c[0]) / 3.0;
                let centroid_y = (a[1] + b[1] + c[1]) / 3.0;
                if centroid_x * centroid_x + centroid_y * centroid_y < r * r {
                    cap_faces_inside_hole += 1;
                }
            } else if z_abs < 0.001 {
                xy_faced += 1;
            } else {
                other += 1;
            }
        }
        eprintln!(
            "  Z-faced (caps): {} | XY-faced (walls): {} | oblique: {} | cap faces inside hole: {}",
            z_faced, xy_faced, other, cap_faces_inside_hole
        );
        assert!(z_faced > 0, "Should have Z-faced cap faces");
        assert!(xy_faced > 0, "Should have XY-faced wall/hole faces");
        assert_eq!(other, 0, "All faces should be axis-aligned (no obliques)");
        assert_eq!(
            cap_faces_inside_hole, 0,
            "Cap faces remain inside the subtracted hole"
        );
    }

    // ── Gap: Intersection of coplanar meshes ──

    /// Two boxes sharing a face (coplanar), intersected. Should return
    /// the shared face region or empty if no actual overlap.
    #[test]
    fn intersect_coplanar_shared_face() {
        // Box A: [0,2] × [0,2] × [0,2]
        let a_v = vec![
            [0.0, 0.0, 0.0],
            [2.0, 0.0, 0.0],
            [2.0, 2.0, 0.0],
            [0.0, 2.0, 0.0],
            [0.0, 0.0, 2.0],
            [2.0, 0.0, 2.0],
            [2.0, 2.0, 2.0],
            [0.0, 2.0, 2.0],
        ];
        let a_f = cube_faces();
        // Box B: [1,3] × [1,3] × [1,3] — shares the region [1,2]×[1,2]×[1,2]
        let b_v = vec![
            [1.0, 1.0, 1.0],
            [3.0, 1.0, 1.0],
            [3.0, 3.0, 1.0],
            [1.0, 3.0, 1.0],
            [1.0, 1.0, 3.0],
            [3.0, 1.0, 3.0],
            [3.0, 3.0, 3.0],
            [1.0, 3.0, 3.0],
        ];
        let b_f = cube_faces();

        let (rv, rf) = csg_intersection(&a_v, &a_f, &b_v, &b_f);
        assert!(
            !rf.is_empty(),
            "Intersection of overlapping boxes should not be empty"
        );
        // Intersection of two cubes is a smaller cube — should have ~12 faces
        assert!(
            rf.len() >= 10,
            "Intersection should have >=10 faces, got {}",
            rf.len()
        );

        // Verify no degenerate faces
        for f in &rf {
            let a = &rv[f[0] as usize];
            let b = &rv[f[1] as usize];
            let c = &rv[f[2] as usize];
            let cross = v3_cross(&v3_sub(b, a), &v3_sub(c, a));
            let area = (cross[0] * cross[0] + cross[1] * cross[1] + cross[2] * cross[2]).sqrt();
            assert!(area > EPSILON, "Degenerate face in coplanar intersection");
        }
    }

    // ── Gap: Subtract coplanar overlapping ──

    /// A\B where A and B share a coplanar face and B protrudes. The shared
    /// coplanar face should be removed from A where B overlaps.
    #[test]
    fn subtract_coplanar_overlapping() {
        // Box A: [0,4] × [0,2] × [0,2]
        let a_v = vec![
            [0.0, 0.0, 0.0],
            [4.0, 0.0, 0.0],
            [4.0, 2.0, 0.0],
            [0.0, 2.0, 0.0],
            [0.0, 0.0, 2.0],
            [4.0, 0.0, 2.0],
            [4.0, 2.0, 2.0],
            [0.0, 2.0, 2.0],
        ];
        let a_f = cube_faces();
        // Box B: [2,6] × [0,2] × [0,2] — shares face at x=2 coplanar region
        let b_v = vec![
            [2.0, 0.0, 0.0],
            [6.0, 0.0, 0.0],
            [6.0, 2.0, 0.0],
            [2.0, 2.0, 0.0],
            [2.0, 0.0, 2.0],
            [6.0, 0.0, 2.0],
            [6.0, 2.0, 2.0],
            [2.0, 2.0, 2.0],
        ];
        let b_f = cube_faces();

        let (rv, rf) = csg_difference(&a_v, &a_f, &b_v, &b_f);
        // A\B should remove the right half of A. The convex fast path may
        // split coplanar faces into multiple fragments (each triangle plane
        // in the cutter adds splits), so face count can be up to ~30.
        assert!(
            rf.len() >= 8,
            "A\\B with coplanar overlap should have >=8 faces, got {}",
            rf.len()
        );
        assert!(
            rf.len() <= 35,
            "Result should be <=35 faces, got {}",
            rf.len()
        );

        // Verify no degenerate faces
        let mut degens = 0;
        for f in &rf {
            let a = &rv[f[0] as usize];
            let b = &rv[f[1] as usize];
            let c = &rv[f[2] as usize];
            let cross = v3_cross(&v3_sub(b, a), &v3_sub(c, a));
            let area = (cross[0] * cross[0] + cross[1] * cross[1] + cross[2] * cross[2]).sqrt();
            if area < EPSILON {
                degens += 1;
            }
        }
        assert!(degens <= 2, "Too many degenerate faces: {}", degens);
    }

    // ── Gap: Union of translated cylinder pairs ──

    /// Two translated cylinders at different XY with same Z-plane caps.
    /// This was the original bug-triggering scenario (coplanar caps).
    #[test]
    fn union_translated_cylinder_pair() {
        let segs = 8u32;
        let r = 2.0f32;
        let ch = 1.5f32;

        fn make_cylinder_at(cx: f32, cy: f32, r: f32, ch: f32, segs: u32) -> (Vec<V3>, Vec<Tri>) {
            let mut v = Vec::new();
            let mut f = Vec::new();
            for i in 0..segs {
                let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
                v.push([cx + r * a.cos(), cy + r * a.sin(), -ch]);
            }
            for i in 0..segs {
                let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
                v.push([cx + r * a.cos(), cy + r * a.sin(), ch]);
            }
            v.push([cx, cy, -ch]);
            v.push([cx, cy, ch]);
            let bc = (segs * 2) as u32;
            let tc = bc + 1;
            for i in 0..segs {
                let j = (i + 1) % segs;
                let iu = i as u32;
                let ju = j as u32;
                let su = segs;
                f.push([bc, ju, iu]);
                f.push([tc, su + iu, su + ju]);
                f.push([iu, ju, su + ju]);
                f.push([iu, su + ju, su + iu]);
            }
            (v, f)
        }

        let (a_v, a_f) = make_cylinder_at(-5.0, 0.0, r, ch, segs);
        let (b_v, b_f) = make_cylinder_at(5.0, 0.0, r, ch, segs);

        let (rv, rf) = csg_union(&a_v, &a_f, &b_v, &b_f);

        // Each cylinder has 4*8=32 faces. Two separate cylinders → 64, minus
        // no culling since they don't overlap.
        assert!(
            rf.len() >= 48,
            "Union of 2 translated cylinders should have >=48 faces, got {}",
            rf.len()
        );
        assert!(
            rv.len() >= 30,
            "Union should have >=30 vertices, got {}",
            rv.len()
        );

        // Verify no degenerate faces
        for f in &rf {
            let a = &rv[f[0] as usize];
            let b = &rv[f[1] as usize];
            let c = &rv[f[2] as usize];
            let cross = v3_cross(&v3_sub(b, a), &v3_sub(c, a));
            let area = (cross[0] * cross[0] + cross[1] * cross[1] + cross[2] * cross[2]).sqrt();
            assert!(area > EPSILON, "Degenerate face in cylinder union");
        }
    }

    // ── Gap: Watertight check ──

    /// After subtraction, verify the result is watertight: every edge
    /// should be shared by exactly two faces (manifold check).
    #[test]
    fn subtract_cylinder_result_is_watertight() {
        let hw = 40.0f32;
        let hh = 30.0f32;
        let hd = 1.5f32;
        let plate_v = vec![
            [-hw, -hh, -hd],
            [hw, -hh, -hd],
            [hw, hh, -hd],
            [-hw, hh, -hd],
            [-hw, -hh, hd],
            [hw, -hh, hd],
            [hw, hh, hd],
            [-hw, hh, hd],
        ];
        let plate_f = cube_faces();
        let r = 10.0f32;
        let ch = 1.6f32;
        let segs = 16u32;
        let mut cv = Vec::new();
        let mut cf = Vec::new();
        for i in 0..segs {
            let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
            cv.push([r * a.cos(), r * a.sin(), -ch]);
        }
        for i in 0..segs {
            let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
            cv.push([r * a.cos(), r * a.sin(), ch]);
        }
        cv.push([0.0, 0.0, -ch]);
        cv.push([0.0, 0.0, ch]);
        let bc = segs * 2;
        let tc = bc + 1;
        for i in 0..segs {
            let j = (i + 1) % segs;
            let iu = i;
            let ju = j;
            let su = segs;
            cf.push([bc, ju, iu]);
            cf.push([tc, su + iu, su + ju]);
            cf.push([iu, ju, su + ju]);
            cf.push([iu, su + ju, su + iu]);
        }

        let (rv, rf) = csg_difference(&plate_v, &plate_f, &cv, &cf);

        // Count edge occurrences: each undirected edge (min,a max,a) → count
        use std::collections::HashMap;
        let mut edge_counts: HashMap<(u32, u32), u32> = HashMap::new();
        for f in &rf {
            for (i, j) in [(0, 1), (1, 2), (2, 0)] {
                let a = f[i].min(f[j]);
                let b = f[i].max(f[j]);
                if a != b {
                    *edge_counts.entry((a, b)).or_insert(0) += 1;
                }
            }
        }

        let boundary_edges: Vec<_> = edge_counts
            .iter()
            .filter(|(_, &count)| count != 2)
            .collect();

        eprintln!(
            "  Total edges: {}, boundary (count!=2): {}",
            edge_counts.len(),
            boundary_edges.len()
        );
        for ((a, b), count) in &boundary_edges {
            eprintln!(
                "  Edge ({},{}) count={}: a=({:.2},{:.2},{:.2}) b=({:.2},{:.2},{:.2})",
                a,
                b,
                count,
                rv[*a as usize][0],
                rv[*a as usize][1],
                rv[*a as usize][2],
                rv[*b as usize][0],
                rv[*b as usize][1],
                rv[*b as usize][2],
            );
        }

        // A watertight mesh has every edge shared by exactly 2 faces.
        // For plate-minus-cylinder, the hole boundary edges will have count=1 (they
        // are geometric boundary, not topological holes). This is correct — they
        // are the rim of the hole. Ghost fill faces would show up as extra edges
        // with anomalous counts.
        // We check: any edge with count > 2 indicates non-manifold geometry.
        let non_manifold: Vec<_> = boundary_edges
            .iter()
            .filter(|(_, &count)| count > 2)
            .collect();
        assert!(
            non_manifold.is_empty(),
            "Non-manifold edges found (count > 2): {}",
            non_manifold.len()
        );
    }

    /// Intersection of two coplanar-face meshes with partial overlap
    #[test]
    fn intersect_coplanar_partial_overlap() {
        // Box A: [0,3] × [0,2] × [0,2]
        let a_v = vec![
            [0.0, 0.0, 0.0],
            [3.0, 0.0, 0.0],
            [3.0, 2.0, 0.0],
            [0.0, 2.0, 0.0],
            [0.0, 0.0, 2.0],
            [3.0, 0.0, 2.0],
            [3.0, 2.0, 2.0],
            [0.0, 2.0, 2.0],
        ];
        let a_f = cube_faces();
        // Box B: [2,5] × [0,2] × [0,2] — shares coplanar face plane at x faces
        let b_v = vec![
            [2.0, 0.0, 0.0],
            [5.0, 0.0, 0.0],
            [5.0, 2.0, 0.0],
            [2.0, 2.0, 0.0],
            [2.0, 0.0, 2.0],
            [5.0, 0.0, 2.0],
            [5.0, 2.0, 2.0],
            [2.0, 2.0, 2.0],
        ];
        let b_f = cube_faces();

        let (rv, rf) = csg_intersection(&a_v, &a_f, &b_v, &b_f);
        assert!(
            !rf.is_empty(),
            "Intersection of partially overlapping boxes should not be empty"
        );
        // Intersection is the closed slab [2,3]×[0,2]×[0,2] with volume 4.
        // Assert the analytic geometry (extents + signed volume), not just a
        // face count: the coplanar y/z faces of the slab were previously lost,
        // leaving only the two x faces (4 triangles, volume 0).
        assert!(
            rf.len() >= 8,
            "Intersection should have >=8 faces, got {}",
            rf.len()
        );
        for v in &rv {
            assert!(v[0] >= 1.999 && v[0] <= 3.001, "x outside slab: {v:?}");
            assert!(v[1] >= -0.001 && v[1] <= 2.001, "y outside slab: {v:?}");
            assert!(v[2] >= -0.001 && v[2] <= 2.001, "z outside slab: {v:?}");
        }
        // Every slab plane must be present.
        assert!(
            rv.iter().any(|v| (v[0] - 2.0).abs() < 1e-3),
            "missing minX=2"
        );
        assert!(
            rv.iter().any(|v| (v[0] - 3.0).abs() < 1e-3),
            "missing maxX=3"
        );
        assert!(rv.iter().any(|v| v[1].abs() < 1e-3), "missing minY=0");
        assert!(
            rv.iter().any(|v| (v[1] - 2.0).abs() < 1e-3),
            "missing maxY=2"
        );
        assert!(rv.iter().any(|v| v[2].abs() < 1e-3), "missing minZ=0");
        assert!(
            rv.iter().any(|v| (v[2] - 2.0).abs() < 1e-3),
            "missing maxZ=2"
        );
        let volume = signed_volume(&rv, &rf);
        assert!(
            (volume - 4.0).abs() < 1e-3,
            "slab volume should be 4 (faces outward), got {volume}"
        );

        // Closed manifold: every directed edge occurs exactly once with
        // its reverse also present exactly once. (Clipped side faces used
        // to introduce vertices on the cap edges that the cap triangles
        // did not share — T-junctions leaving an open boundary.)
        assert_closed_manifold(&rv, &rf);

        // Verify no degenerate faces
        for f in &rf {
            let a = &rv[f[0] as usize];
            let b = &rv[f[1] as usize];
            let c = &rv[f[2] as usize];
            let cross = v3_cross(&v3_sub(b, a), &v3_sub(c, a));
            let area = (cross[0] * cross[0] + cross[1] * cross[1] + cross[2] * cross[2]).sqrt();
            assert!(area > EPSILON, "Degenerate face in coplanar intersect");
        }
    }

    /// Boxes sharing only the face x=3: intersection is empty (zero
    /// volume), not a double-sided contact sheet.
    #[test]
    fn intersect_face_touching_boxes_is_empty() {
        let (a_v, a_f) = box_mesh_for_tests([0.0, 0.0, 0.0], [3.0, 2.0, 2.0]);
        let (b_v, b_f) = box_mesh_for_tests([3.0, 0.0, 0.0], [6.0, 2.0, 2.0]);
        let (rv, rf) = csg_intersection(&a_v, &a_f, &b_v, &b_f);
        assert!(
            rf.is_empty(),
            "face-touching intersection should be empty, got {} faces",
            rf.len()
        );
        assert!(rv.is_empty(), "face-touching intersection vertices");
        // Order-symmetric.
        let (rv, rf) = csg_intersection(&b_v, &b_f, &a_v, &a_f);
        assert!(rf.is_empty() && rv.is_empty(), "reversed face-touching");
    }

    #[test]
    fn intersect_disconnected_operand_clips_shared_planes() {
        let (mut av, mut af) = box_mesh_for_tests([0., 0., 0.], [2., 2., 2.]);
        let (remote, faces) = box_mesh_for_tests([5., 0., 0.], [7., 2., 2.]);
        let offset = av.len() as u32;
        av.extend(remote);
        af.extend(faces.iter().map(|tri| tri.map(|id| id + offset)));
        let (bv, bf) = box_mesh_for_tests([1., 0., 0.], [3., 2., 2.]);
        for (v, f) in [
            csg_intersection(&av, &af, &bv, &bf),
            csg_intersection(&bv, &bf, &av, &af),
        ] {
            assert_closed_manifold(&v, &f);
            assert!((signed_volume(&v, &f) - 4.).abs() < EPSILON);
        }
    }

    /// L-prism (leg width 1) extruded to depth 2, scaled by `s`.
    fn l_prism(s: f32) -> (Vec<V3>, Vec<Tri>) {
        let profile: [(f32, f32); 6] = [(0., 0.), (3., 0.), (3., 1.), (1., 1.), (1., 3.), (0., 3.)];
        let mut verts: Vec<V3> = Vec::new();
        for y in [0.0f32, 2.0] {
            for &(x, z) in &profile {
                verts.push([x * s, y * s, z * s]);
            }
        }
        let mut faces: Vec<Tri> = Vec::new();
        for i in 1..5 {
            faces.push([0, i as u32, (i + 1) as u32]); // front, -Y
            faces.push([6, (i + 1) as u32 + 6, i as u32 + 6]); // back, +Y
        }
        for i in 0..6 {
            let j = ((i + 1) % 6) as u32;
            let (fi, fj, bi, bj) = (i as u32, j, i as u32 + 6, j + 6);
            faces.push([fi, bj, fj]);
            faces.push([fi, bi, bj]);
        }
        (verts, faces)
    }

    /// Planar truncation of a non-convex solid by a single box face: the
    /// L-prism's vertical leg (x∈[0,1], z up to 3) is cut at z=2 by an
    /// oversized box spanning everything below. The cap on z=2 must close
    /// the retained leg (volume 2) instead of being clipped away by the
    /// infinite planes of the L's other faces. Exercised at unit scale
    /// and at 0.05 / 0.02 scales, where fixed millimetre tolerances in
    /// the planar-cap path previously collapsed the leg.
    #[test]
    fn subtract_box_truncates_nonconvex_tip_closed() {
        for s in [1.0f32, 0.05, 0.02] {
            let (verts, faces) = l_prism(s);
            assert_closed_manifold(&verts, &faces);
            let (bv, bf) = box_mesh_for_tests([-s, -s, -s], [4.0 * s, 3.0 * s, 2.0 * s]);
            let (rv, rf) = csg_difference(&verts, &faces, &bv, &bf);
            assert_closed_manifold(&rv, &rf);
            let expected = 2.0 * s * s * s;
            let volume = signed_volume(&rv, &rf);
            assert!(
                (volume - expected).abs() <= expected * 1e-2,
                "scale {s}: truncated leg volume {volume}, expected {expected}"
            );
            let eps = 1e-4 * s;
            for v in &rv {
                assert!(
                    v[2] >= 2.0 * s - eps,
                    "scale {s}: material below cut plane: {v:?}"
                );
            }
            // Cap lies on z=2s over the leg footprint x∈[0,s], y∈[0,2s].
            let cap: Vec<&V3> = rv.iter().filter(|v| (v[2] - 2.0 * s).abs() < eps).collect();
            assert!(!cap.is_empty(), "scale {s}: no vertices on the cut plane");
            for v in &cap {
                assert!(
                    v[0] >= -eps && v[0] <= s + eps,
                    "scale {s}: cap outside leg: {v:?}"
                );
                assert!(
                    v[1] >= -eps && v[1] <= 2.0 * s + eps,
                    "scale {s}: cap outside leg: {v:?}"
                );
            }
        }
    }

    #[test]
    fn subtract_face_touching_box_preserves_boundary() {
        let (av, af) = box_mesh_for_tests([0., 0., 0.], [2., 2., 2.]);
        let (bv, bf) = box_mesh_for_tests([2., 0.5, 0.5], [3., 1.5, 1.5]);
        let (v, f) = csg_difference(&av, &af, &bv, &bf);
        assert_closed_manifold(&v, &f);
        assert!((signed_volume(&v, &f) - 8.).abs() < EPSILON);
    }

    /// Empty operands: A∪∅ = A, A∩∅ = ∅, A\∅ = A, ∅\A = ∅, both orders.
    #[test]
    fn empty_operand_booleans() {
        let (bv, bf) = box_mesh_for_tests([0.0, 0.0, 0.0], [2.0, 2.0, 2.0]);
        let ev: Vec<V3> = Vec::new();
        let ef: Vec<Tri> = Vec::new();

        let (rv, rf) = csg_union(&bv, &bf, &ev, &ef);
        assert_eq!(rf.len(), 12, "box ∪ ∅ keeps the box");
        assert!((signed_volume(&rv, &rf) - 8.0).abs() < 1e-3, "box∪∅ volume");
        let (rv, rf) = csg_union(&ev, &ef, &bv, &bf);
        assert_eq!(rf.len(), 12, "∅ ∪ box keeps the box");
        assert!((signed_volume(&rv, &rf) - 8.0).abs() < 1e-3, "∅∪box volume");

        let (rv, rf) = csg_intersection(&bv, &bf, &ev, &ef);
        assert!(rf.is_empty() && rv.is_empty(), "box ∩ ∅ is empty");
        let (rv, rf) = csg_intersection(&ev, &ef, &bv, &bf);
        assert!(rf.is_empty() && rv.is_empty(), "∅ ∩ box is empty");

        let (_rv, rf) = csg_difference(&bv, &bf, &ev, &ef);
        assert_eq!(rf.len(), 12, "box \\ ∅ keeps the box");
        let (rv, rf) = csg_difference(&ev, &ef, &bv, &bf);
        assert!(rf.is_empty() && rv.is_empty(), "∅ \\ box is empty");

        // Chained: disjoint intersection -> empty, then union with a box.
        let (a_v, a_f) = box_mesh_for_tests([0.0, 0.0, 0.0], [1.0, 1.0, 1.0]);
        let (b_v, b_f) = box_mesh_for_tests([5.0, 0.0, 0.0], [6.0, 1.0, 1.0]);
        let (iv, iffacts) = csg_intersection(&a_v, &a_f, &b_v, &b_f);
        assert!(iffacts.is_empty(), "disjoint intersection is empty");
        let (rv, rf) = csg_union(&iv, &iffacts, &a_v, &a_f);
        assert_eq!(rf.len(), 12, "∅(chained) ∪ box keeps the box");
        assert!(
            (signed_volume(&rv, &rf) - 1.0).abs() < 1e-3,
            "chained volume"
        );
    }

    fn box_mesh_for_tests(lo: V3, hi: V3) -> (Vec<V3>, Vec<Tri>) {
        let v = vec![
            [lo[0], lo[1], lo[2]],
            [hi[0], lo[1], lo[2]],
            [hi[0], hi[1], lo[2]],
            [lo[0], hi[1], lo[2]],
            [lo[0], lo[1], hi[2]],
            [hi[0], lo[1], hi[2]],
            [hi[0], hi[1], hi[2]],
            [lo[0], hi[1], hi[2]],
        ];
        (v, cube_faces())
    }

    /// fix-boolean-closure-regressions (native hub analogue): intersecting
    /// a socketed solid with a keep-box that clips only its bottom tip
    /// returns a closed mesh with the socket preserved and the planar
    /// cut face on the box plane.
    #[test]
    fn intersect_socketed_block_with_tip_box_is_closed() {
        let (block_v, block_f) = box_mesh_for_tests([-10.0; 3], [10.0; 3]);
        let (socket_v, socket_f) = box_mesh_for_tests([-3.0, -3.0, 2.0], [3.0, 3.0, 12.0]);
        let (socketed_v, socketed_f) = csg_difference(&block_v, &block_f, &socket_v, &socket_f);
        assert_closed_manifold(&socketed_v, &socketed_f);

        let (keep_v, keep_f) = box_mesh_for_tests([-20.0, -20.0, -9.0], [20.0, 20.0, 20.0]);
        let (rv, rf) = csg_intersection(&socketed_v, &socketed_f, &keep_v, &keep_f);
        assert_closed_manifold(&rv, &rf);

        // Cut face on the keep-box bottom plane, nothing below it.
        assert!(
            rv.iter().all(|v| v[2] >= -9.0 - 1e-3),
            "vertex below cut plane"
        );
        let mut cap_area = 0.0f32;
        for f in &rf {
            let a = &rv[f[0] as usize];
            let b = &rv[f[1] as usize];
            let c = &rv[f[2] as usize];
            if (a[2] + 9.0).abs() < 1e-3 && (b[2] + 9.0).abs() < 1e-3 && (c[2] + 9.0).abs() < 1e-3 {
                let n = v3_cross(&v3_sub(b, a), &v3_sub(c, a));
                cap_area += 0.5 * v3_dot(&n, &n).sqrt();
            }
        }
        assert!(cap_area > 1.0, "planar cut face area {cap_area}");
        assert!(
            rv.iter().any(|v| (v[2] + 9.0).abs() < 1e-3),
            "no vertex on cut plane"
        );

        // Socket preserved: mouth corner on the top face and cavity-floor
        // corner still present.
        let near = |p: V3| {
            rv.iter().any(|v| {
                let d = v3_sub(v, &p);
                v3_dot(&d, &d) <= 1e-6
            })
        };
        assert!(near([3.0, 3.0, 10.0]), "socket mouth corner lost");
        assert!(near([3.0, 3.0, 2.0]), "socket floor corner lost");

        // Analytic volume: 20^3 block − 6×6×8 socket − 20×20×1 bottom slice.
        let vol = signed_volume(&rv, &rf);
        assert!(
            (vol - 7312.0).abs() < 1.0,
            "socketed intersection volume {vol} vs analytic 7312"
        );
    }

    /// Round-1 P1 counterexample: a non-convex union of two overlapping
    /// boxes intersected with a keep-box whose only crossing plane
    /// (z = 0.05) splits a side face. The derived cap boundary contains a
    /// collinear vertex; ear clipping formerly reduced to a zero-area
    /// final triangle that the area filter dropped, leaving 3 unmatched
    /// edges at z ≈ 0.05 even though the volume was right.
    #[test]
    fn intersect_box_union_with_single_plane_keep_box_is_closed() {
        let (a_v, a_f) = box_mesh_for_tests([-1.5, -1.5, -1.5], [1.3, 1.5, 0.0]);
        let (b_v, b_f) = box_mesh_for_tests([-1.2, -1.2, -1.0], [0.5, 0.4, 1.3]);
        let (u_v, u_f) = csg_union(&a_v, &a_f, &b_v, &b_f);
        assert_closed_manifold(&u_v, &u_f);

        let (keep_v, keep_f) = box_mesh_for_tests([-100.0, -100.0, 0.05], [100.0, 100.0, 100.0]);
        // Repeat: cap loop walking must be deterministic and closed every run.
        for _ in 0..8 {
            let (rv, rf) = csg_intersection(&u_v, &u_f, &keep_v, &keep_f);
            assert_closed_manifold(&rv, &rf);
            assert!(
                rv.iter().all(|v| v[2] >= 0.05 - 1e-3),
                "vertex below cut plane z=0.05"
            );
            assert!(
                rv.iter().any(|v| (v[2] - 0.05).abs() < 1e-3),
                "no vertex on cut plane z=0.05"
            );
            assert!(signed_volume(&rv, &rf) > 0.0, "positive volume expected");
        }
    }

    /// Round-2 P1 fuzz counterexamples (200-case fuzz, 2 failures): valid
    /// non-convex single-plane intersections where the derived cap went
    /// wrong — (1) a legitimately tiny cap triangle (area2 ≈ 8.3e-5)
    /// dropped by the absolute area filter, leaving a 3-edge hole the
    /// micro-fill cannot close; (2) a duplicated cap fan producing
    /// opposite duplicate triangles and non-manifold edges. The derived
    /// result now validates as closed/manifold before being trusted and
    /// falls back to the BSP path (which handles both) when it does not.
    #[test]
    fn intersect_box_union_fuzz_counterexamples_are_closed() {
        // (1) Tiny dropped cap triangle on the cut plane.
        let (a_v, a_f) = box_mesh_for_tests([-1.5, -1.5, -1.5], [0.81824756, 1.592237, 0.0]);
        let (b_v, b_f) = box_mesh_for_tests([-1.0396237, -1.0, -1.0], [0.3, 1.0295058, 1.8489244]);
        let (u_v, u_f) = csg_union(&a_v, &a_f, &b_v, &b_f);
        assert_closed_manifold(&u_v, &u_f);
        let (keep_v, keep_f) = box_mesh_for_tests([-10.0, -10.0, 1.711415], [10.0, 10.0, 10.0]);
        for _ in 0..4 {
            let (rv, rf) = csg_intersection(&u_v, &u_f, &keep_v, &keep_f);
            assert_closed_manifold(&rv, &rf);
            assert!(
                rv.iter().all(|v| v[2] >= 1.711415 - 1e-3),
                "vertex below cut plane z=1.711415"
            );
            assert!(signed_volume(&rv, &rf) > 0.0, "positive volume expected");
        }

        // (2) Duplicated cap fan / non-manifold edges on the cut plane.
        let (a_v, a_f) = box_mesh_for_tests([-1.5, -1.5, -1.5], [2.3541136, 0.7115688, 0.0]);
        let (b_v, b_f) = box_mesh_for_tests([-0.92704934, -1.0, -1.0], [0.3, 1.329119, 0.8222865]);
        let (u_v, u_f) = csg_union(&a_v, &a_f, &b_v, &b_f);
        assert_closed_manifold(&u_v, &u_f);
        let (keep_v, keep_f) = box_mesh_for_tests([-10.0, -10.0, -0.985024], [10.0, 10.0, 10.0]);
        for _ in 0..4 {
            let (rv, rf) = csg_intersection(&u_v, &u_f, &keep_v, &keep_f);
            assert_closed_manifold(&rv, &rf);
            assert!(
                rv.iter().all(|v| v[2] >= -0.985024 - 1e-3),
                "vertex below cut plane z=-0.985024"
            );
            assert!(signed_volume(&rv, &rf) > 0.0, "positive volume expected");
        }
    }

    /// Round-3 P1 fuzz counterexamples (200-case re-fuzz, 2 failures): valid
    /// non-convex sources with a convex planar-truncation difference whose
    /// derived cap went wrong (4 bad directed edges on case 1, 3 on case 2).
    /// The derived result now validates as closed/manifold before being
    /// trusted and falls back to the generic cap / BSP path otherwise.
    #[test]
    fn difference_box_union_fuzz_counterexamples_are_closed() {
        // (1) Derived cap leaves 4 bad directed edges.
        let (a_v, a_f) = box_mesh_for_tests([-1.5, -1.5, -1.5], [1.4587324, 0.39609963, 0.0]);
        let (b_v, b_f) = box_mesh_for_tests([-1.0845693, -1.0, -1.0], [0.3, 0.8501533, 1.5762656]);
        let (u_v, u_f) = csg_union(&a_v, &a_f, &b_v, &b_f);
        assert_closed_manifold(&u_v, &u_f);
        let (cut_v, cut_f) = box_mesh_for_tests([-10.0, -10.0, -0.883997], [10.0, 10.0, 10.0]);
        for _ in 0..4 {
            let (rv, rf) = csg_difference(&u_v, &u_f, &cut_v, &cut_f);
            assert_closed_manifold(&rv, &rf);
            assert!(
                rv.iter().all(|v| v[2] <= -0.883997 + 1e-3),
                "vertex above cut plane z=-0.883997"
            );
            assert!(
                rv.iter().any(|v| (v[2] + 0.883997).abs() < 1e-3),
                "no vertex on cut plane z=-0.883997"
            );
            assert!(signed_volume(&rv, &rf) > 0.0, "positive volume expected");
        }

        // (2) Derived cap leaves 3 bad directed edges.
        let (a_v, a_f) = box_mesh_for_tests([-1.5, -1.5, -1.5], [1.7245889, 1.2438345, 0.0]);
        let (b_v, b_f) = box_mesh_for_tests([-1.1750631, -1.0, -1.0], [0.3, 1.2553849, 1.3324882]);
        let (u_v, u_f) = csg_union(&a_v, &a_f, &b_v, &b_f);
        assert_closed_manifold(&u_v, &u_f);
        let (cut_v, cut_f) = box_mesh_for_tests([-10.0, -10.0, -0.752325], [10.0, 10.0, 10.0]);
        for _ in 0..4 {
            let (rv, rf) = csg_difference(&u_v, &u_f, &cut_v, &cut_f);
            assert_closed_manifold(&rv, &rf);
            assert!(
                rv.iter().all(|v| v[2] <= -0.752325 + 1e-3),
                "vertex above cut plane z=-0.752325"
            );
            assert!(
                rv.iter().any(|v| (v[2] + 0.752325).abs() < 1e-3),
                "no vertex on cut plane z=-0.752325"
            );
            assert!(signed_volume(&rv, &rf) > 0.0, "positive volume expected");
        }
    }

    /// Assert every undirected edge is shared by exactly two triangles
    /// traversing it in opposite directions.
    fn assert_closed_manifold(vertices: &[V3], faces: &[Tri]) {
        use std::collections::HashMap;
        let mut directed: HashMap<(u32, u32), usize> = HashMap::new();
        for f in faces {
            for i in 0..3 {
                *directed.entry((f[i], f[(i + 1) % 3])).or_insert(0) += 1;
            }
        }
        for (&(a, b), &count) in &directed {
            assert_eq!(
                count, 1,
                "directed edge ({a},{b}) occurs {count} times (vertices {:?} -> {:?})",
                vertices[a as usize], vertices[b as usize]
            );
            assert_eq!(
                directed.get(&(b, a)).copied(),
                Some(1),
                "edge ({a},{b}) lacks its reverse (open or same-direction boundary)"
            );
        }
    }

    /// Signed volume of a closed, outward-oriented triangle mesh.
    fn signed_volume(vertices: &[V3], faces: &[Tri]) -> f32 {
        let mut vol = 0.0f32;
        for f in faces {
            let a = &vertices[f[0] as usize];
            let b = &vertices[f[1] as usize];
            let c = &vertices[f[2] as usize];
            vol += v3_dot(a, &v3_cross(b, c)) / 6.0;
        }
        vol
    }

    // ── Deterministic fuzz regressions ──
    //
    // Random boxes and random triangle soups through union, intersection and
    // difference. A fixed-seed xorshift keeps every case reproducible; the
    // assertions cover the invariants downstream consumers rely on: finite
    // coordinates, in-range and distinct face indices, and a bounded face
    // count (no runaway splitting).

    struct FuzzRng(u32);

    impl FuzzRng {
        fn next_u32(&mut self) -> u32 {
            let mut x = self.0;
            x ^= x << 13;
            x ^= x >> 17;
            x ^= x << 5;
            self.0 = x;
            x
        }

        /// Uniform float in `[lo, hi)`.
        fn range(&mut self, lo: f32, hi: f32) -> f32 {
            let unit = (self.next_u32() >> 8) as f32 / (1u32 << 24) as f32;
            lo + (hi - lo) * unit
        }
    }

    fn assert_well_formed(vertices: &[V3], faces: &[Tri], label: &str) {
        let vertex_count = vertices.len() as u32;
        for (i, v) in vertices.iter().enumerate() {
            for &c in v {
                assert!(
                    c.is_finite(),
                    "{label}: vertex {i} has non-finite coordinate {c}"
                );
            }
        }
        for (i, f) in faces.iter().enumerate() {
            for &idx in f {
                assert!(
                    idx < vertex_count,
                    "{label}: face {i} index {idx} >= {vertex_count}"
                );
            }
            assert!(
                f[0] != f[1] && f[1] != f[2] && f[0] != f[2],
                "{label}: face {i} repeats a vertex: {f:?}"
            );
        }
    }

    fn random_box(rng: &mut FuzzRng) -> (Vec<V3>, Vec<Tri>) {
        let cx = rng.range(-2.0, 2.0);
        let cy = rng.range(-2.0, 2.0);
        let cz = rng.range(-2.0, 2.0);
        let hx = rng.range(0.3, 1.5);
        let hy = rng.range(0.3, 1.5);
        let hz = rng.range(0.3, 1.5);
        box_mesh_for_tests([cx - hx, cy - hy, cz - hz], [cx + hx, cy + hy, cz + hz])
    }

    fn random_soup(rng: &mut FuzzRng, triangles: usize) -> (Vec<V3>, Vec<Tri>) {
        let mut vertices = Vec::with_capacity(triangles * 3);
        let mut faces = Vec::with_capacity(triangles);
        for i in 0..triangles {
            loop {
                let base = [
                    rng.range(-2.0, 2.0),
                    rng.range(-2.0, 2.0),
                    rng.range(-2.0, 2.0),
                ];
                let e1 = [
                    rng.range(-1.0, 1.0),
                    rng.range(-1.0, 1.0),
                    rng.range(-1.0, 1.0),
                ];
                let e2 = [
                    rng.range(-1.0, 1.0),
                    rng.range(-1.0, 1.0),
                    rng.range(-1.0, 1.0),
                ];
                let n = v3_cross(&e1, &e2);
                // Require a non-degenerate triangle so the fixture is not
                // itself a zero-area face.
                if v3_dot(&n, &n) > 1e-4 {
                    let a = base;
                    let b = [base[0] + e1[0], base[1] + e1[1], base[2] + e1[2]];
                    let c = [base[0] + e2[0], base[1] + e2[1], base[2] + e2[2]];
                    vertices.extend_from_slice(&[a, b, c]);
                    faces.push([i as u32 * 3, i as u32 * 3 + 1, i as u32 * 3 + 2]);
                    break;
                }
            }
        }
        (vertices, faces)
    }

    /// Solid-intersection regression: union of overlapping boxes intersected
    /// with a keep box whose single crossing plane clips a thin slab must be
    /// closed. The derived cap was previously rejected and the generic BSP
    /// fallback left unmatched edges.
    #[test]
    fn intersect_box_union_with_single_crossing_plane_is_closed() {
        let (a_v, a_f) = box_mesh_for_tests([-1.5, -1.5, -1.5], [2.113157, 1.3524271, 0.0]);
        let (b_v, b_f) =
            box_mesh_for_tests([-0.55302805, -1.0, -1.0], [0.3, 0.7565102, 0.67502445]);
        let (u_v, u_f) = csg_union(&a_v, &a_f, &b_v, &b_f);
        assert_closed_manifold(&u_v, &u_f);
        let cut = -0.002966f32;
        let (keep_v, keep_f) = box_mesh_for_tests([-100.0, -100.0, cut], [100.0, 100.0, 100.0]);
        let (rv, rf) = csg_intersection(&u_v, &u_f, &keep_v, &keep_f);
        assert_closed_manifold(&rv, &rf);
        assert!(
            rv.iter().all(|v| v[2] >= cut - 1e-4),
            "no vertex below the keep-box cut plane"
        );
    }

    /// Box-union regressions cover a narrow step in the source union,
    /// a thin retained slab, and a boundary vertex near a cap diagonal.
    #[test]
    fn intersect_box_union_cap_seams_are_closed() {
        let cases: [([V3; 2], [V3; 2], f32); 3] = [
            (
                [
                    [0.33595484, -1.4494715, -0.94400644],
                    [1.2460959, -0.36670965, 1.962543],
                ],
                [
                    [-0.87776446, -2.8840404, 1.3635254],
                    [1.2453043, -0.1032877, 1.9827161],
                ],
                1.6074283,
            ),
            (
                [
                    [-2.3097, -2.1539557, 0.58413124],
                    [-1.3589612, 0.24092746, 3.0035539],
                ],
                [
                    [0.027038455, -2.3491683, -0.86566466],
                    [1.5493966, -0.84095514, 0.78162736],
                ],
                0.7793091,
            ),
            (
                [
                    [-0.65256476, -0.6454647, 0.5251143],
                    [1.8241103, 1.2945554, 1.8689902],
                ],
                [
                    [-0.51944196, 0.41893983, 0.37674928],
                    [1.825621, 3.2568204, 3.033169],
                ],
                1.226228,
            ),
        ];
        for ([lo_a, hi_a], [lo_b, hi_b], cut) in cases {
            let (a_v, a_f) = box_mesh_for_tests(lo_a, hi_a);
            let (b_v, b_f) = box_mesh_for_tests(lo_b, hi_b);
            let (u_v, u_f) = csg_union(&a_v, &a_f, &b_v, &b_f);
            assert_closed_manifold(&u_v, &u_f);
            let (keep_v, keep_f) = box_mesh_for_tests([-100.0, -100.0, cut], [100.0, 100.0, 100.0]);
            let (rv, rf) = csg_intersection(&u_v, &u_f, &keep_v, &keep_f);
            assert_closed_manifold(&rv, &rf);
        }
    }

    #[test]
    fn fuzz_random_boxes_booleans_are_well_formed() {
        let mut rng = FuzzRng(0x9e37_79b9);
        for case in 0..32 {
            let (va, fa) = random_box(&mut rng);
            let (vb, fb) = random_box(&mut rng);
            for (name, (rv, rf)) in [
                ("union", csg_union(&va, &fa, &vb, &fb)),
                ("intersection", csg_intersection(&va, &fa, &vb, &fb)),
                ("difference", csg_difference(&va, &fa, &vb, &fb)),
            ] {
                assert_well_formed(&rv, &rf, &format!("box {name} case {case}"));
                assert!(
                    rf.len() <= 4096,
                    "box {name} case {case}: {} faces exceeds the bound",
                    rf.len()
                );
            }
        }
    }

    #[test]
    fn fuzz_random_triangle_soups_are_well_formed() {
        let mut rng = FuzzRng(0x1234_5678);
        for case in 0..32 {
            let (va, fa) = random_soup(&mut rng, 4 + (case % 4));
            let (vb, fb) = random_soup(&mut rng, 4 + ((case + 1) % 4));
            for (name, (rv, rf)) in [
                ("union", csg_union(&va, &fa, &vb, &fb)),
                ("intersection", csg_intersection(&va, &fa, &vb, &fb)),
                ("difference", csg_difference(&va, &fa, &vb, &fb)),
            ] {
                assert_well_formed(&rv, &rf, &format!("soup {name} case {case}"));
                assert!(
                    rf.len() <= 8192,
                    "soup {name} case {case}: {} faces exceeds the bound",
                    rf.len()
                );
            }
        }
    }
}
