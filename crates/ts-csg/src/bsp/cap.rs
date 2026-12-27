use super::clipping::{clip_inside_convex, clip_inside_solid, is_coplanar_with};
use super::geometry::{
    bbox_diagonal, bounds, classify_point, point_plane_dist, v3_cross, v3_dot, v3_normalize,
    v3_scale, v3_sub, Plane, Side, Tri, EPSILON, V3,
};
use super::mesh::closed_mesh;
use super::Polygon;
use std::collections::{HashMap, HashSet};

/// The single cutter plane crossing the source, if any. Used for planar
/// truncations (e.g. flattening the coat-rack hub with one box face),
/// where the other cutter planes clear the source entirely.
pub(super) fn single_crossing_plane(source: &[Polygon], cutter: &[Polygon]) -> Option<Plane> {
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
pub(super) fn planar_truncation_cap(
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
pub(super) fn planar_intersection(
    source: &[Polygon],
    clipper: &[Polygon],
) -> Option<(Vec<V3>, Vec<Tri>)> {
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
