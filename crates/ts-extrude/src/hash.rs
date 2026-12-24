use std::collections::HashMap;

/// Spatial hash map for vertex deduplication
/// Uses quantized (i32, i32, i32) coordinates as keys
pub struct VertexMap {
    map: HashMap<(i32, i32, i32), usize>,
    vertices: Vec<[f32; 3]>,
}

impl VertexMap {
    pub fn new() -> Self {
        Self {
            map: HashMap::new(),
            vertices: Vec::new(),
        }
    }

    /// Quantize coordinates and return index
    pub fn index(&mut self, x: f32, y: f32, z: f32, epsilon: f32) -> usize {
        let key = (
            (x / epsilon).round() as i32,
            (y / epsilon).round() as i32,
            (z / epsilon).round() as i32,
        );

        if let Some(&idx) = self.map.get(&key) {
            idx
        } else {
            let idx = self.vertices.len();
            self.vertices.push([x, y, z]);
            self.map.insert(key, idx);
            idx
        }
    }

    pub fn vertices(&self) -> &[[f32; 3]] {
        &self.vertices
    }

    pub fn len(&self) -> usize {
        self.vertices.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn index_deduplicates_identical_vertices() {
        let mut m = VertexMap::new();
        let a = m.index(1.0, 2.0, 3.0, 1e-6);
        let b = m.index(1.0, 2.0, 3.0, 1e-6);
        assert_eq!(a, b);
        assert_eq!(m.len(), 1);
    }

    #[test]
    fn index_quantizes_within_epsilon() {
        let mut m = VertexMap::new();
        let a = m.index(1.0, 2.0, 3.0, 1e-3);
        // Within half an epsilon quantum: same key.
        let b = m.index(1.0004, 2.0, 3.0, 1e-3);
        assert_eq!(a, b);
        assert_eq!(m.len(), 1);
    }

    #[test]
    fn index_distinct_vertices_get_distinct_indices() {
        let mut m = VertexMap::new();
        let a = m.index(0.0, 0.0, 0.0, 1e-6);
        let b = m.index(1.0, 0.0, 0.0, 1e-6);
        let c = m.index(0.0, 1.0, 0.0, 1e-6);
        assert_ne!(a, b);
        assert_ne!(b, c);
        assert_ne!(a, c);
        assert_eq!(m.len(), 3);
        assert_eq!(m.vertices()[a], [0.0, 0.0, 0.0]);
        assert_eq!(m.vertices()[b], [1.0, 0.0, 0.0]);
    }
}
