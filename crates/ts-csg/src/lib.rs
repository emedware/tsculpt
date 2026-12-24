mod bsp;

use wasm_bindgen::prelude::*;

/// Result of a CSG operation — flat arrays matching JS Float32Array / Uint32Array
/// vertices: [x0, y0, z0, x1, y1, z1, ...]
/// faces:    [a0, b0, c0, a1, b1, c1, ...]
#[wasm_bindgen]
pub struct MeshResult {
    #[wasm_bindgen(skip)]
    pub vertices: Vec<f32>,
    #[wasm_bindgen(skip)]
    pub faces: Vec<u32>,
}

#[wasm_bindgen]
impl MeshResult {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            vertices: Vec::new(),
            faces: Vec::new(),
        }
    }

    #[wasm_bindgen(getter)]
    pub fn vertices(&self) -> Vec<f32> {
        self.vertices.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn faces(&self) -> Vec<u32> {
        self.faces.clone()
    }
}

/// Result of a CSG operation with diagnostics for debugging
#[wasm_bindgen]
pub struct DebugMeshResult {
    #[wasm_bindgen(skip)]
    pub vertices: Vec<f32>,
    #[wasm_bindgen(skip)]
    pub faces: Vec<u32>,
    #[wasm_bindgen(skip)]
    pub diagnostics: String,
}

#[wasm_bindgen]
impl DebugMeshResult {
    #[wasm_bindgen(getter)]
    pub fn vertices(&self) -> Vec<f32> {
        self.vertices.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn faces(&self) -> Vec<u32> {
        self.faces.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn diagnostics(&self) -> String {
        self.diagnostics.clone()
    }
}

/// Diagnostic version of CSG Union that also returns a trace log
#[wasm_bindgen]
pub fn debug_csg_union(
    a_vertices: &[f32],
    a_faces: &[u32],
    b_vertices: &[f32],
    b_faces: &[u32],
) -> DebugMeshResult {
    let mut log = String::new();

    let (va, fa) = build_deduplicated(a_vertices, a_faces, 1e-5);
    let (vb, fb) = build_deduplicated(b_vertices, b_faces, 1e-5);

    use std::fmt::Write;
    let _ = writeln!(
        log,
        "=== DEBUG_CSG_UNION v3 === csg_union: A raw={}v/{}f → dedup={}v/{}f, B raw={}v/{}f → dedup={}v/{}f",
        a_vertices.len() / 3,
        a_faces.len() / 3,
        va.len(),
        fa.len(),
        b_vertices.len() / 3,
        b_faces.len() / 3,
        vb.len(),
        fb.len()
    );

    let polys_a = bsp::arrays_to_polygons_debug(&va, &fa);
    let polys_b = bsp::arrays_to_polygons_debug(&vb, &fb);

    let _ = writeln!(log, "  polys_a={} polys_b={}", polys_a.len(), polys_b.len());

    let tree_b = bsp::BspNode::build_with_log(polys_b.clone(), &mut log);
    let tree_a = bsp::BspNode::build_with_log(polys_a.clone(), &mut log);

    let _ = writeln!(
        log,
        "  tree_b={} tree_a={}",
        tree_b.is_some(),
        tree_a.is_some()
    );

    let mut result = Vec::new();
    if let Some(ref bsp_b) = tree_b {
        result.extend(bsp_b.clip_polygons(&polys_a, false, bsp::Boundary::Same));
        let _ = writeln!(log, "  after clip A outside B: {} polys", result.len());
    } else {
        let a_len = polys_a.len();
        result.extend(polys_a);
        let _ = writeln!(log, "  tree_b None → kept all A ({} polys)", a_len);
    }
    if let Some(ref bsp_a) = tree_a {
        result.extend(bsp_a.clip_polygons(&polys_b, false, bsp::Boundary::Neither));
        let _ = writeln!(
            log,
            "  after clip B outside A: {} polys total",
            result.len()
        );
    } else {
        let _b_len = polys_b.len();
        result.extend(polys_b);
        let _ = writeln!(
            log,
            "  tree_a None → added all B ({} polys total)",
            result.len()
        );
    }

    let (verts, tris) = bsp::polygons_to_arrays(&result);
    let _ = writeln!(
        log,
        "  polygons_to_arrays: {} verts, {} faces",
        verts.len(),
        tris.len()
    );

    let mesh = flatten_result(&verts, &tris);
    DebugMeshResult {
        vertices: mesh.vertices,
        faces: mesh.faces,
        diagnostics: log,
    }
}

/// Diagnostic version of CSG Subtract that also returns a trace log
#[wasm_bindgen]
pub fn debug_csg_subtract(
    a_vertices: &[f32],
    a_faces: &[u32],
    b_vertices: &[f32],
    b_faces: &[u32],
) -> DebugMeshResult {
    let mut log = String::new();

    let (va, fa) = build_deduplicated(a_vertices, a_faces, 1e-5);
    let (vb, fb) = build_deduplicated(b_vertices, b_faces, 1e-5);

    use std::fmt::Write;
    let _ = writeln!(
        log,
        "=== DEBUG_CSG_SUBTRACT v1 === A raw={}v/{}f → dedup={}v/{}f, B raw={}v/{}f → dedup={}v/{}f",
        a_vertices.len() / 3, a_faces.len() / 3, va.len(), fa.len(),
        b_vertices.len() / 3, b_faces.len() / 3, vb.len(), fb.len()
    );

    let polys_a = bsp::arrays_to_polygons_debug(&va, &fa);
    let polys_b = bsp::arrays_to_polygons_debug(&vb, &fb);
    let _ = writeln!(log, "  polys_a={} polys_b={}", polys_a.len(), polys_b.len());

    let tree_b = bsp::BspNode::build_with_log(polys_b.clone(), &mut log);
    let tree_a = bsp::BspNode::build_with_log(polys_a.clone(), &mut log);
    let _ = writeln!(
        log,
        "  tree_b={} tree_a={}",
        tree_b.is_some(),
        tree_a.is_some()
    );

    let mut result = Vec::new();
    if let Some(ref bsp_b) = tree_b {
        result.extend(bsp_b.clip_polygons(&polys_a, false, bsp::Boundary::Opposite));
        let _ = writeln!(log, "  after clip A outside B: {} polys", result.len());
    } else {
        let a_len = polys_a.len();
        result.extend(polys_a);
        let _ = writeln!(log, "  tree_b None → kept all A ({})", a_len);
    }
    if let Some(ref bsp_a) = tree_a {
        result.extend(
            bsp_a
                .clip_polygons(&polys_b, true, bsp::Boundary::Neither)
                .into_iter()
                .map(|p| p.flip()),
        );
        let _ = writeln!(
            log,
            "  after clip B inside A + flip: {} polys total",
            result.len()
        );
    }

    // Classify result faces by normal direction
    let mut axis_class: std::collections::HashMap<String, u32> = std::collections::HashMap::new();
    for poly in &result {
        let (n, _) = poly.plane;
        let z_abs = n[2].abs();
        let xy_len = (n[0] * n[0] + n[1] * n[1]).sqrt();
        let key = if z_abs > 0.99 {
            "Z-faced".to_string()
        } else if xy_len > 0.99 {
            format!("XY-faced (z={:+.3})", n[2].round())
        } else {
            format!("oblique ({:.2},{:.2},{:.2})", n[0], n[1], n[2])
        };
        *axis_class.entry(key).or_insert(0) += 1;
    }
    let _ = writeln!(
        log,
        "  Result face classification ({} total):",
        result.len()
    );
    for (k, v) in &axis_class {
        let _ = writeln!(log, "    {}: {}", k, v);
    }

    let (verts, tris) = bsp::polygons_to_arrays(&result);
    let _ = writeln!(
        log,
        "  polygons_to_arrays: {} verts, {} faces",
        verts.len(),
        tris.len()
    );

    let mesh = flatten_result(&verts, &tris);
    DebugMeshResult {
        vertices: mesh.vertices,
        faces: mesh.faces,
        diagnostics: log,
    }
}

/// Deduplicate vertices with epsilon-based hashing
fn build_deduplicated(
    raw_vertices: &[f32],
    raw_faces: &[u32],
    epsilon: f32,
) -> (Vec<[f32; 3]>, Vec<[u32; 3]>) {
    let inv_eps = 1.0 / epsilon;
    let mut vertex_map: std::collections::HashMap<(i64, i64, i64), u32> =
        std::collections::HashMap::new();
    let mut vertices: Vec<[f32; 3]> = Vec::new();
    let mut faces: Vec<[u32; 3]> = Vec::new();

    let raw_vertex_count = raw_vertices.len() / 3;
    let raw_face_count = raw_faces.len() / 3;

    // Build deduplicated vertices
    let mut old_to_new: Vec<u32> = vec![0; raw_vertex_count];
    #[cfg(not(target_arch = "wasm32"))]
    let mut dupes = 0u32;
    for i in 0..raw_vertex_count {
        let x = raw_vertices[i * 3];
        let y = raw_vertices[i * 3 + 1];
        let z = raw_vertices[i * 3 + 2];
        let key = (
            (x * inv_eps).round() as i64,
            (y * inv_eps).round() as i64,
            (z * inv_eps).round() as i64,
        );
        if let Some(&idx) = vertex_map.get(&key) {
            old_to_new[i] = idx;
            #[cfg(not(target_arch = "wasm32"))]
            {
                dupes += 1;
            }
        } else {
            let idx = vertices.len() as u32;
            vertex_map.insert(key, idx);
            vertices.push([x, y, z]);
            old_to_new[i] = idx;
        }
    }

    // Map faces
    #[cfg(not(target_arch = "wasm32"))]
    let mut dropped = 0u32;
    for i in 0..raw_face_count {
        let a = old_to_new[raw_faces[i * 3] as usize];
        let b = old_to_new[raw_faces[i * 3 + 1] as usize];
        let c = old_to_new[raw_faces[i * 3 + 2] as usize];
        if a != b && b != c && a != c {
            faces.push([a, b, c]);
        } else {
            #[cfg(not(target_arch = "wasm32"))]
            {
                dropped += 1;
            }
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    if dupes > 0 || dropped > 0 {
        eprintln!(
            "  build_deduplicated: {}→{} verts ({} dupes), {}→{} faces ({} dropped degenerate)",
            raw_vertex_count,
            vertices.len(),
            dupes,
            raw_face_count,
            faces.len(),
            dropped
        );
    }

    (vertices, faces)
}

fn flatten_result(vertices: &[[f32; 3]], faces: &[[u32; 3]]) -> MeshResult {
    let verts: Vec<f32> = vertices.iter().flat_map(|v| v.iter().copied()).collect();
    let tris: Vec<u32> = faces.iter().flat_map(|f| f.iter().copied()).collect();
    MeshResult {
        vertices: verts,
        faces: tris,
    }
}

/// CSG Union: A ∪ B
#[wasm_bindgen]
pub fn csg_union(
    a_vertices: &[f32],
    a_faces: &[u32],
    b_vertices: &[f32],
    b_faces: &[u32],
) -> MeshResult {
    let (va, fa) = build_deduplicated(a_vertices, a_faces, 1e-5);
    let (vb, fb) = build_deduplicated(b_vertices, b_faces, 1e-5);

    #[cfg(not(target_arch = "wasm32"))]
    eprintln!(
        "csg_union: A raw={}v/{}f → dedup={}v/{}f, B raw={}v/{}f → dedup={}v/{}f",
        a_vertices.len() / 3,
        a_faces.len() / 3,
        va.len(),
        fa.len(),
        b_vertices.len() / 3,
        b_faces.len() / 3,
        vb.len(),
        fb.len()
    );

    let result = bsp::csg_union(&va, &fa, &vb, &fb);
    flatten_result(&result.0, &result.1)
}

/// CSG Intersection: A ∩ B
#[wasm_bindgen]
pub fn csg_intersect(
    a_vertices: &[f32],
    a_faces: &[u32],
    b_vertices: &[f32],
    b_faces: &[u32],
) -> MeshResult {
    let (va, fa) = build_deduplicated(a_vertices, a_faces, 1e-5);
    let (vb, fb) = build_deduplicated(b_vertices, b_faces, 1e-5);

    let result = bsp::csg_intersection(&va, &fa, &vb, &fb);
    flatten_result(&result.0, &result.1)
}

/// CSG Subtraction: A \ B
#[wasm_bindgen]
pub fn csg_subtract(
    a_vertices: &[f32],
    a_faces: &[u32],
    b_vertices: &[f32],
    b_faces: &[u32],
) -> MeshResult {
    let (va, fa) = build_deduplicated(a_vertices, a_faces, 1e-5);
    let (vb, fb) = build_deduplicated(b_vertices, b_faces, 1e-5);

    #[cfg(not(target_arch = "wasm32"))]
    eprintln!(
        "csg_subtract: A raw={}v/{}f → dedup={}v/{}f, B raw={}v/{}f → dedup={}v/{}f",
        a_vertices.len() / 3,
        a_faces.len() / 3,
        va.len(),
        fa.len(),
        b_vertices.len() / 3,
        b_faces.len() / 3,
        vb.len(),
        fb.len()
    );

    let result = bsp::csg_difference(&va, &fa, &vb, &fb);
    flatten_result(&result.0, &result.1)
}

/// Convex Hull of a single mesh's vertices (incremental hull in bsp.rs).
///
/// `faces` is accepted for ABI compatibility but ignored: the hull depends
/// only on the vertex coordinates. Vertex triples are passed raw — no
/// fixed-epsilon deduplication preprocessing, which would collapse
/// small-scale extreme points — because `convex_hull` normalizes by the
/// bounding-box diagonal and deduplicates in relative units internally.
/// An empty `faces` array is therefore valid input.
#[wasm_bindgen]
pub fn csg_hull(vertices: &[f32], faces: &[u32]) -> MeshResult {
    let _ = faces;
    let v: Vec<[f32; 3]> = vertices
        .chunks_exact(3)
        .map(|c| [c[0], c[1], c[2]])
        .collect();
    let result = bsp::convex_hull(&v);
    flatten_result(&result.0, &result.1)
}

#[cfg(test)]
mod hull_boundary_tests {
    use super::*;

    #[test]
    fn csg_hull_retains_small_scale_extremes_with_empty_faces() {
        // Cube of side 4e-6: every corner coordinate (|c| = 2e-6) rounds to
        // the same cell of the old fixed 1e-5 build_deduplicated grid, so
        // that preprocessing collapsed all corners into one point and could
        // not form a solid. The raw path must keep all eight extreme
        // vertices with the exact extents.
        let half = 2e-6f32;
        let mut vertices = Vec::new();
        for x in [-half, half] {
            for y in [-half, half] {
                for z in [-half, half] {
                    vertices.extend_from_slice(&[x, y, z]);
                }
            }
        }
        let result = csg_hull(&vertices, &[]);
        assert_eq!(result.vertices.len() / 3, 8, "all 8 corners retained");
        assert_eq!(result.faces.len() / 3, 12, "12 triangles");
        for c in result.vertices.chunks_exact(3) {
            for &v in c {
                assert!(
                    (v.abs() - half).abs() < 1e-12,
                    "corner coordinate {v} != ±{half}"
                );
            }
        }
    }

    #[test]
    fn csg_hull_accepts_empty_faces_and_degenerate_points() {
        // Tetrahedron points with an empty face array (points-only input).
        let vertices = vec![
            0.0, 0.0, 0.0, //
            2.0, 0.0, 0.0, //
            0.0, 2.0, 0.0, //
            0.0, 0.0, 2.0,
        ];
        let result = csg_hull(&vertices, &[]);
        assert_eq!(result.vertices.len() / 3, 4);
        assert_eq!(result.faces.len() / 3, 4);

        // Lower-dimensional input: no faces, no panic.
        let collinear = vec![0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 2.0, 0.0, 0.0, 3.0, 0.0, 0.0];
        let result = csg_hull(&collinear, &[]);
        assert!(result.faces.is_empty(), "collinear input emits no faces");

        // Empty input.
        let result = csg_hull(&[], &[]);
        assert!(result.vertices.is_empty() && result.faces.is_empty());
    }
}
