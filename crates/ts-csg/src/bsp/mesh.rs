use super::geometry::{bbox_diagonal, v3_cross, v3_dot, v3_scale, v3_sub, Tri, EPSILON, V3};
use super::Polygon;
use std::collections::{HashMap, HashSet};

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

pub(crate) fn arrays_to_polygons(vertices: &[V3], faces: &[Tri]) -> Vec<Polygon> {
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
pub(super) fn closed_mesh(polygons: &[Polygon]) -> Option<(Vec<V3>, Vec<Tri>)> {
    let mesh = polygons_to_arrays(polygons);
    faces_are_closed_manifold(&mesh.1).then_some(mesh)
}
