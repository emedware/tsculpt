//! Internal solid boolean reduction with conservative separation shortcuts.

use std::collections::HashMap;

use crate::bsp;
use crate::indexed_mesh::{IndexedMesh, MeshError};
use crate::mesh_repair;
use crate::mesh_validation::Bounds;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Operation {
    Union,
    Intersect,
    Subtract,
}

impl Operation {
    /// WASM and diagnostics code: 0 union, 1 intersect, 2 subtract.
    pub fn from_code(code: u32) -> Option<Self> {
        match code {
            0 => Some(Self::Union),
            1 => Some(Self::Intersect),
            2 => Some(Self::Subtract),
            _ => None,
        }
    }

    pub fn code(self) -> u32 {
        match self {
            Self::Union => 0,
            Self::Intersect => 1,
            Self::Subtract => 2,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Union => "union",
            Self::Intersect => "intersect",
            Self::Subtract => "subtract",
        }
    }
}

/// Unpack checked packed operand buffers into per-operand indexed meshes.
///
/// `positions` holds concatenated XYZ coordinates, `indices` holds triangle
/// triples indexing into `positions`, and `offsets` holds `operand_count + 1`
/// triangle boundaries: operand `i` owns triangles
/// `offsets[i]..offsets[i + 1]`. Each operand gets its own compacted vertex
/// list with rebased indices, so unreferenced coordinates are never carried
/// into a boolean, and every span and index is validated before indexing.
pub fn unpack_operands(
    positions: &[f32],
    indices: &[u32],
    offsets: &[u32],
) -> Result<Vec<IndexedMesh>, MeshError> {
    if positions.len() % 3 != 0 {
        return Err(MeshError::IncompleteVertex);
    }
    if indices.len() % 3 != 0 {
        return Err(MeshError::IncompleteFace);
    }
    let vertex_count = positions.len() / 3;
    let triangle_count = indices.len() / 3;
    if offsets.first() != Some(&0) {
        return Err(MeshError::InvalidOperandOffset { operand: 0 });
    }
    if let Some(operand) = offsets
        .iter()
        .position(|&offset| offset as usize > triangle_count)
    {
        return Err(MeshError::InvalidOperandOffset { operand });
    }
    if offsets.last() != Some(&(triangle_count as u32)) {
        return Err(MeshError::InvalidOperandOffset {
            operand: offsets.len().saturating_sub(1),
        });
    }
    let mut operands = Vec::with_capacity(offsets.len().saturating_sub(1));
    for (operand, bounds) in offsets.windows(2).enumerate() {
        let (start, end) = (bounds[0] as usize, bounds[1] as usize);
        if start > end {
            return Err(MeshError::InvalidOperandOffset { operand: operand + 1 });
        }
        let mut remap: HashMap<u32, u32> = HashMap::new();
        let mut local_positions: Vec<[f32; 3]> = Vec::new();
        let mut faces: Vec<[u32; 3]> = Vec::with_capacity(end - start);
        for triangle in start..end {
            let mut face = [0u32; 3];
            for (corner, slot) in face.iter_mut().enumerate() {
                let vertex = indices[triangle * 3 + corner];
                if vertex as usize >= vertex_count {
                    return Err(MeshError::InvalidIndex {
                        face: triangle,
                        vertex,
                    });
                }
                *slot = match remap.get(&vertex) {
                    Some(&local) => local,
                    None => {
                        let local = u32::try_from(local_positions.len())
                            .map_err(|_| MeshError::TooManyVertices)?;
                        let base = vertex as usize * 3;
                        local_positions.push([
                            positions[base],
                            positions[base + 1],
                            positions[base + 2],
                        ]);
                        remap.insert(vertex, local);
                        local
                    }
                };
            }
            faces.push(face);
        }
        operands.push(IndexedMesh::new(local_positions, faces)?);
    }
    Ok(operands)
}

pub struct Operand {
    mesh: IndexedMesh,
    bounds: Option<Bounds>,
}

impl Operand {
    pub fn new(mesh: IndexedMesh) -> Self {
        let mut points = mesh
            .faces()
            .iter()
            .flatten()
            .map(|&v| mesh.positions()[v as usize].map(f64::from));
        let bounds = points.next().map(|first| {
            let mut bounds = Bounds {
                min: first,
                max: first,
            };
            for p in points {
                for (axis, coordinate) in p.into_iter().enumerate() {
                    bounds.min[axis] = bounds.min[axis].min(coordinate);
                    bounds.max[axis] = bounds.max[axis].max(coordinate);
                }
            }
            bounds
        });
        Self { mesh, bounds }
    }

    pub fn into_mesh(self) -> IndexedMesh {
        self.mesh
    }
}

fn separated(a: Bounds, b: Bounds) -> bool {
    let margin = (a.diagonal().max(b.diagonal()) * 1e-6).max(1e-5);
    (0..3).any(|axis| a.min[axis] - b.max[axis] > margin || b.min[axis] - a.max[axis] > margin)
}

fn concatenate(a: IndexedMesh, b: IndexedMesh) -> Result<IndexedMesh, MeshError> {
    let (mut positions, mut faces) = a.into_parts();
    let (other_positions, other_faces) = b.into_parts();
    let total = positions
        .len()
        .checked_add(other_positions.len())
        .ok_or(MeshError::TooManyVertices)?;
    u32::try_from(total).map_err(|_| MeshError::TooManyVertices)?;
    let base = positions.len() as u32;
    positions.extend(other_positions);
    faces.extend(other_faces.into_iter().map(|f| f.map(|v| v + base)));
    IndexedMesh::new(positions, faces)
}

pub fn binary(
    a: Operand,
    b: Operand,
    operation: Operation,
    shortcuts: bool,
) -> Result<Operand, MeshError> {
    if shortcuts {
        match (a.bounds, b.bounds, operation) {
            (None, _, Operation::Union) => return Ok(b),
            (_, None, Operation::Union | Operation::Subtract) => return Ok(a),
            (None, _, Operation::Subtract | Operation::Intersect) => return Ok(a),
            (_, None, Operation::Intersect) => return Ok(b),
            (Some(ab), Some(bb), _) if separated(ab, bb) => {
                return match operation {
                    Operation::Union => concatenate(a.mesh, b.mesh).map(Operand::new),
                    Operation::Intersect => {
                        IndexedMesh::new(Vec::new(), Vec::new()).map(Operand::new)
                    }
                    Operation::Subtract => Ok(a),
                }
            }
            _ => {}
        }
    }
    let kernel = match operation {
        Operation::Union => bsp::csg_union,
        Operation::Intersect => bsp::csg_intersection,
        Operation::Subtract => bsp::csg_difference,
    };
    let (vertices, faces) = kernel(
        a.mesh.positions(),
        a.mesh.faces(),
        b.mesh.positions(),
        b.mesh.faces(),
    );
    IndexedMesh::new(vertices, faces).map(Operand::new)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Strategy {
    Sequential,
    Grouped,
    Balanced,
    Interacting,
    Intermediate,
}

impl Strategy {
    /// WASM and diagnostics code matching the declaration order above.
    pub fn from_code(code: u32) -> Option<Self> {
        match code {
            0 => Some(Self::Sequential),
            1 => Some(Self::Grouped),
            2 => Some(Self::Balanced),
            3 => Some(Self::Interacting),
            4 => Some(Self::Intermediate),
            _ => None,
        }
    }

    pub fn code(self) -> u32 {
        match self {
            Self::Sequential => 0,
            Self::Grouped => 1,
            Self::Balanced => 2,
            Self::Interacting => 3,
            Self::Intermediate => 4,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Sequential => "sequential",
            Self::Grouped => "grouped",
            Self::Balanced => "balanced",
            Self::Interacting => "interacting",
            Self::Intermediate => "intermediate",
        }
    }
}

#[derive(Default)]
pub struct ReductionStats {
    pub peak_triangles: usize,
    /// Subtrees silently dropped by the BSP depth cap while this reduction
    /// ran. Nonzero means a tree was truncated and the result may lose
    /// geometry; reported in diagnostics so it is never invisible.
    pub bsp_truncations: usize,
    pub step_triangles: Vec<usize>,
    /// Cumulative repair and simplification diagnostics of the cleanups run
    /// by this reduction.
    pub repair: mesh_repair::RepairStats,
}

impl ReductionStats {
    fn record(&mut self, mesh: &IndexedMesh) {
        let triangles = mesh.faces().len();
        self.peak_triangles = self.peak_triangles.max(triangles);
        self.step_triangles.push(triangles);
    }
}

fn group_separated(operands: Vec<Operand>) -> Result<Vec<Operand>, MeshError> {
    let mut groups = Vec::new();
    let mut members = Vec::new();
    let mut current: Option<Operand> = None;
    for operand in operands {
        let Some(bounds) = operand.bounds else {
            continue;
        };
        current = match current.take() {
            Some(group) if members.iter().all(|&b| separated(b, bounds)) => {
                members.push(bounds);
                Some(Operand::new(concatenate(group.mesh, operand.mesh)?))
            }
            previous => {
                groups.extend(previous);
                members.clear();
                members.push(bounds);
                Some(operand)
            }
        };
    }
    groups.extend(current);
    Ok(groups)
}

fn balanced(
    mut operands: Vec<Operand>,
    operation: Operation,
    stats: &mut ReductionStats,
) -> Result<Operand, MeshError> {
    if operands.len() == 1 {
        return Ok(operands.pop().unwrap());
    }
    let right = operands.split_off(operands.len() / 2);
    let a = balanced(operands, operation, stats)?;
    let b = balanced(right, operation, stats)?;
    let result = binary(a, b, operation, true)?;
    stats.record(&result.mesh);
    Ok(result)
}

fn components(operand: &mut Operand) -> Result<Vec<Operand>, MeshError> {
    let (positions, faces) = (
        operand.mesh.positions().to_vec(),
        operand.mesh.faces().to_vec(),
    );
    let topology = operand.mesh.topology();
    let mut remaining = vec![true; faces.len()];
    let mut pieces = Vec::new();
    let mut stack = Vec::new();
    for start in 0..faces.len() {
        if !remaining[start] {
            continue;
        }
        remaining[start] = false;
        stack.push(start);
        let mut vertices = Vec::new();
        let mut triangles = Vec::new();
        let mut indices = std::collections::HashMap::new();
        while let Some(face) = stack.pop() {
            triangles.push(faces[face].map(|v| {
                *indices.entry(v).or_insert_with(|| {
                    let index = vertices.len() as u32;
                    vertices.push(positions[v as usize]);
                    index
                })
            }));
            for side in 0..3 {
                for neighbour in topology.face_neighbours(face, side) {
                    if remaining[neighbour] {
                        remaining[neighbour] = false;
                        stack.push(neighbour);
                    }
                }
            }
        }
        pieces.push(Operand::new(IndexedMesh::new(vertices, triangles)?));
    }
    Ok(pieces)
}

fn interacting(
    mut a: Operand,
    b: Operand,
    stats: &mut ReductionStats,
) -> Result<Operand, MeshError> {
    let Some(b_bounds) = b.bounds else {
        return Ok(a);
    };
    let components = components(&mut a)?;
    let safe = components.len() > 1
        && components.iter().enumerate().all(|(i, part)| {
            components[..i]
                .iter()
                .all(|other| separated(part.bounds.unwrap(), other.bounds.unwrap()))
        });
    if !safe {
        let result = binary(a, b, Operation::Union, true)?;
        stats.record(&result.mesh);
        return Ok(result);
    }
    let (mut active, mut untouched): (Vec<_>, Vec<_>) = components
        .into_iter()
        .partition(|part| !separated(part.bounds.unwrap(), b_bounds));
    let mut result = b;
    if let Some(first) = active.pop() {
        let mut joined = first.mesh;
        for piece in active {
            joined = concatenate(joined, piece.mesh)?;
        }
        result = binary(Operand::new(joined), result, Operation::Union, true)?;
        stats.record(&result.mesh);
    }
    for piece in untouched.drain(..) {
        result = Operand::new(concatenate(result.mesh, piece.mesh)?);
    }
    stats.record(&result.mesh);
    Ok(result)
}

/// Deterministic default strategy selected by the task 3.2 measurements
/// (openspec/reduction-benchmark.md).
///
/// Grouped is the only strategy that kept the eight-stud union small (1,634
/// cleaned triangles in 43 ms against 160,652 in 2.5 s for sequential BSP) and
/// it still produced the smallest complete brick. Grouping only folds proven
/// separated operands for union; intersection and subtraction keep
/// conservative sequential folding with the bounds shortcuts enabled.
pub const fn default_strategy() -> Strategy {
    Strategy::Grouped
}

pub fn reduce(
    operands: Vec<IndexedMesh>,
    operation: Operation,
    strategy: Strategy,
) -> Result<(Option<IndexedMesh>, ReductionStats), MeshError> {
    crate::bsp::reset_truncations();
    let mut outcome = reduce_inner(operands, operation, strategy)?;
    outcome.1.bsp_truncations = crate::bsp::take_truncations();
    Ok(outcome)
}

fn reduce_inner(
    operands: Vec<IndexedMesh>,
    operation: Operation,
    strategy: Strategy,
) -> Result<(Option<IndexedMesh>, ReductionStats), MeshError> {
    let mut stats = ReductionStats::default();
    let mut operands: Vec<_> = operands.into_iter().map(Operand::new).collect();
    if operands.len() <= 1 {
        return Ok((operands.pop().map(Operand::into_mesh), stats));
    }
    if strategy == Strategy::Grouped && operation == Operation::Union {
        operands = group_separated(operands)?;
    }
    let Some(result) = (if strategy == Strategy::Balanced && operation != Operation::Subtract {
        Some(balanced(operands, operation, &mut stats)?)
    } else {
        let mut iter = operands.into_iter();
        let mut accumulator = iter.next();
        for operand in iter {
            let a = accumulator.take().unwrap();
            let result = if strategy == Strategy::Interacting && operation == Operation::Union {
                interacting(a, operand, &mut stats)?
            } else {
                let result = binary(a, operand, operation, strategy != Strategy::Sequential)?;
                stats.record(&result.mesh);
                result
            };
            accumulator = Some(if strategy == Strategy::Intermediate {
                let (cleaned, repair) = mesh_repair::cleanup_with_stats(result.mesh);
                stats.repair.merge(&repair);
                Operand::new(cleaned)
            } else {
                result
            });
        }
        accumulator
    }) else {
        return Ok((Some(IndexedMesh::new(Vec::new(), Vec::new())?), stats));
    };
    let mesh = if strategy == Strategy::Intermediate {
        result.mesh
    } else {
        let (cleaned, repair) = mesh_repair::cleanup_with_stats(result.mesh);
        stats.repair.merge(&repair);
        cleaned
    };
    Ok((Some(mesh), stats))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh_validation::{inspect, validate_candidate};

    fn box_mesh(x: f32, y: f32, z: f32, size: f32) -> IndexedMesh {
        let positions = vec![
            [x, y, z],
            [x + size, y, z],
            [x + size, y + size, z],
            [x, y + size, z],
            [x, y, z + size],
            [x + size, y, z + size],
            [x + size, y + size, z + size],
            [x, y + size, z + size],
        ];
        IndexedMesh::new(
            positions,
            vec![
                [0, 2, 1],
                [0, 3, 2],
                [4, 5, 6],
                [4, 6, 7],
                [0, 1, 5],
                [0, 5, 4],
                [1, 2, 6],
                [1, 6, 5],
                [2, 3, 7],
                [2, 7, 6],
                [3, 0, 4],
                [3, 4, 7],
            ],
        )
        .unwrap()
    }

    #[test]
    fn compares_conservative_shortcuts_with_sequential_bsp() {
        for operation in [Operation::Union, Operation::Intersect, Operation::Subtract] {
            let base = || box_mesh(0.0, 0.0, 0.0, 1.0);
            let separated_components = || {
                concatenate(box_mesh(-2.0, 0.0, 0.0, 1.0), box_mesh(3.0, 0.0, 0.0, 1.0)).unwrap()
            };
            let cases: [(&str, fn() -> IndexedMesh); 7] = [
                ("disjoint", || box_mesh(2.0, 0.0, 0.0, 1.0)),
                ("touching", || box_mesh(1.0, 0.0, 0.0, 1.0)),
                ("near touching", || box_mesh(1.000001, 0.0, 0.0, 1.0)),
                ("overlapping", || box_mesh(0.6, 0.2, 0.2, 1.0)),
                ("nested", || box_mesh(0.25, 0.25, 0.25, 0.5)),
                ("empty", || {
                    IndexedMesh::new(Vec::new(), Vec::new()).unwrap()
                }),
                ("disconnected", separated_components),
            ];
            for (name, operand) in cases {
                let mut reference = binary(
                    Operand::new(base()),
                    Operand::new(operand()),
                    operation,
                    false,
                )
                .unwrap()
                .into_mesh();
                let mut result = binary(
                    Operand::new(base()),
                    Operand::new(operand()),
                    operation,
                    true,
                )
                .unwrap()
                .into_mesh();
                assert_eq!(
                    validate_candidate(&inspect(&mut reference), &inspect(&mut result)),
                    Ok(()),
                    "{operation:?} {name}"
                );
            }
        }
        let base = || box_mesh(0.0, 0.0, 0.0, 1.0);
        let b = |gap: f32| {
            Operand::new(box_mesh(1.0 + gap, 0.0, 0.0, 1.0))
                .bounds
                .unwrap()
        };
        let a = Operand::new(base()).bounds.unwrap();
        assert!(!separated(a, b(0.0)));
        assert!(!separated(a, b(0.000001)));
        assert!(separated(a, b(0.1)));
    }

    fn pack(meshes: &[IndexedMesh]) -> (Vec<f32>, Vec<u32>, Vec<u32>) {
        let mut positions = Vec::new();
        let mut indices = Vec::new();
        let mut offsets = vec![0u32];
        for mesh in meshes {
            let base = (positions.len() / 3) as u32;
            positions.extend(mesh.positions().iter().flat_map(|p| p.iter().copied()));
            indices.extend(
                mesh.faces()
                    .iter()
                    .flatten()
                    .map(|&vertex| vertex + base),
            );
            offsets.push((indices.len() / 3) as u32);
        }
        (positions, indices, offsets)
    }

    #[test]
    fn unpacks_packed_operand_ranges_with_checked_spans() {
        let (positions, indices, offsets) = pack(&[
            box_mesh(0.0, 0.0, 0.0, 1.0),
            box_mesh(2.0, 0.0, 0.0, 1.0),
        ]);
        let operands = unpack_operands(&positions, &indices, &offsets).unwrap();
        assert_eq!(operands.len(), 2);
        let sorted = |mesh: &IndexedMesh| {
            let mut points = mesh.positions().to_vec();
            points.sort_unstable_by(|a, b| a.partial_cmp(b).unwrap());
            points
        };
        assert_eq!(
            sorted(&operands[0]),
            sorted(&box_mesh(0.0, 0.0, 0.0, 1.0))
        );
        assert_eq!(
            sorted(&operands[1]),
            sorted(&box_mesh(2.0, 0.0, 0.0, 1.0))
        );
        assert_eq!(operands[0].faces().len(), 12);
        assert_eq!(operands[1].faces().len(), 12);

        // Unreferenced coordinates are dropped from the operand, not carried.
        let mut padded = positions.clone();
        padded.extend_from_slice(&[99.0, 99.0, 99.0]);
        let operands = unpack_operands(&padded, &indices, &offsets).unwrap();
        assert_eq!(operands[0].positions().len(), 8);

        // An empty operand range is retained as an empty mesh.
        let (single_positions, single_indices, _) = pack(&[box_mesh(0.0, 0.0, 0.0, 1.0)]);
        let operands = unpack_operands(&single_positions, &single_indices, &[0, 0, 12]).unwrap();
        assert!(operands[0].faces().is_empty());
        assert_eq!(operands[1].faces().len(), 12);

        assert!(matches!(
            unpack_operands(&[0.0], &indices, &offsets),
            Err(MeshError::IncompleteVertex)
        ));
        assert!(matches!(
            unpack_operands(&positions, &[0], &offsets),
            Err(MeshError::IncompleteFace)
        ));
        assert!(matches!(
            unpack_operands(&positions, &indices, &[1, 24]),
            Err(MeshError::InvalidOperandOffset { operand: 0 })
        ));
        assert!(matches!(
            unpack_operands(&positions, &indices, &[0, 25]),
            Err(MeshError::InvalidOperandOffset { operand: 1 })
        ));
        assert!(matches!(
            unpack_operands(&positions, &indices, &[0, 12]),
            Err(MeshError::InvalidOperandOffset { operand: 1 })
        ));
        assert!(matches!(
            unpack_operands(&positions, &indices, &[0, 12, 6]),
            Err(MeshError::InvalidOperandOffset { operand: 2 })
        ));
        let mut out_of_range = indices.clone();
        out_of_range[3 * 13] = u32::MAX;
        assert!(matches!(
            unpack_operands(&positions, &out_of_range, &offsets),
            Err(MeshError::InvalidIndex {
                face: 13,
                vertex: u32::MAX
            })
        ));
        // Vertex 0 of the second operand reports its local index after rebasing.
        let mut non_finite = positions.clone();
        non_finite[3 * 8] = f32::NAN;
        assert!(matches!(
            unpack_operands(&non_finite, &indices, &offsets),
            Err(MeshError::NonFiniteVertex { vertex: 0 })
        ));
    }

    #[test]
    fn strategies_agree_with_sequential_folding_on_mixed_solids() {
        let operands = || {
            vec![
                box_mesh(0.0, 0.0, 0.0, 1.0),
                box_mesh(2.0, 0.0, 0.0, 1.0),
                box_mesh(0.5, 0.25, 0.25, 0.75),
                box_mesh(0.25, 0.25, 0.25, 0.25),
                box_mesh(1.0, 0.0, 0.0, 1.0),
            ]
        };
        for operation in [Operation::Union, Operation::Intersect, Operation::Subtract] {
            let (reference, _) =
                reduce(operands(), operation, Strategy::Sequential).unwrap();
            let mut reference = reference.unwrap();
            let reference_metrics = inspect(&mut reference);
            for strategy in [
                Strategy::Grouped,
                Strategy::Balanced,
                Strategy::Interacting,
                Strategy::Intermediate,
            ] {
                let (candidate, stats) = reduce(operands(), operation, strategy).unwrap();
                let mut candidate = candidate.unwrap();
                let metrics = inspect(&mut candidate);
                assert_eq!(
                    validate_candidate(&reference_metrics, &metrics),
                    Ok(()),
                    "{operation:?} {strategy:?} steps {:?}",
                    stats.step_triangles
                );
                assert!(!stats.step_triangles.is_empty());
                assert!(stats.peak_triangles >= candidate.faces().len());
            }
        }
    }

    #[test]
    fn strategy_codes_round_trip() {
        for operation in [Operation::Union, Operation::Intersect, Operation::Subtract] {
            assert_eq!(Operation::from_code(operation.code()), Some(operation));
        }
        for strategy in [
            Strategy::Sequential,
            Strategy::Grouped,
            Strategy::Balanced,
            Strategy::Interacting,
            Strategy::Intermediate,
        ] {
            assert_eq!(Strategy::from_code(strategy.code()), Some(strategy));
        }
        assert_eq!(Operation::from_code(3), None);
        assert_eq!(Strategy::from_code(5), None);
    }

    fn brick_fixture() -> Vec<IndexedMesh> {
        let bytes = include_bytes!("../fixtures/standard-brick-operands.bin");
        let u32_at = |offset: usize| -> u32 {
            u32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap())
        };
        let operand_count = u32_at(0) as usize;
        let coordinate_count = u32_at(4) as usize;
        let index_count = u32_at(8) as usize;
        let mut offset = 12;
        let positions: Vec<f32> = (0..coordinate_count)
            .map(|i| {
                f32::from_le_bytes(bytes[offset + 4 * i..offset + 4 * i + 4].try_into().unwrap())
            })
            .collect();
        offset += 4 * coordinate_count;
        let indices: Vec<u32> = (0..index_count)
            .map(|i| {
                u32::from_le_bytes(bytes[offset + 4 * i..offset + 4 * i + 4].try_into().unwrap())
            })
            .collect();
        offset += 4 * index_count;
        let offsets: Vec<u32> = (0..=operand_count)
            .map(|i| {
                u32::from_le_bytes(bytes[offset + 4 * i..offset + 4 * i + 4].try_into().unwrap())
            })
            .collect();
        unpack_operands(&positions, &indices, &offsets).unwrap()
    }

    fn polygon_area(radius: f64) -> f64 {
        24.0 * radius * radius * (2.0 * std::f64::consts::PI / 48.0).sin()
    }

    fn polygon_perimeter(radius: f64) -> f64 {
        96.0 * radius * (std::f64::consts::PI / 48.0).sin()
    }

    fn check_reference(
        metrics: &crate::mesh_validation::Metrics,
        volume: f64,
        area: f64,
        min: [f64; 3],
        max: [f64; 3],
        label: &str,
    ) {
        use crate::mesh_validation::Defects;
        assert_eq!(metrics.defects, Defects::default(), "{label}: defects");
        assert!(
            (metrics.signed_volume - volume).abs() <= volume * 1e-6,
            "{label}: signed volume {} vs {volume}",
            metrics.signed_volume
        );
        assert!(
            (metrics.area - area).abs() <= area * 1e-5,
            "{label}: area {} vs {area}",
            metrics.area
        );
        let bounds = metrics.bounds.expect("{label}: bounds");
        let diagonal = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
        let diagonal = (diagonal[0] * diagonal[0]
            + diagonal[1] * diagonal[1]
            + diagonal[2] * diagonal[2])
            .sqrt();
        let tolerance = diagonal.max(1.0) * f64::from(f32::EPSILON);
        for axis in 0..3 {
            assert!(
                (bounds.min[axis] - min[axis]).abs() <= tolerance,
                "{label}: bounds min[{axis}] {} vs {}",
                bounds.min[axis],
                min[axis]
            );
            assert!(
                (bounds.max[axis] - max[axis]).abs() <= tolerance,
                "{label}: bounds max[{axis}] {} vs {}",
                bounds.max[axis],
                max[axis]
            );
        }
    }

    /// The example brick graph from `standardBrickOperands()` (packed fixture):
    /// studs union, cavity subtraction, three ring subtractions and the final
    /// union, all with the selected default strategy.
    #[test]
    fn grouped_brick_reduction_matches_reference_geometry() {
        let mut operands = brick_fixture().into_iter();
        let body = operands.next().unwrap();
        let studs: Vec<_> = operands.by_ref().take(8).collect();
        let cavity = operands.next().unwrap();
        let ring_pairs: Vec<_> = (0..3)
            .map(|_| (operands.next().unwrap(), operands.next().unwrap()))
            .collect();

        let mut stud_operands = vec![body];
        stud_operands.extend(studs);
        let (mut studs_mesh, studs_stats) =
            reduce(stud_operands, Operation::Union, default_strategy()).unwrap();
        let mut studs_mesh = studs_mesh.unwrap();
        let studs_metrics = inspect(&mut studs_mesh);
        let stud_area = polygon_area(2.4);
        let stud_wall = polygon_perimeter(2.4) * 1.8;
        check_reference(
            &studs_metrics,
            31.8 * 15.8 * 9.6 + 8.0 * stud_area * 1.8,
            2.0 * (31.8 * 15.8 + 31.8 * 9.6 + 15.8 * 9.6) + 8.0 * stud_wall,
            [-15.9, -7.9, 0.0],
            [15.9, 7.9, 11.4],
            "studs union",
        );
        assert_eq!(studs_mesh.faces().len(), 1634, "studs union triangle count");
        assert!(studs_stats.repair.simplified_faces > 0);
        assert_eq!(studs_stats.bsp_truncations, 0, "no BSP subtree dropped");

        let hollow_operands = vec![studs_mesh, cavity];
        let (mut hollow_mesh, hollow_stats) =
            reduce(hollow_operands, Operation::Subtract, default_strategy()).unwrap();
        let mut hollow_mesh = hollow_mesh.unwrap();
        let hollow_metrics = inspect(&mut hollow_mesh);
        let cavity_volume = (31.8 - 2.4) * (15.8 - 2.4) * 8.6;
        let cavity_wall = 2.0 * (31.8 - 2.4 + 15.8 - 2.4) * 8.6;
        check_reference(
            &hollow_metrics,
            31.8 * 15.8 * 9.6 + 8.0 * stud_area * 1.8 - cavity_volume,
            2.0 * (31.8 * 15.8 + 31.8 * 9.6 + 15.8 * 9.6) + 8.0 * stud_wall + cavity_wall,
            [-15.9, -7.9, 0.0],
            [15.9, 7.9, 11.4],
            "cavity subtraction",
        );
        assert_eq!(hollow_mesh.faces().len(), 1636, "hollow triangle count");
        assert_eq!(hollow_stats.repair.rejections.len(), 0);

        let mut rings = Vec::new();
        for (index, (outer, inner)) in ring_pairs.into_iter().enumerate() {
            let (mut ring, _) =
                reduce(vec![outer, inner], Operation::Subtract, default_strategy()).unwrap();
            let mut ring = ring.unwrap();
            let metrics = inspect(&mut ring);
            let annulus = polygon_area(3.255) - polygon_area(2.13);
            let walls = (polygon_perimeter(3.255) + polygon_perimeter(2.13)) * 6.5 + 2.0 * annulus;
            check_reference(
                &metrics,
                annulus * 6.5,
                walls,
                [[-8.0, 0.0, 8.0][index] - 3.255, -3.255, 2.6],
                [[-8.0, 0.0, 8.0][index] + 3.255, 3.255, 9.1],
                "ring subtraction",
            );
            assert_eq!(ring.faces().len(), 384, "ring triangle count");
            rings.push(ring);
        }

        let mut brick_operands = vec![hollow_mesh];
        brick_operands.extend(rings);
        let (mut brick, brick_stats) =
            reduce(brick_operands, Operation::Union, default_strategy()).unwrap();
        let mut brick = brick.unwrap();
        let brick_metrics = inspect(&mut brick);
        let annulus = polygon_area(3.255) - polygon_area(2.13);
        let ring_walls = (polygon_perimeter(3.255) + polygon_perimeter(2.13)) * 6.0;
        check_reference(
            &brick_metrics,
            31.8 * 15.8 * 9.6 + 8.0 * stud_area * 1.8 - cavity_volume + 3.0 * annulus * 6.0,
            2.0 * (31.8 * 15.8 + 31.8 * 9.6 + 15.8 * 9.6)
                + 8.0 * stud_wall
                + cavity_wall
                + 3.0 * ring_walls,
            [-15.9, -7.9, 0.0],
            [15.9, 7.9, 11.4],
            "brick union",
        );
        // Exact counts are asserted by the WASM benchmark test on this same
        // fixture; both paths must agree.
        assert_eq!(brick.faces().len(), 2836, "brick triangle count");
        assert!(
            brick_stats.repair.simplified_faces > 0 && brick_stats.repair.removed_duplicate_faces > 0,
            "repair statistics: {:?}",
            brick_stats.repair
        );
    }

    #[test]
    fn default_strategy_is_the_measured_grouped_folding() {
        assert_eq!(default_strategy(), Strategy::Grouped);
        let operands = || {
            vec![
                box_mesh(0.0, 0.0, 0.0, 1.0),
                box_mesh(4.0, 0.0, 0.0, 1.0),
                box_mesh(8.0, 0.0, 0.0, 1.0),
            ]
        };
        let (selected, selected_stats) = reduce(operands(), Operation::Union, default_strategy())
            .unwrap();
        let (grouped, grouped_stats) = reduce(operands(), Operation::Union, Strategy::Grouped)
            .unwrap();
        assert_eq!(selected_stats.step_triangles, grouped_stats.step_triangles);
        let mut selected = selected.unwrap();
        let mut grouped = grouped.unwrap();
        assert_eq!(
            validate_candidate(&inspect(&mut selected), &inspect(&mut grouped)),
            Ok(())
        );
        // Separated operands fold into one concatenation: no boolean runs.
        assert!(grouped_stats.step_triangles.is_empty());
    }
}
