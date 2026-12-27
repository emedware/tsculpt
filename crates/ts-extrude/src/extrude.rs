use crate::hash::VertexMap;
use wasm_bindgen::prelude::*;

const EPSILON: f32 = 1e-6;

#[derive(Clone, Copy)]
struct Frame {
    origin: [f32; 3],
    x: [f32; 3],
    y: [f32; 3],
}

#[wasm_bindgen]
pub struct ExtrusionResult {
    vertices: Vec<f32>,
    faces: Vec<u32>,
}

#[wasm_bindgen]
impl ExtrusionResult {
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

/// Transform 2D vertex to 3D using frame
fn transform_vertex(v2x: f32, v2y: f32, frame: &Frame) -> [f32; 3] {
    let x = v2x * frame.x[0] + v2y * frame.y[0] + frame.origin[0];
    let y = v2x * frame.x[1] + v2y * frame.y[1] + frame.origin[1];
    let z = v2x * frame.x[2] + v2y * frame.y[2] + frame.origin[2];
    [x, y, z]
}

fn frame_at(path_origins: &[f32], path_x_axes: &[f32], path_y_axes: &[f32], index: usize) -> Frame {
    let base = index * 3;
    Frame {
        origin: [
            path_origins[base],
            path_origins[base + 1],
            path_origins[base + 2],
        ],
        x: [
            path_x_axes[base],
            path_x_axes[base + 1],
            path_x_axes[base + 2],
        ],
        y: [
            path_y_axes[base],
            path_y_axes[base + 1],
            path_y_axes[base + 2],
        ],
    }
}

/// Ring-structured contour data for one sweep.
///
/// `vertices` holds x,y pairs concatenated for all rings of all samples.
/// `ring_offsets`/`ring_lengths` address each ring by point (offset in points,
/// length in points), preserving ring boundaries (outer rings and holes).
/// `sample_ring_offsets`/`sample_ring_counts` list the rings belonging to each
/// sample. Cap triangles are supplied by local point index into a sample's
/// concatenated ring order (see `sample_rings`), already carrying hole-aware
/// triangulation and the final winding for their cap side.
struct ContourData<'a> {
    vertices: &'a [f32],
    ring_offsets: &'a [u32],
    ring_lengths: &'a [u32],
    sample_ring_offsets: &'a [u32],
    sample_ring_counts: &'a [u32],
}

impl<'a> ContourData<'a> {
    fn new(
        vertices: &'a [f32],
        ring_offsets: &'a [u32],
        ring_lengths: &'a [u32],
        sample_ring_offsets: &'a [u32],
        sample_ring_counts: &'a [u32],
    ) -> Self {
        Self {
            vertices,
            ring_offsets,
            ring_lengths,
            sample_ring_offsets,
            sample_ring_counts,
        }
    }

    fn sample_ring_range(&self, sample: usize) -> (usize, usize) {
        let start = *self.sample_ring_offsets.get(sample).unwrap_or(&0) as usize;
        let count = *self.sample_ring_counts.get(sample).unwrap_or(&0) as usize;
        let ring_count = self.ring_offsets.len().min(self.ring_lengths.len());
        let start = start.min(ring_count);
        let end = start.saturating_add(count).min(ring_count);
        (start, end)
    }

    /// Transform and index every ring of one sample. Returns the per-ring
    /// vertex index lists and the sample's flattened local index order (rings
    /// concatenated in sample order, matching the cap triangle indices).
    fn sample_rings(
        &self,
        sample: usize,
        frame: &Frame,
        vertex_map: &mut VertexMap,
    ) -> (Vec<Vec<u32>>, Vec<u32>) {
        let (start, end) = self.sample_ring_range(sample);
        let mut rings = Vec::with_capacity(end.saturating_sub(start));
        let mut flat = Vec::new();
        for ring_index in start..end {
            let offset = self.ring_offsets[ring_index] as usize;
            let length = self.ring_lengths[ring_index] as usize;
            let mut ring = Vec::with_capacity(length);
            for j in 0..length {
                let base = (offset + j) * 2;
                if base + 1 >= self.vertices.len() {
                    break;
                }
                let v3 = transform_vertex(self.vertices[base], self.vertices[base + 1], frame);
                let index = vertex_map.index(v3[0], v3[1], v3[2], EPSILON) as u32;
                ring.push(index);
                flat.push(index);
            }
            rings.push(ring);
        }
        (rings, flat)
    }
}

/// Generate side walls between matching rings of consecutive samples. Each
/// ring connects only to itself so outer rings and holes keep their own
/// boundaries (no walls across ring boundaries).
fn connect_rings(previous: &[Vec<u32>], next: &[Vec<u32>], faces: &mut Vec<u32>) {
    for (last_indices, next_indices) in previous.iter().zip(next.iter()) {
        let n = last_indices.len();
        if n < 3 || n != next_indices.len() {
            continue;
        }
        let mut v_pl = last_indices[n - 1];
        let mut v_nl = next_indices[n - 1];
        for j in 0..n {
            let v_pr = last_indices[j];
            let v_nr = next_indices[j];

            // Triangulate the quad (matching the JS winding order).
            faces.extend_from_slice(&[v_nl, v_pr, v_nr]);
            faces.extend_from_slice(&[v_pl, v_pr, v_nl]);

            v_pl = v_pr;
            v_nl = v_nr;
        }
    }
}

/// Emit triangles from local sample indices through the sample's flattened
/// ring vertex indices.
fn add_cap_faces(faces: &mut Vec<u32>, sample_flat: &[u32], cap_indices: &[u32]) {
    let len = sample_flat.len();
    for triangle in cap_indices.chunks_exact(3) {
        let a = triangle[0] as usize;
        let b = triangle[1] as usize;
        let c = triangle[2] as usize;
        if a < len && b < len && c < len {
            let (va, vb, vc) = (sample_flat[a], sample_flat[b], sample_flat[c]);
            if va != vb && vb != vc && va != vc {
                faces.extend_from_slice(&[va, vb, vc]);
            }
        }
    }
}

fn flatten_vertices(vertex_map: &VertexMap) -> Vec<f32> {
    let vertices = vertex_map.vertices();
    let mut flat = Vec::with_capacity(vertices.len() * 3);
    for vertex in vertices {
        flat.extend_from_slice(vertex);
    }
    flat
}

#[wasm_bindgen]
pub fn extrude_wasm(
    path_origins: Vec<f32>,
    path_x_axes: Vec<f32>,
    path_y_axes: Vec<f32>,
    contour_vertices: Vec<f32>,
    ring_offsets: Vec<u32>,
    ring_lengths: Vec<u32>,
    sample_ring_offsets: Vec<u32>,
    sample_ring_counts: Vec<u32>,
    start_cap_indices: Vec<u32>,
    end_cap_indices: Vec<u32>,
    caps: bool,
) -> ExtrusionResult {
    let num_samples = path_origins.len() / 3;
    if num_samples < 2 {
        return ExtrusionResult::new();
    }
    let contour = ContourData::new(
        &contour_vertices,
        &ring_offsets,
        &ring_lengths,
        &sample_ring_offsets,
        &sample_ring_counts,
    );

    let mut vertex_map = VertexMap::new();
    let mut faces = Vec::new();

    let first_frame = frame_at(&path_origins, &path_x_axes, &path_y_axes, 0);
    let (mut previous_rings, first_flat) = contour.sample_rings(0, &first_frame, &mut vertex_map);
    let mut last_flat = first_flat.clone();

    for i in 1..num_samples {
        let frame = frame_at(&path_origins, &path_x_axes, &path_y_axes, i);
        let (next_rings, next_flat) = contour.sample_rings(i, &frame, &mut vertex_map);
        connect_rings(&previous_rings, &next_rings, &mut faces);
        previous_rings = next_rings;
        last_flat = next_flat;
    }

    if caps {
        // Start cap (clockwise winding, outward away from the sweep).
        add_cap_faces(&mut faces, &first_flat, &start_cap_indices);
        // End cap (counter-clockwise winding, outward along the sweep).
        add_cap_faces(&mut faces, &last_flat, &end_cap_indices);
    }

    ExtrusionResult {
        vertices: flatten_vertices(&vertex_map),
        faces,
    }
}

/// Extrude a contiguous range of sample pairs `[pair_start, pair_end)` of the
/// path (for parallel processing). `is_first_segment`/`is_last_segment` select
/// which end cap (if any) to emit for the segment.
#[wasm_bindgen]
pub fn extrude_segment_wasm(
    path_origins: Vec<f32>,
    path_x_axes: Vec<f32>,
    path_y_axes: Vec<f32>,
    contour_vertices: Vec<f32>,
    ring_offsets: Vec<u32>,
    ring_lengths: Vec<u32>,
    sample_ring_offsets: Vec<u32>,
    sample_ring_counts: Vec<u32>,
    start_cap_indices: Vec<u32>,
    end_cap_indices: Vec<u32>,
    pair_start: usize,
    pair_end: usize,
    caps: bool,
    is_first_segment: bool,
    is_last_segment: bool,
) -> ExtrusionResult {
    let num_samples = path_origins.len() / 3;
    if num_samples < 2 {
        return ExtrusionResult::new();
    }
    let total_pairs = num_samples - 1;
    let start = pair_start.min(total_pairs);
    let end = pair_end.min(total_pairs);
    if start >= end {
        return ExtrusionResult::new();
    }
    let contour = ContourData::new(
        &contour_vertices,
        &ring_offsets,
        &ring_lengths,
        &sample_ring_offsets,
        &sample_ring_counts,
    );

    let mut vertex_map = VertexMap::new();
    let mut faces = Vec::new();

    let first_frame = frame_at(&path_origins, &path_x_axes, &path_y_axes, start);
    let (mut previous_rings, mut previous_flat) =
        contour.sample_rings(start, &first_frame, &mut vertex_map);
    let first_flat = if is_first_segment && start == 0 {
        Some(previous_flat.clone())
    } else {
        None
    };

    for pair in start..end {
        let frame = frame_at(&path_origins, &path_x_axes, &path_y_axes, pair + 1);
        let (next_rings, next_flat) = contour.sample_rings(pair + 1, &frame, &mut vertex_map);
        connect_rings(&previous_rings, &next_rings, &mut faces);
        previous_rings = next_rings;
        previous_flat = next_flat;
    }

    if caps {
        if is_first_segment {
            if let Some(flat) = first_flat.as_ref() {
                add_cap_faces(&mut faces, flat, &start_cap_indices);
            }
        }
        if is_last_segment && end == total_pairs {
            add_cap_faces(&mut faces, &previous_flat, &end_cap_indices);
        }
    }

    ExtrusionResult {
        vertices: flatten_vertices(&vertex_map),
        faces,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Unit square (CCW) polygon data for one or more identical samples.
    fn square_contour(samples: usize) -> (Vec<f32>, Vec<u32>, Vec<u32>, Vec<u32>, Vec<u32>) {
        let square = [[-0.5f32, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
        let mut vertices = Vec::new();
        for _ in 0..samples {
            for [x, y] in square {
                vertices.push(x);
                vertices.push(y);
            }
        }
        let ring_offsets: Vec<u32> = (0..samples).map(|i| (i * 4) as u32).collect();
        let ring_lengths = vec![4u32; samples];
        let sample_ring_offsets: Vec<u32> = (0..samples).map(|i| i as u32).collect();
        let sample_ring_counts = vec![1u32; samples];
        (
            vertices,
            ring_offsets,
            ring_lengths,
            sample_ring_offsets,
            sample_ring_counts,
        )
    }

    const SQUARE_START_CAP: [u32; 6] = [0, 3, 2, 1, 0, 2];
    const SQUARE_END_CAP: [u32; 6] = [2, 3, 0, 2, 0, 1];

    /// Unit square contour swept 0→height along +Z with identity frames.
    fn unit_cube_input(height: f32, caps: bool) -> ExtrusionResult {
        let (vertices, ring_offsets, ring_lengths, sample_ring_offsets, sample_ring_counts) =
            square_contour(2);
        extrude_wasm(
            vec![0.0, 0.0, 0.0, 0.0, 0.0, height],
            vec![1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
            vec![0.0, 1.0, 0.0, 0.0, 1.0, 0.0],
            vertices,
            ring_offsets,
            ring_lengths,
            sample_ring_offsets,
            sample_ring_counts,
            SQUARE_START_CAP.to_vec(),
            SQUARE_END_CAP.to_vec(),
            caps,
        )
    }

    #[test]
    fn unit_square_sweep_is_unit_cube() {
        let r = unit_cube_input(1.0, true);
        assert_eq!(r.vertices.len() / 3, 8, "8 corners, got {:?}", r.vertices);
        assert_eq!(r.faces.len() / 3, 12, "12 triangles");
        // Every corner of the analytic cube is present exactly once.
        let mut corners: Vec<[f32; 3]> = r.vertices.chunks(3).map(|v| [v[0], v[1], v[2]]).collect();
        corners.sort_by(|a, b| a.partial_cmp(b).unwrap());
        for x in [-0.5f32, 0.5] {
            for y in [-0.5f32, 0.5] {
                for z in [0.0f32, 1.0] {
                    assert!(
                        corners.iter().any(|v| *v == [x, y, z]),
                        "missing [{x},{y},{z}]"
                    );
                }
            }
        }
        // All face indices reference real vertices.
        for &i in &r.faces {
            assert!((i as usize) < r.vertices.len() / 3);
        }
    }

    #[test]
    fn caps_false_omits_cap_faces() {
        let capped = unit_cube_input(1.0, true);
        let open = unit_cube_input(1.0, false);
        assert_eq!(capped.faces.len() / 3, 12);
        assert_eq!(open.faces.len() / 3, 8, "side walls only");
        assert_eq!(open.vertices.len(), capped.vertices.len());
    }

    #[test]
    fn multiple_rings_extrude_without_cross_ring_walls() {
        // Two disjoint unit squares side by side on every sample.
        let samples = 2usize;
        let mut vertices = Vec::new();
        for _ in 0..samples {
            for x0 in [-1.0f32, 0.5] {
                for [x, y] in [[x0, -0.5], [x0 + 0.5, -0.5], [x0 + 0.5, 0.5], [x0, 0.5]] {
                    vertices.push(x);
                    vertices.push(y);
                }
            }
        }
        let ring_offsets: Vec<u32> = (0..samples * 2).map(|i| (i * 4) as u32).collect();
        let ring_lengths = vec![4u32; samples * 2];
        let sample_ring_offsets: Vec<u32> = (0..samples).map(|i| (i * 2) as u32).collect();
        let sample_ring_counts = vec![2u32; samples];
        let r = extrude_wasm(
            vec![0.0, 0.0, 0.0, 0.0, 0.0, 1.0],
            vec![1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
            vec![0.0, 1.0, 0.0, 0.0, 1.0, 0.0],
            vertices,
            ring_offsets,
            ring_lengths,
            sample_ring_offsets,
            sample_ring_counts,
            Vec::new(),
            Vec::new(),
            false,
        );
        // 2 rings × 4 quads × 2 triangles, none bridging the ring boundary.
        assert_eq!(r.vertices.len() / 3, 16);
        assert_eq!(r.faces.len() / 3, 16);
        for face in r.faces.chunks_exact(3) {
            let xs: Vec<f32> = face.iter().map(|&i| r.vertices[i as usize * 3]).collect();
            let all_left = xs.iter().all(|&x| x < 0.0);
            let all_right = xs.iter().all(|&x| x > 0.0);
            assert!(all_left || all_right, "face bridges disjoint rings: {xs:?}");
        }
    }

    #[test]
    fn cap_triangles_map_local_sample_indices() {
        // Two rings per sample; the end cap references only the second ring.
        let mut vertices = Vec::new();
        let mut ring_offsets = Vec::new();
        let samples = 2usize;
        for i in 0..samples {
            let dx = i as f32 * 2.0;
            vertices.extend_from_slice(&[
                dx,
                0.0,
                dx + 1.0,
                0.0,
                dx + 1.0,
                1.0,
                dx,
                1.0, // outer
                dx + 0.2,
                0.2,
                dx + 0.2,
                0.8,
                dx + 0.8,
                0.8,
                dx + 0.8,
                0.2, // hole
            ]);
            ring_offsets.push((i * 8) as u32);
            ring_offsets.push((i * 8 + 4) as u32);
        }
        let ring_lengths = vec![4u32; samples * 2];
        let sample_ring_offsets: Vec<u32> = (0..samples).map(|i| (i * 2) as u32).collect();
        let sample_ring_counts = vec![2u32; samples];
        // End cap triangle [4,5,6] = three local points of the hole ring.
        let r = extrude_wasm(
            vec![0.0, 0.0, 0.0, 0.0, 0.0, 1.0],
            vec![1.0, 0.0, 0.0, 1.0, 0.0, 0.0],
            vec![0.0, 1.0, 0.0, 0.0, 1.0, 0.0],
            vertices,
            ring_offsets,
            ring_lengths,
            sample_ring_offsets,
            sample_ring_counts,
            Vec::new(),
            vec![4, 5, 6],
            true,
        );
        assert_eq!(r.faces.len() / 3, 17);
        let last: Vec<f32> = r.faces[r.faces.len() - 3..]
            .iter()
            .flat_map(|&i| {
                let base = i as usize * 3;
                [r.vertices[base], r.vertices[base + 1], r.vertices[base + 2]]
            })
            .collect();
        // Second sample's hole ring (x offset 2.0 + 0.2/0.8) at z = 1.
        assert!(
            last[0] >= 2.0 && last[3] >= 2.0 && last[6] >= 2.0,
            "{last:?}"
        );
        assert!(
            (last[2] - 1.0).abs() < 1e-6
                && (last[5] - 1.0).abs() < 1e-6
                && (last[8] - 1.0).abs() < 1e-6
        );
    }

    #[test]
    fn single_sample_is_empty() {
        let (vertices, ring_offsets, ring_lengths, sample_ring_offsets, sample_ring_counts) =
            square_contour(1);
        let r = extrude_wasm(
            vec![0.0, 0.0, 0.0],
            vec![1.0, 0.0, 0.0],
            vec![0.0, 1.0, 0.0],
            vertices,
            ring_offsets,
            ring_lengths,
            sample_ring_offsets,
            sample_ring_counts,
            SQUARE_START_CAP.to_vec(),
            SQUARE_END_CAP.to_vec(),
            true,
        );
        assert!(r.vertices.is_empty());
        assert!(r.faces.is_empty());
    }

    #[test]
    fn extrude_segment_covers_sample_pairs() {
        let (vertices, ring_offsets, ring_lengths, sample_ring_offsets, sample_ring_counts) =
            square_contour(5);
        let origins: Vec<f32> = (0..5).flat_map(|i| [0.0, 0.0, i as f32]).collect();
        let xs: Vec<f32> = (0..5).flat_map(|_| [1.0, 0.0, 0.0]).collect();
        let ys: Vec<f32> = (0..5).flat_map(|_| [0.0, 1.0, 0.0]).collect();
        let a = extrude_segment_wasm(
            origins.clone(),
            xs.clone(),
            ys.clone(),
            vertices.clone(),
            ring_offsets.clone(),
            ring_lengths.clone(),
            sample_ring_offsets.clone(),
            sample_ring_counts.clone(),
            SQUARE_START_CAP.to_vec(),
            SQUARE_END_CAP.to_vec(),
            0,
            2,
            true,
            true,
            false,
        );
        let b = extrude_segment_wasm(
            origins,
            xs,
            ys,
            vertices,
            ring_offsets,
            ring_lengths,
            sample_ring_offsets,
            sample_ring_counts,
            SQUARE_START_CAP.to_vec(),
            SQUARE_END_CAP.to_vec(),
            2,
            4,
            true,
            false,
            true,
        );
        // 2 wall pairs (2 rings × 4 quads × 2 triangles each) + 1 cap pair.
        assert_eq!(a.faces.len() / 3, 16 + 2);
        assert_eq!(b.faces.len() / 3, 16 + 2);
    }

    #[test]
    fn transform_vertex_applies_frame() {
        let frame = Frame {
            origin: [10.0, 20.0, 30.0],
            x: [1.0, 0.0, 0.0],
            y: [0.0, 0.0, 1.0],
        };
        // (2,3) in frame coords -> origin + 2*X + 3*Y.
        assert_eq!(transform_vertex(2.0, 3.0, &frame), [12.0, 20.0, 33.0]);
    }
}
