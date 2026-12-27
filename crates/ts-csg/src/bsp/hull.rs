use super::geometry::{Tri, V3};
use std::collections::HashMap;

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
pub(super) const HULL_DEDUP_TOL: f64 = 1e-9;

pub(super) type P3 = [f64; 3];

pub(super) fn p3_sub(a: &P3, b: &P3) -> P3 {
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
pub(super) fn p3_len(a: &P3) -> f64 {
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
