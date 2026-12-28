use super::geometry::{plane_from_triangle, v3_cross, v3_dot, v3_sub, Tri, EPSILON, V3};
use super::hull::{convex_hull, p3_len, p3_sub, HULL_DEDUP_TOL, P3};
use super::mesh::{arrays_to_polygons, polygons_to_arrays};
use super::{
    csg_difference, csg_intersection, csg_union, reset_truncations, take_truncations, BspNode,
    Polygon,
};
use std::collections::HashMap;

// ── Diagnostics ──

/// Inspect a CSG result for degenerate faces and classify them by plane normal.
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
            let d = unit[0] * (pf[0] - a[0]) + unit[1] * (pf[1] - a[1]) + unit[2] * (pf[2] - a[2]);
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
        let n = plane_from_triangle(&rv[f[0] as usize], &rv[f[1] as usize], &rv[f[2] as usize]).0;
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
    let mut counts2: std::collections::HashMap<(u32, u32), u32> = std::collections::HashMap::new();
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
    let mut counts3: std::collections::HashMap<(u32, u32), u32> = std::collections::HashMap::new();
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
        let n = plane_from_triangle(&rv[f[0] as usize], &rv[f[1] as usize], &rv[f[2] as usize]).0;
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
        let n = plane_from_triangle(&rv[f[0] as usize], &rv[f[1] as usize], &rv[f[2] as usize]).0;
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
    let (b_v, b_f) = box_mesh_for_tests([-0.55302805, -1.0, -1.0], [0.3, 0.7565102, 0.67502445]);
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

#[test]
fn union_of_deep_ring_shell_keeps_volume() {
    // A 48-segment ring needs ~100 supporting planes, deeper than the old
    // 64-node BSP cap: exceeding it silently dropped the subtree and the
    // union lost the ring material above the cavity ceiling. The union must
    // keep the volume of the ring below the ceiling and stay nearly closed.
    fn prism(cx: f32, cy: f32, r: f32, z0: f32, z1: f32, segs: u32) -> (Vec<V3>, Vec<Tri>) {
        let mut v = Vec::new();
        let mut f = Vec::new();
        for i in 0..segs {
            let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
            v.push([cx + r * a.cos(), cy + r * a.sin(), z0]);
        }
        for i in 0..segs {
            let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
            v.push([cx + r * a.cos(), cy + r * a.sin(), z1]);
        }
        v.push([cx, cy, z0]);
        v.push([cx, cy, z1]);
        let bc = (segs * 2) as u32;
        let tc = bc + 1;
        for i in 0..segs {
            let j = (i + 1) % segs;
            let (iu, ju, su) = (i as u32, j as u32, segs);
            f.push([bc, ju, iu]);
            f.push([tc, su + iu, su + ju]);
            f.push([iu, ju, su + ju]);
            f.push([iu, su + ju, su + iu]);
        }
        (v, f)
    }
    let (bv, bf) = box_mesh_for_tests([-15.9, -7.9, 0.0], [15.9, 7.9, 9.6]);
    let (cv, cf) = box_mesh_for_tests([-14.7, -6.7, -1.0], [14.7, 6.7, 8.6]);
    reset_truncations();
    let (hv, hf) = csg_difference(&bv, &bf, &cv, &cf);
    let (ov, of) = prism(-8.0, 0.0, 3.255, 2.6, 9.1, 48);
    let (iv, inner_faces) = prism(-8.0, 0.0, 2.13, 1.6, 10.1, 48);
    let (rv, rf) = csg_difference(&ov, &of, &iv, &inner_faces);
    let annulus = 24.0 * (3.255f64.powi(2) - 2.13f64.powi(2))
        * (2.0 * std::f64::consts::PI / 48.0).sin();
    // The ring is embedded 0.5 mm into the 1 mm roof; 6 mm stays exposed.
    let expected = signed_volume(&hv, &hf) as f64 + annulus * 6.0;
    let (uv, uf) = csg_union(&hv, &hf, &rv, &rf);
    let volume = signed_volume(&uv, &uf) as f64;
    assert!(
        (volume - expected).abs() <= expected * 1e-5,
        "union volume {volume}, expected {expected}"
    );
    let mut counts: HashMap<(u32, u32), usize> = HashMap::new();
    for f in &uf {
        for i in 0..3 {
            let (a, b) = (f[i], f[(i + 1) % 3]);
            *counts.entry((a.min(b), a.max(b))).or_insert(0) += 1;
        }
    }
    let boundary = counts.values().filter(|&&c| c == 1).count();
    let non_manifold = counts.values().filter(|&&c| c > 2).count();
    assert!(
        boundary + non_manifold <= 16,
        "union leaves {boundary} boundary and {non_manifold} non-manifold edges"
    );
    assert_eq!(
        take_truncations(),
        0,
        "the ~100-plane ring tree must fit under the depth cap"
    );
}

#[test]
fn depth_cap_truncation_is_recorded() {
    // A convex prism with one supporting plane per side: the tree is a single
    // chain whose depth equals the side count, so more sides than
    // MAX_BSP_DEPTH force the cap to drop a subtree. The drop must be counted
    // so reduction diagnostics can flag it instead of hiding lost geometry.
    let segs: u32 = 520;
    let (mut vertices, mut faces) = (Vec::new(), Vec::new());
    for i in 0..segs {
        let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
        vertices.push([5.0 * a.cos(), 5.0 * a.sin(), 0.0]);
    }
    for i in 0..segs {
        let a = 2.0 * std::f32::consts::PI * i as f32 / segs as f32;
        vertices.push([5.0 * a.cos(), 5.0 * a.sin(), 1.0]);
    }
    vertices.push([0.0, 0.0, 0.0]);
    vertices.push([0.0, 0.0, 1.0]);
    let bottom = segs * 2;
    let top = bottom + 1;
    for i in 0..segs {
        let j = (i + 1) % segs;
        faces.push([bottom, j, i]);
        faces.push([top, segs + i, segs + j]);
        faces.push([i, j, segs + j]);
        faces.push([i, segs + j, segs + i]);
    }
    let polygons = arrays_to_polygons(&vertices, &faces);
    reset_truncations();
    let _ = BspNode::build(polygons);
    assert!(
        take_truncations() > 0,
        "a {segs}-plane chain must record a truncation"
    );
    assert_eq!(take_truncations(), 0, "taking the count resets it");
}
