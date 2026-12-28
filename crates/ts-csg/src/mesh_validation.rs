//! Geometry and topology checks over the coordinates that will be exported.

use std::collections::HashSet;

use crate::indexed_mesh::IndexedMesh;

pub type Point = [f64; 3];

pub fn subtract(a: Point, b: Point) -> Point {
    std::array::from_fn(|i| a[i] - b[i])
}

pub fn cross(a: Point, b: Point) -> Point {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

pub fn dot(a: Point, b: Point) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

pub fn length(v: Point) -> f64 {
    dot(v, v).sqrt()
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub min: Point,
    pub max: Point,
}

impl Bounds {
    pub fn diagonal(self) -> f64 {
        length(subtract(self.max, self.min))
    }

    fn extend(&mut self, p: Point) {
        for (axis, coordinate) in p.into_iter().enumerate() {
            self.min[axis] = self.min[axis].min(coordinate);
            self.max[axis] = self.max[axis].max(coordinate);
        }
    }

    pub(crate) fn within(self, other: Self, tolerance: f64) -> bool {
        (0..3).all(|axis| {
            (self.min[axis] - other.min[axis]).abs() <= tolerance
                && (self.max[axis] - other.max[axis]).abs() <= tolerance
        })
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Defects {
    pub degenerate_faces: usize,
    pub duplicate_faces: usize,
    pub boundary_edges: usize,
    pub non_manifold_edges: usize,
    pub orientation_edges: usize,
}

impl Defects {
    /// Compare repair-grade topology categories (degenerate, boundary,
    /// non-manifold, orientation). Repeated-face pairs are left out, matching
    /// the TypeScript cleanup guard: opposite-winding seam duplicates cancel
    /// and are removed by the dedicated duplicate stage, so they must not
    /// block an otherwise improving candidate (e.g. a weld that closes
    /// boundary edges while exposing a temporary duplicate pair).
    pub(crate) fn no_worse_than(self, reference: Self) -> bool {
        self.degenerate_faces <= reference.degenerate_faces
            && self.boundary_edges <= reference.boundary_edges
            && self.non_manifold_edges <= reference.non_manifold_edges
            && self.orientation_edges <= reference.orientation_edges
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Metrics {
    pub bounds: Option<Bounds>,
    pub area: f64,
    pub signed_volume: f64,
    pub defects: Defects,
    pub component_volumes: Vec<f64>,
}

/// Neumaier summation retains small contributions when surface terms cancel.
#[derive(Clone, Copy, Default)]
struct Sum {
    total: f64,
    correction: f64,
}

impl Sum {
    fn add(&mut self, value: f64) {
        let next = self.total + value;
        self.correction += if self.total.abs() >= value.abs() {
            (self.total - next) + value
        } else {
            (value - next) + self.total
        };
        self.total = next;
    }

    fn value(self) -> f64 {
        self.total + self.correction
    }
}

pub fn inspect(mesh: &mut IndexedMesh) -> Metrics {
    let mut metrics = Metrics::default();
    let mut area = Sum::default();
    let mut seen = HashSet::new();
    let mut triangles = Vec::with_capacity(mesh.faces().len());
    for face in mesh.faces() {
        let points = face.map(|i| mesh.positions()[i as usize].map(f64::from));
        for p in points {
            metrics
                .bounds
                .get_or_insert(Bounds { min: p, max: p })
                .extend(p);
        }
        let [a, b, c] = points;
        let normal = cross(subtract(b, a), subtract(c, a));
        if normal == [0.0; 3] {
            metrics.defects.degenerate_faces += 1;
            triangles.push(None);
            continue;
        }
        let mut key = *face;
        key.sort_unstable();
        if !seen.insert(key) {
            metrics.defects.duplicate_faces += 1;
        }
        area.add(length(normal) / 2.0);
        triangles.push(Some(points));
    }
    metrics.area = area.value();

    let topology = mesh.topology();
    for edge in topology.edges() {
        let mut incidences = topology
            .incidences(edge)
            .iter()
            .filter(|i| triangles[i.face].is_some());
        if let Some(first) = incidences.next() {
            match (incidences.next(), incidences.next()) {
                (None, _) => metrics.defects.boundary_edges += 1,
                (Some(_), Some(_)) => metrics.defects.non_manifold_edges += 1,
                (Some(second), None) if first.from == second.from => {
                    metrics.defects.orientation_edges += 1;
                }
                (Some(_), None) => {}
            }
        }
    }

    let mut visited = vec![false; triangles.len()];
    let mut queue = Vec::new();
    let mut volume = Sum::default();
    for (start, triangle) in triangles.iter().enumerate() {
        let Some([origin, _, _]) = *triangle else {
            continue;
        };
        if visited[start] {
            continue;
        }
        let mut component = Sum::default();
        visited[start] = true;
        queue.push(start);
        while let Some(face) = queue.pop() {
            let [a, b, c] = triangles[face].expect("visited faces have nonzero area");
            component.add(
                dot(
                    subtract(a, origin),
                    cross(subtract(b, origin), subtract(c, origin)),
                ) / 6.0,
            );
            for side in 0..3 {
                for neighbour in topology.face_neighbours(face, side) {
                    if triangles[neighbour].is_some() && !visited[neighbour] {
                        visited[neighbour] = true;
                        queue.push(neighbour);
                    }
                }
            }
        }
        let volume_component = component.value();
        volume.add(volume_component);
        metrics.component_volumes.push(volume_component);
    }
    metrics.component_volumes.sort_by(f64::total_cmp);
    metrics.signed_volume = volume.value();
    metrics
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Rejection {
    Topology,
    Bounds,
    Orientation,
    Volume,
    Area,
    /// The candidate was valid but not smaller than its source mesh.
    NoProgress,
}

impl Rejection {
    pub fn label(self) -> &'static str {
        match self {
            Self::Topology => "topology",
            Self::Bounds => "bounds",
            Self::Orientation => "orientation",
            Self::Volume => "volume",
            Self::Area => "area",
            Self::NoProgress => "no-progress",
        }
    }
}

/// Compare simplification against the original reference for every pass.
pub fn validate_candidate(reference: &Metrics, candidate: &Metrics) -> Result<(), Rejection> {
    // Zero-volume components are isolated degenerate flaps, not solids: a
    // simplification may drop one without changing the solid, so only
    // components with nonzero volume must survive with matching signs.
    let reference_volumes: Vec<f64> = reference
        .component_volumes
        .iter()
        .copied()
        .filter(|volume| *volume != 0.0)
        .collect();
    let candidate_volumes: Vec<f64> = candidate
        .component_volumes
        .iter()
        .copied()
        .filter(|volume| *volume != 0.0)
        .collect();
    if !candidate.defects.no_worse_than(reference.defects)
        || candidate_volumes.len() != reference_volumes.len()
    {
        return Err(Rejection::Topology);
    }
    let diagonal = match (reference.bounds, candidate.bounds) {
        (Some(a), Some(b)) if a.within(b, a.diagonal().max(1.0) * 1e-9) => a.diagonal(),
        (None, None) => 0.0,
        _ => return Err(Rejection::Bounds),
    };
    if candidate_volumes
        .iter()
        .zip(&reference_volumes)
        .any(|(a, b)| a.total_cmp(&0.0) != b.total_cmp(&0.0))
    {
        return Err(Rejection::Orientation);
    }
    let volume_tolerance = (reference.signed_volume.abs() * 1e-6).max(1e-12);
    if (candidate.signed_volume - reference.signed_volume).abs() > volume_tolerance {
        return Err(Rejection::Volume);
    }
    let area_tolerance = (reference.area * 1e-6).max(diagonal * diagonal * 1e-12);
    if (candidate.area - reference.area).abs() > area_tolerance {
        return Err(Rejection::Area);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tetrahedron(height: f32, reverse: bool) -> IndexedMesh {
        let mut faces = vec![[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]];
        if reverse {
            for f in &mut faces {
                f.swap(1, 2);
            }
        }
        IndexedMesh::new(
            vec![
                [0.0, 0.0, 0.0],
                [1.0, 0.0, 0.0],
                [0.0, 1.0, 0.0],
                [0.0, 0.0, height],
                [99.0; 3],
            ],
            faces,
        )
        .unwrap()
    }

    #[test]
    fn checks_referenced_geometry_and_thin_features_after_f32_export() {
        let metrics = inspect(&mut tetrahedron(1.0, false));
        assert_eq!(metrics.bounds.unwrap().max, [1.0; 3]);
        assert_eq!(metrics.signed_volume, 1.0 / 6.0);
        assert!((metrics.area - (1.5 + 3f64.sqrt() / 2.0)).abs() < 1e-15);
        assert_eq!(metrics.defects, Defects::default());

        let height = f32::from_bits(1);
        let thin = inspect(&mut tetrahedron(height, false));
        assert_eq!(thin.defects, Defects::default());
        assert_eq!(thin.signed_volume, f64::from(height) / 6.0);
        let collapsed = inspect(&mut tetrahedron(0.0, false));
        assert_eq!(collapsed.defects.degenerate_faces, 2);
        assert_eq!(
            validate_candidate(&thin, &collapsed),
            Err(Rejection::Topology)
        );
    }

    #[test]
    fn rejects_individual_defects_and_out_of_tolerance_candidates() {
        let mut original = tetrahedron(1.0, false);
        let reference = inspect(&mut original);
        let reversed = inspect(&mut tetrahedron(1.0, true));
        assert_eq!(
            validate_candidate(&reference, &reversed),
            Err(Rejection::Orientation)
        );

        let mut invalid = reference.clone();
        invalid.signed_volume *= 1.00001;
        assert_eq!(
            validate_candidate(&reference, &invalid),
            Err(Rejection::Volume)
        );
        invalid = reference.clone();
        invalid.area *= 1.00001;
        assert_eq!(
            validate_candidate(&reference, &invalid),
            Err(Rejection::Area)
        );
        invalid = reference.clone();
        invalid.bounds.as_mut().unwrap().min[0] -= 1e-8;
        assert_eq!(
            validate_candidate(&reference, &invalid),
            Err(Rejection::Bounds)
        );

        let mut candidate = tetrahedron(1.0, false);
        candidate
            .replace_faces(vec![[0, 1, 2], [0, 1, 3], [0, 1, 3], [1, 2, 3]])
            .unwrap();
        let metrics = inspect(&mut candidate);
        assert!(metrics.defects.boundary_edges > 0);
        assert!(metrics.defects.non_manifold_edges > 0);
        assert!(metrics.defects.orientation_edges > 0);
        assert_eq!(metrics.defects.duplicate_faces, 1);
        if validate_candidate(&reference, &metrics).is_ok() {
            original = candidate;
        }
        assert_eq!(inspect(&mut original), reference);
    }
}
