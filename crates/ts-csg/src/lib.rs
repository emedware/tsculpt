mod bsp;
pub mod coplanar;
pub mod indexed_mesh;
pub mod mesh_repair;
pub mod mesh_validation;
pub mod reduction;

use std::sync::atomic::{AtomicUsize, Ordering};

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

    let polys_a = bsp::arrays_to_polygons(&va, &fa);
    let polys_b = bsp::arrays_to_polygons(&vb, &fb);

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

    let polys_a = bsp::arrays_to_polygons(&va, &fa);
    let polys_b = bsp::arrays_to_polygons(&vb, &fb);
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
        } else {
            let idx = vertices.len() as u32;
            vertex_map.insert(key, idx);
            vertices.push([x, y, z]);
            old_to_new[i] = idx;
        }
    }

    // Map faces
    for i in 0..raw_face_count {
        let a = old_to_new[raw_faces[i * 3] as usize];
        let b = old_to_new[raw_faces[i * 3 + 1] as usize];
        let c = old_to_new[raw_faces[i * 3 + 2] as usize];
        if a != b && b != c && a != c {
            faces.push([a, b, c]);
        }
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

/// Apply the Rust cleanup pipeline to a frozen raw result for differential tests.
#[wasm_bindgen]
pub fn debug_csg_cleanup(vertices: &[f32], faces: &[u32]) -> Result<MeshResult, JsError> {
    let mesh = indexed_mesh::IndexedMesh::from_flat(vertices, faces)
        .map_err(|error| JsError::new(&format!("Invalid indexed mesh: {error:?}")))?;
    let result = mesh_repair::cleanup(mesh);
    Ok(flatten_result(result.positions(), result.faces()))
}

fn json_number(value: f64) -> String {
    if value.is_finite() {
        format!("{value}")
    } else {
        "null".to_string()
    }
}

/// Compact JSON diagnostics for a reduction: strategy identity, per-step and
/// peak triangle growth, and the validation metrics of the cleaned result.
fn reduction_diagnostics(
    operation: reduction::Operation,
    strategy: reduction::Strategy,
    stats: &reduction::ReductionStats,
    mesh: &mut indexed_mesh::IndexedMesh,
) -> String {
    use std::fmt::Write;
    let metrics = mesh_validation::inspect(mesh);
    let mut out = String::new();
    let _ = write!(
        out,
        "{{\"operation\":\"{}\",\"strategy\":\"{}\",\"peakTriangles\":{},\"bspTruncations\":{},\"stepTriangles\":[",
        operation.label(),
        strategy.label(),
        stats.peak_triangles,
        stats.bsp_truncations
    );
    for (index, triangles) in stats.step_triangles.iter().enumerate() {
        if index > 0 {
            out.push(',');
        }
        let _ = write!(out, "{triangles}");
    }
    let _ = write!(
        out,
        "],\"finalTriangles\":{},\"area\":{},\"signedVolume\":{},\"bounds\":",
        mesh.faces().len(),
        json_number(metrics.area),
        json_number(metrics.signed_volume)
    );
    match metrics.bounds {
        Some(bounds) => {
            let _ = write!(
                out,
                "{{\"min\":[{},{},{}],\"max\":[{},{},{}]}}",
                json_number(bounds.min[0]),
                json_number(bounds.min[1]),
                json_number(bounds.min[2]),
                json_number(bounds.max[0]),
                json_number(bounds.max[1]),
                json_number(bounds.max[2])
            );
        }
        None => out.push_str("null"),
    }
    let _ = write!(
        out,
        ",\"defects\":{{\"degenerateFaces\":{},\"duplicateFaces\":{},\"boundaryEdges\":{},\"nonManifoldEdges\":{},\"orientationEdges\":{}}}",
        metrics.defects.degenerate_faces,
        metrics.defects.duplicate_faces,
        metrics.defects.boundary_edges,
        metrics.defects.non_manifold_edges,
        metrics.defects.orientation_edges
    );
    let repair = &stats.repair;
    let _ = write!(
        out,
        ",\"repair\":{{\"passes\":{},\"droppedFaces\":{},\"weldedVertices\":{},\"splitFaces\":{},\"removedDuplicateFaces\":{},\"removedIncidentFaces\":{},\"collapsedSlivers\":{},\"flippedFaces\":{},\"simplifiedFaces\":{},\"rejections\":[",
        repair.passes,
        repair.dropped_faces,
        repair.welded_vertices,
        repair.split_faces,
        repair.removed_duplicate_faces,
        repair.removed_incident_faces,
        repair.collapsed_slivers,
        repair.flipped_faces,
        repair.simplified_faces
    );
    for (index, (stage, rejection)) in repair.rejections.iter().enumerate() {
        if index > 0 {
            out.push(',');
        }
        let _ = write!(out, "[\"{stage}\",\"{}\"]", rejection.label());
    }
    out.push_str("]}");
    out.push('}');
    out
}

/// Outcome of one packed multi-operand reduction: the cleaned mesh, the
/// resolved operation and strategy, and the cumulative statistics.
struct PackedOutcome {
    operation: reduction::Operation,
    strategy: reduction::Strategy,
    stats: reduction::ReductionStats,
    mesh: indexed_mesh::IndexedMesh,
}

/// Shared packed dispatch for the diagnostic and production entries. Every
/// span and index is validated by `unpack_operands` before indexing; an empty
/// operand count or an operation that resolves to nothing yields an empty mesh.
fn reduce_packed(
    positions: &[f32],
    indices: &[u32],
    operand_offsets: &[u32],
    operation: u32,
    strategy: u32,
) -> Result<PackedOutcome, String> {
    let operation = reduction::Operation::from_code(operation)
        .ok_or_else(|| format!("Unknown operation code {operation}"))?;
    let strategy = reduction::Strategy::from_code(strategy)
        .ok_or_else(|| format!("Unknown strategy code {strategy}"))?;
    let operands = reduction::unpack_operands(positions, indices, operand_offsets)
        .map_err(|error| format!("Invalid packed operands: {error:?}"))?;
    let (result, stats) = reduction::reduce(operands, operation, strategy)
        .map_err(|error| format!("Reduction failed: {error:?}"))?;
    let mesh = match result {
        Some(mesh) => mesh,
        None => indexed_mesh::IndexedMesh::new(Vec::new(), Vec::new())
            .map_err(|error| format!("Empty result failed: {error:?}"))?,
    };
    Ok(PackedOutcome {
        operation,
        strategy,
        stats,
        mesh,
    })
}

fn flat_mesh(mesh: &indexed_mesh::IndexedMesh) -> (Vec<f32>, Vec<u32>) {
    // Cleanup can discard faces while retaining their positions. Compact at
    // the packed output boundary and keep the original vertex order.
    let mut referenced = vec![false; mesh.positions().len()];
    for &vertex in mesh.faces().iter().flatten() {
        referenced[vertex as usize] = true;
    }

    let mut remap = vec![0; referenced.len()];
    let mut vertices = Vec::new();
    for (index, position) in mesh.positions().iter().enumerate() {
        if referenced[index] {
            remap[index] = (vertices.len() / 3) as u32;
            vertices.extend_from_slice(position);
        }
    }

    let faces = mesh
        .faces()
        .iter()
        .flatten()
        .map(|&vertex| remap[vertex as usize])
        .collect();
    (vertices, faces)
}

/// Diagnostic multi-operand reduction for strategy benchmarks and parity tests.
///
/// `positions` holds concatenated XYZ coordinates, `indices` holds triangle
/// triples indexing into `positions`, and `operand_offsets` holds
/// `operand_count + 1` triangle boundaries delimiting each operand. Operations
/// are coded 0 union, 1 intersect, 2 subtract; strategies are coded in
/// [`reduction::Strategy`] declaration order. The returned `diagnostics` field
/// is a compact JSON report of peak and per-step triangle counts, BSP
/// truncations plus the cleaned result's validation metrics.
#[wasm_bindgen]
pub fn debug_csg_reduce(
    positions: &[f32],
    indices: &[u32],
    operand_offsets: &[u32],
    operation: u32,
    strategy: u32,
) -> Result<DebugMeshResult, JsError> {
    let mut outcome = reduce_packed(positions, indices, operand_offsets, operation, strategy)
        .map_err(|error| JsError::new(&error))?;
    let diagnostics = reduction_diagnostics(
        outcome.operation,
        outcome.strategy,
        &outcome.stats,
        &mut outcome.mesh,
    );
    let (vertices, faces) = flat_mesh(&outcome.mesh);
    Ok(DebugMeshResult {
        vertices,
        faces,
        diagnostics,
    })
}

/// Invocations of the packed production entry since the last reset (test
/// instrumentation for one compute call per operation).
static PACKED_CALLS: AtomicUsize = AtomicUsize::new(0);
/// Live [`ReductionResult`] handles not yet released by `free()` (test
/// instrumentation for released results).
static LIVE_RESULTS: AtomicUsize = AtomicUsize::new(0);

/// Result of one packed production boolean operation.
///
/// Each field moves to JavaScript exactly once: `take_vertices`, `take_faces`
/// and `take_diagnostics` return the value and leave the handle empty, so a
/// second call returns an empty buffer or string. Call `free()` once the
/// buffers have been taken — or to discard a result that is not needed — to
/// release the handle; typed arrays already transferred stay valid because the
/// WASM allocation is freed by the transfer.
#[wasm_bindgen]
pub struct ReductionResult {
    vertices: Option<Vec<f32>>,
    faces: Option<Vec<u32>>,
    diagnostics: Option<String>,
}

impl ReductionResult {
    fn new(vertices: Vec<f32>, faces: Vec<u32>, diagnostics: String) -> Self {
        LIVE_RESULTS.fetch_add(1, Ordering::Relaxed);
        Self {
            vertices: Some(vertices),
            faces: Some(faces),
            diagnostics: Some(diagnostics),
        }
    }
}

impl Drop for ReductionResult {
    fn drop(&mut self) {
        LIVE_RESULTS.fetch_sub(1, Ordering::Relaxed);
    }
}

#[wasm_bindgen]
impl ReductionResult {
    /// Move the final XYZ positions out of WASM. Returns an empty array after
    /// the first call.
    pub fn take_vertices(&mut self) -> Vec<f32> {
        self.vertices.take().unwrap_or_default()
    }

    /// Move the final triangle indices out of WASM. Returns an empty array
    /// after the first call.
    pub fn take_faces(&mut self) -> Vec<u32> {
        self.faces.take().unwrap_or_default()
    }

    /// Move the compact JSON diagnostics (same schema as `debug_csg_reduce`)
    /// out of WASM. Returns an empty string after the first call.
    pub fn take_diagnostics(&mut self) -> String {
        self.diagnostics.take().unwrap_or_default()
    }
}

/// Production entries must never return a model built from a truncated BSP
/// tree: the depth cap silently drops subtrees, so a closed-looking mesh can
/// bound the wrong solid. Profiling (`debug_csg_reduce`) still reports the
/// truncation count in its diagnostics; production rejects the result.
fn ensure_not_truncated(outcome: &PackedOutcome) -> Result<(), String> {
    if outcome.stats.bsp_truncations == 0 {
        return Ok(());
    }
    Err(format!(
        "BSP depth cap truncated {} subtree(s) during {} reduction; result rejected",
        outcome.stats.bsp_truncations,
        outcome.operation.label()
    ))
}

/// Production packed boolean entry: one compute call resolves a whole union,
/// intersection or subtraction over all operands.
///
/// The buffers use the `debug_csg_reduce` layout: `positions` holds
/// concatenated XYZ coordinates, `indices` holds triangle triples indexing
/// into `positions`, and `operand_offsets` holds `operand_count + 1` triangle
/// boundaries. Operations are coded 0 union, 1 intersect, 2 subtract. The
/// measured default strategy ([`reduction::default_strategy`]) runs; grouping
/// only ever folds proven separated union operands, so subtraction keeps its
/// operand order. A single operand is returned unchanged and an empty operand
/// list returns an empty mesh, preserving identity and empty-input behavior.
/// Intermediate meshes stay in Rust; only the operands and the final mesh
/// cross the boundary.
#[wasm_bindgen]
pub fn csg_reduce(
    positions: &[f32],
    indices: &[u32],
    operand_offsets: &[u32],
    operation: u32,
) -> Result<ReductionResult, JsError> {
    PACKED_CALLS.fetch_add(1, Ordering::Relaxed);
    let mut outcome = reduce_packed(
        positions,
        indices,
        operand_offsets,
        operation,
        reduction::default_strategy().code(),
    )
    .map_err(|error| JsError::new(&error))?;
    ensure_not_truncated(&outcome).map_err(|error| JsError::new(&error))?;
    let diagnostics = reduction_diagnostics(
        outcome.operation,
        outcome.strategy,
        &outcome.stats,
        &mut outcome.mesh,
    );
    let (vertices, faces) = flat_mesh(&outcome.mesh);
    Ok(ReductionResult::new(vertices, faces, diagnostics))
}

/// Test instrumentation for the packed production entry: invocations of
/// `csg_reduce` since the last reset and live (unreleased) result handles,
/// as compact JSON.
#[wasm_bindgen]
pub fn debug_instrumentation() -> String {
    format!(
        "{{\"packedCalls\":{},\"liveResults\":{}}}",
        PACKED_CALLS.load(Ordering::Relaxed),
        LIVE_RESULTS.load(Ordering::Relaxed)
    )
}

/// Reset the `csg_reduce` invocation counter read by `debug_instrumentation`.
#[wasm_bindgen]
pub fn debug_reset_instrumentation() {
    PACKED_CALLS.store(0, Ordering::Relaxed);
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

#[cfg(test)]
mod packed_reduce_tests {
    use super::*;

    fn box_operand(x: f32, y: f32, z: f32, size: f32) -> (Vec<f32>, Vec<u32>) {
        let corners = [
            [x, y, z],
            [x + size, y, z],
            [x + size, y + size, z],
            [x, y + size, z],
            [x, y, z + size],
            [x + size, y, z + size],
            [x + size, y + size, z + size],
            [x, y + size, z + size],
        ];
        let positions = corners.iter().flatten().copied().collect();
        let faces = vec![
            0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7,
            6, 3, 0, 4, 3, 4, 7,
        ];
        (positions, faces)
    }

    fn pack_parts(parts: &[(Vec<f32>, Vec<u32>)]) -> (Vec<f32>, Vec<u32>, Vec<u32>) {
        let mut positions = Vec::new();
        let mut indices = Vec::new();
        let mut offsets = vec![0u32];
        for (part_positions, part_indices) in parts {
            let base = (positions.len() / 3) as u32;
            positions.extend_from_slice(part_positions);
            indices.extend(part_indices.iter().map(|&vertex| vertex + base));
            offsets.push((indices.len() / 3) as u32);
        }
        (positions, indices, offsets)
    }

    fn volume_of(outcome: &mut PackedOutcome) -> f64 {
        mesh_validation::inspect(&mut outcome.mesh).signed_volume
    }

    fn diagnostics_of(outcome: &mut PackedOutcome) -> String {
        reduction_diagnostics(
            outcome.operation,
            outcome.strategy,
            &outcome.stats,
            &mut outcome.mesh,
        )
    }

    #[test]
    fn packed_result_takes_each_buffer_once_and_releases_on_drop() {
        let (positions, indices, offsets) = pack_parts(&[
            box_operand(0.0, 0.0, 0.0, 1.0),
            box_operand(2.0, 0.0, 0.0, 1.0),
        ]);
        let live_before = LIVE_RESULTS.load(Ordering::Relaxed);
        let mut outcome = reduce_packed(
            &positions,
            &indices,
            &offsets,
            0,
            reduction::default_strategy().code(),
        )
        .unwrap();
        let diagnostics = diagnostics_of(&mut outcome);
        let (vertices, faces) = flat_mesh(&outcome.mesh);
        let vertex_count = vertices.len();
        let triangles = faces.len() / 3;

        // Separated operands concatenate; the default strategy reports itself.
        assert_eq!(outcome.strategy, reduction::Strategy::Grouped);
        assert_eq!(triangles, 24, "two boxes keep their 12 triangles each");
        assert!(
            diagnostics.starts_with(
                "{\"operation\":\"union\",\"strategy\":\"grouped\",\"peakTriangles\":0,\"bspTruncations\":0,\"stepTriangles\":[]"
            ),
            "diagnostics header: {diagnostics}"
        );
        assert!(
            diagnostics.contains(
                ",\"defects\":{\"degenerateFaces\":0,\"duplicateFaces\":0,\"boundaryEdges\":0,\"nonManifoldEdges\":0,\"orientationEdges\":0}"
            ),
            "defect counters: {diagnostics}"
        );
        assert!(
            diagnostics.contains(",\"repair\":{\"passes\":"),
            "repair counters: {diagnostics}"
        );

        let mut result = ReductionResult::new(vertices, faces, diagnostics);
        assert_eq!(LIVE_RESULTS.load(Ordering::Relaxed), live_before + 1);
        assert_eq!(result.take_vertices().len(), vertex_count);
        assert!(
            result.take_vertices().is_empty(),
            "vertices transfer once: the WASM buffer is moved out"
        );
        let taken_faces = result.take_faces();
        assert_eq!(taken_faces.len() / 3, triangles);
        assert!(result.take_faces().is_empty(), "faces transfer once");
        let taken_diagnostics = result.take_diagnostics();
        assert!(taken_diagnostics.contains("\"finalTriangles\":24"));
        assert!(
            result.take_diagnostics().is_empty(),
            "diagnostics transfer once"
        );
        drop(result);
        assert_eq!(LIVE_RESULTS.load(Ordering::Relaxed), live_before);
    }

    #[test]
    fn packed_reduction_preserves_subtraction_order_and_identity() {
        let a = box_operand(0.0, 0.0, 0.0, 10.0);
        let b = box_operand(2.0, 2.0, 2.0, 2.0);
        let c = box_operand(6.0, 2.0, 2.0, 2.0);

        // A - B - C keeps order: two internal holes, volume 1000 - 8 - 8.
        let (positions, indices, offsets) = pack_parts(&[a.clone(), b.clone(), c.clone()]);
        let mut ordered = reduce_packed(
            &positions,
            &indices,
            &offsets,
            2,
            reduction::default_strategy().code(),
        )
        .unwrap();
        assert_eq!(ordered.operation, reduction::Operation::Subtract);
        assert!((volume_of(&mut ordered) - 984.0).abs() < 1e-9);

        // C - B - A is empty: C survives B, then lies inside A.
        let (positions, indices, offsets) = pack_parts(&[c, b.clone(), a]);
        let mut reversed = reduce_packed(
            &positions,
            &indices,
            &offsets,
            2,
            reduction::default_strategy().code(),
        )
        .unwrap();
        assert!(reversed.mesh.faces().is_empty(), "reversed order empties");

        // One operand is the identity: unchanged, no reduction steps.
        let (positions, indices, offsets) = pack_parts(&[b]);
        let mut single = reduce_packed(
            &positions,
            &indices,
            &offsets,
            2,
            reduction::default_strategy().code(),
        )
        .unwrap();
        assert!(single.stats.step_triangles.is_empty());
        assert_eq!(single.mesh.faces().len(), 12);
        assert_eq!(single.mesh.positions().len(), 8);

        // Zero operands yields an empty mesh with empty diagnostics metrics.
        let mut empty =
            reduce_packed(&[], &[], &[0], 0, reduction::default_strategy().code()).unwrap();
        assert!(empty.mesh.faces().is_empty());
        let diagnostics = diagnostics_of(&mut empty);
        assert!(diagnostics.contains("\"finalTriangles\":0"));
        assert!(diagnostics.contains("\"bounds\":null"));
    }

    #[test]
    fn packed_reduction_rejects_malformed_buffers_before_indexing() {
        let (positions, indices, offsets) = pack_parts(&[
            box_operand(0.0, 0.0, 0.0, 1.0),
            box_operand(2.0, 0.0, 0.0, 1.0),
        ]);
        let strategy = reduction::default_strategy().code();
        assert_eq!(
            reduce_packed(&positions, &indices, &offsets, 9, strategy)
                .err()
                .unwrap(),
            "Unknown operation code 9"
        );
        assert_eq!(
            reduce_packed(&positions, &indices, &offsets, 0, 7)
                .err()
                .unwrap(),
            "Unknown strategy code 7"
        );
        assert_eq!(
            reduce_packed(&positions, &indices, &[1, 24], 0, strategy)
                .err()
                .unwrap(),
            "Invalid packed operands: InvalidOperandOffset { operand: 0 }"
        );
        assert_eq!(
            reduce_packed(&positions, &indices, &[0, 25], 0, strategy)
                .err()
                .unwrap(),
            "Invalid packed operands: InvalidOperandOffset { operand: 1 }"
        );
        let mut out_of_range = indices.clone();
        out_of_range[3 * 13] = u32::MAX;
        assert_eq!(
            reduce_packed(&positions, &out_of_range, &offsets, 0, strategy)
                .err()
                .unwrap(),
            "Invalid packed operands: InvalidIndex { face: 13, vertex: 4294967295 }"
        );
        assert_eq!(
            reduce_packed(&[0.0], &indices, &offsets, 0, strategy)
                .err()
                .unwrap(),
            "Invalid packed operands: IncompleteVertex"
        );
        let mut non_finite = positions.clone();
        non_finite[0] = f32::NAN;
        assert_eq!(
            reduce_packed(&non_finite, &indices, &offsets, 0, strategy)
                .err()
                .unwrap(),
            "Invalid packed operands: NonFiniteVertex { vertex: 0 }"
        );
    }

    #[test]
    fn production_rejects_bsp_truncated_outcome() {
        let mesh = indexed_mesh::IndexedMesh::new(Vec::new(), Vec::new()).unwrap();
        let outcome = PackedOutcome {
            operation: reduction::Operation::Union,
            strategy: reduction::Strategy::Grouped,
            stats: reduction::ReductionStats {
                bsp_truncations: 2,
                ..Default::default()
            },
            mesh,
        };
        let error = ensure_not_truncated(&outcome).unwrap_err();
        assert!(
            error.contains("truncated 2 subtree(s) during union reduction"),
            "error: {error}"
        );
    }

    #[test]
    fn diagnostics_report_bsp_truncations() {
        let mut mesh = indexed_mesh::IndexedMesh::new(Vec::new(), Vec::new()).unwrap();
        let mut stats = reduction::ReductionStats {
            bsp_truncations: 3,
            ..Default::default()
        };
        stats.step_triangles.push(4);
        let diagnostics = reduction_diagnostics(
            reduction::Operation::Union,
            reduction::Strategy::Grouped,
            &stats,
            &mut mesh,
        );
        assert!(
            diagnostics.contains("\"peakTriangles\":0,\"bspTruncations\":3,"),
            "truncation flag: {diagnostics}"
        );
    }
}
