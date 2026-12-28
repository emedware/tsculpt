//! Indexed f32 mesh storage and deterministic topology for boolean cleanup.

use std::ops::Range;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MeshError {
    IncompleteVertex,
    IncompleteFace,
    TooManyVertices,
    NonFiniteVertex { vertex: usize },
    InvalidIndex { face: usize, vertex: u32 },
    /// Packed operand offsets must start at zero, never decrease, and end at
    /// the packed triangle count. `operand` names the offending boundary.
    InvalidOperandOffset { operand: usize },
}

pub struct IndexedMesh {
    positions: Vec<[f32; 3]>,
    faces: Vec<[u32; 3]>,
    topology: Topology,
    topology_valid: bool,
}

impl IndexedMesh {
    pub fn from_flat(positions: &[f32], faces: &[u32]) -> Result<Self, MeshError> {
        if positions.len() % 3 != 0 {
            return Err(MeshError::IncompleteVertex);
        }
        if faces.len() % 3 != 0 {
            return Err(MeshError::IncompleteFace);
        }
        Self::new(
            positions
                .chunks_exact(3)
                .map(|p| [p[0], p[1], p[2]])
                .collect(),
            faces.chunks_exact(3).map(|f| [f[0], f[1], f[2]]).collect(),
        )
    }

    pub fn new(positions: Vec<[f32; 3]>, faces: Vec<[u32; 3]>) -> Result<Self, MeshError> {
        if u32::try_from(positions.len()).is_err() {
            return Err(MeshError::TooManyVertices);
        }
        if let Some(vertex) = positions
            .iter()
            .position(|p| !p.iter().all(|v| v.is_finite()))
        {
            return Err(MeshError::NonFiniteVertex { vertex });
        }
        Self::check_indices(positions.len(), &faces)?;
        Ok(Self {
            positions,
            faces,
            topology: Topology::default(),
            topology_valid: false,
        })
    }

    fn check_indices(vertex_count: usize, faces: &[[u32; 3]]) -> Result<(), MeshError> {
        for (face, vertices) in faces.iter().enumerate() {
            if let Some(&vertex) = vertices.iter().find(|&&v| v as usize >= vertex_count) {
                return Err(MeshError::InvalidIndex { face, vertex });
            }
        }
        Ok(())
    }

    pub fn positions(&self) -> &[[f32; 3]] {
        &self.positions
    }

    pub fn faces(&self) -> &[[u32; 3]] {
        &self.faces
    }

    pub fn into_parts(self) -> (Vec<[f32; 3]>, Vec<[u32; 3]>) {
        (self.positions, self.faces)
    }

    pub fn replace_faces(&mut self, faces: Vec<[u32; 3]>) -> Result<(), MeshError> {
        Self::check_indices(self.positions.len(), &faces)?;
        self.faces = faces;
        self.topology_valid = false;
        Ok(())
    }

    pub fn topology(&mut self) -> &Topology {
        if !self.topology_valid {
            self.topology.rebuild(self.positions.len(), &self.faces);
            self.topology_valid = true;
        }
        &self.topology
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Incidence {
    pub face: usize,
    pub side: usize,
    pub from: u32,
    pub to: u32,
}

impl Incidence {
    fn edge(self) -> [u32; 2] {
        [self.from.min(self.to), self.from.max(self.to)]
    }
}

#[derive(Debug)]
pub struct Edge {
    pub vertices: [u32; 2],
    incidences: Range<usize>,
}

#[derive(Default)]
pub struct Topology {
    edges: Vec<Edge>,
    incidences: Vec<Incidence>,
    face_edges: Vec<[usize; 3]>,
    vertex_offsets: Vec<usize>,
    vertex_faces: Vec<usize>,
    vertex_cursor: Vec<usize>,
}

impl Topology {
    fn rebuild(&mut self, vertex_count: usize, faces: &[[u32; 3]]) {
        self.edges.clear();
        self.incidences.clear();
        self.face_edges.resize(faces.len(), [0; 3]);
        self.vertex_offsets.clear();
        self.vertex_offsets.resize(vertex_count + 1, 0);

        for (face, f) in faces.iter().enumerate() {
            for side in 0..3 {
                self.incidences.push(Incidence {
                    face,
                    side,
                    from: f[side],
                    to: f[(side + 1) % 3],
                });
                if !f[..side].contains(&f[side]) {
                    self.vertex_offsets[f[side] as usize + 1] += 1;
                }
            }
        }
        self.incidences
            .sort_unstable_by_key(|i| (i.edge(), i.face, i.side));
        let mut start = 0;
        while start < self.incidences.len() {
            let vertices = self.incidences[start].edge();
            let end = start + self.incidences[start..].partition_point(|i| i.edge() == vertices);
            let edge = self.edges.len();
            for incidence in &self.incidences[start..end] {
                self.face_edges[incidence.face][incidence.side] = edge;
            }
            self.edges.push(Edge {
                vertices,
                incidences: start..end,
            });
            start = end;
        }

        for vertex in 0..vertex_count {
            self.vertex_offsets[vertex + 1] += self.vertex_offsets[vertex];
        }
        self.vertex_faces
            .resize(self.vertex_offsets[vertex_count], 0);
        self.vertex_cursor.clear();
        self.vertex_cursor
            .extend_from_slice(&self.vertex_offsets[..vertex_count]);
        for (face, f) in faces.iter().enumerate() {
            for (corner, &vertex) in f.iter().enumerate() {
                if !f[..corner].contains(&vertex) {
                    let cursor = &mut self.vertex_cursor[vertex as usize];
                    self.vertex_faces[*cursor] = face;
                    *cursor += 1;
                }
            }
        }
    }

    pub fn edges(&self) -> &[Edge] {
        &self.edges
    }

    pub fn incidences(&self, edge: &Edge) -> &[Incidence] {
        &self.incidences[edge.incidences.clone()]
    }

    pub fn vertex_faces(&self, vertex: u32) -> &[usize] {
        let v = vertex as usize;
        &self.vertex_faces[self.vertex_offsets[v]..self.vertex_offsets[v + 1]]
    }

    pub fn face_neighbours(&self, face: usize, side: usize) -> impl Iterator<Item = usize> + '_ {
        let edge = &self.edges[self.face_edges[face][side]];
        self.incidences(edge)
            .iter()
            .filter(move |i| i.face != face)
            .map(|i| i.face)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_flat_buffers_before_indexing() {
        assert!(matches!(
            IndexedMesh::from_flat(&[0.0], &[]),
            Err(MeshError::IncompleteVertex)
        ));
        assert!(matches!(
            IndexedMesh::from_flat(&[], &[0]),
            Err(MeshError::IncompleteFace)
        ));
        assert!(matches!(
            IndexedMesh::from_flat(&[f32::INFINITY, 0.0, 0.0], &[]),
            Err(MeshError::NonFiniteVertex { vertex: 0 })
        ));
        assert!(matches!(
            IndexedMesh::from_flat(&[0.0; 3], &[0, 0, u32::MAX]),
            Err(MeshError::InvalidIndex {
                face: 0,
                vertex: u32::MAX
            })
        ));

        let mut empty = IndexedMesh::from_flat(&[], &[]).unwrap();
        assert!(empty.topology().edges().is_empty());
        let positions = [f32::MAX, f32::MIN_POSITIVE, f32::from_bits(1)];
        let mut extreme = IndexedMesh::new(vec![positions; 3], vec![[0, 1, 2]]).unwrap();
        assert_eq!(extreme.positions()[0], positions);
        assert_eq!(extreme.topology().edges().len(), 3);
    }

    #[test]
    fn retains_non_manifold_incidence_and_rebuilds_after_edits() {
        let mut mesh = IndexedMesh::new(
            vec![[0.0; 3]; 6],
            vec![[0, 1, 2], [1, 0, 3], [0, 1, 4], [1, 0, 5]],
        )
        .unwrap();
        let topology = mesh.topology();
        let edge = &topology.edges()[0];
        assert_eq!(edge.vertices, [0, 1]);
        assert_eq!(
            topology
                .incidences(edge)
                .iter()
                .map(|i| (i.from, i.to))
                .collect::<Vec<_>>(),
            [(0, 1), (1, 0), (0, 1), (1, 0)]
        );
        assert_eq!(
            topology.face_neighbours(0, 0).collect::<Vec<_>>(),
            [1, 2, 3]
        );
        assert_eq!(topology.vertex_faces(0), &[0, 1, 2, 3]);

        let capacity = topology.incidences.capacity();
        assert!(mesh.replace_faces(vec![[0, 1, 6]]).is_err());
        assert!(mesh.topology_valid);
        assert_eq!(mesh.faces().len(), 4);
        mesh.replace_faces(vec![[0, 1, 2]]).unwrap();
        assert!(!mesh.topology_valid);
        let rebuilt = mesh.topology();
        assert_eq!(rebuilt.incidences.capacity(), capacity);
        assert_eq!(rebuilt.vertex_faces(0), &[0]);
        assert_eq!(rebuilt.vertex_faces(3), &[]);
        assert_eq!(rebuilt.face_neighbours(0, 0).count(), 0);
    }
}
