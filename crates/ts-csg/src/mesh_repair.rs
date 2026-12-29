//! Guarded repair stages before planar simplification.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use crate::coplanar;
use crate::indexed_mesh::{IndexedMesh, Topology};
use crate::mesh_validation::{cross, dot, inspect, length, subtract, Defects, Metrics, Rejection};

/// Cumulative account of one cleanup: accepted repairs per stage and the
/// reasons a guarded candidate was rejected.
#[derive(Clone, Debug, Default)]
pub struct RepairStats {
    pub passes: usize,
    pub dropped_faces: usize,
    pub welded_vertices: usize,
    pub split_faces: usize,
    pub removed_duplicate_faces: usize,
    pub removed_incident_faces: usize,
    pub collapsed_slivers: usize,
    pub flipped_faces: usize,
    pub simplified_faces: usize,
    /// `(stage, reason)` rejection pairs, bounded to keep diagnostics compact.
    pub rejections: Vec<(&'static str, Rejection)>,
}

impl RepairStats {
    fn reject(&mut self, stage: &'static str, rejection: Rejection) {
        if self.rejections.len() < 32 {
            self.rejections.push((stage, rejection));
        }
    }

    pub(crate) fn merge(&mut self, other: &RepairStats) {
        self.passes += other.passes;
        self.dropped_faces += other.dropped_faces;
        self.welded_vertices += other.welded_vertices;
        self.split_faces += other.split_faces;
        self.removed_duplicate_faces += other.removed_duplicate_faces;
        self.removed_incident_faces += other.removed_incident_faces;
        self.collapsed_slivers += other.collapsed_slivers;
        self.flipped_faces += other.flipped_faces;
        self.simplified_faces += other.simplified_faces;
        for &(stage, rejection) in &other.rejections {
            self.reject(stage, rejection);
        }
    }
}

fn bad_total(defects: Defects) -> usize {
    defects.boundary_edges + defects.non_manifold_edges + defects.orientation_edges
}

fn find(parent: &mut [u32], vertex: u32) -> u32 {
    let mut root = vertex;
    while parent[root as usize] != root {
        root = parent[root as usize];
    }
    let mut current = vertex;
    while parent[current as usize] != root {
        let next = parent[current as usize];
        parent[current as usize] = root;
        current = next;
    }
    root
}

fn canonical_vertices(mesh: &IndexedMesh) -> Vec<u32> {
    let mut representatives = HashMap::new();
    mesh.positions()
        .iter()
        .enumerate()
        .map(|(index, p)| {
            let key = p.map(|x| if x == 0.0 { 0 } else { x.to_bits() });
            *representatives.entry(key).or_insert(index as u32)
        })
        .collect()
}

/// Exact-coordinate welding and removal of zero-area faces. The covered
/// surface is unchanged; repeated faces are left to the guarded stage that
/// can choose between dropping a repeated sheet and keeping its first copy.
fn normalize(mesh: &IndexedMesh) -> Option<(IndexedMesh, usize)> {
    let representatives = canonical_vertices(mesh);
    let mut dropped = 0usize;
    let mut changed = false;
    let faces: Vec<[u32; 3]> = mesh
        .faces()
        .iter()
        .filter_map(|f| {
            let face = f.map(|v| representatives[v as usize]);
            if face != *f {
                changed = true;
            }
            let [a, b, c] = face.map(|v| mesh.positions()[v as usize].map(f64::from));
            if cross(subtract(b, a), subtract(c, a)) == [0.0; 3] {
                dropped += 1;
                None
            } else {
                Some(face)
            }
        })
        .collect();
    if !changed && dropped == 0 {
        return None;
    }
    IndexedMesh::new(mesh.positions().to_vec(), faces)
        .ok()
        .map(|candidate| (candidate, dropped))
}

/// Guard for repair stages: no defect category may worsen, components and
/// orientation signs must match, bounds must stay within the design tolerance
/// and signed volume within the repair tolerance (1e-4 relative: dropping a
/// repeated sheet legitimately removes its spurious volume term).
fn validate_repair(reference: &Metrics, candidate: &Metrics) -> Result<(), Rejection> {
    if !candidate.defects.no_worse_than(reference.defects) {
        return Err(Rejection::Topology);
    }
    validate_repair_geometry(reference, candidate)
}

/// Geometry half of [`validate_repair`]: components, orientation signs,
/// bounds and signed volume. Splitting may trade one defect category for
/// another (see [`split_stage`]), so it checks the geometry separately from
/// the per-category defect rule.
fn validate_repair_geometry(reference: &Metrics, candidate: &Metrics) -> Result<(), Rejection> {
    // Zero-volume components are isolated degenerate flaps, not solids:
    // dropping one leaves the solid unchanged, so only components with
    // nonzero volume must survive with matching signs.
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
    if candidate_volumes.len() != reference_volumes.len() {
        return Err(Rejection::Topology);
    }
    // Welding snaps vertices to an existing representative within the seam
    // tolerance (up to 1e-3 of the diagonal), so bounds may move by that much;
    // bounds are otherwise preserved, and the volume check guards the solid.
    let diagonal = match (reference.bounds, candidate.bounds) {
        (Some(a), Some(b)) if a.within(b, a.diagonal().max(1.0) * 1e-3) => a.diagonal(),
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
    let tolerance =
        (reference.signed_volume.abs() * 1e-4).max(diagonal * diagonal * diagonal * 1e-12);
    if (candidate.signed_volume - reference.signed_volume).abs() > tolerance {
        return Err(Rejection::Volume);
    }
    Ok(())
}

fn faces_without(mesh: &IndexedMesh, removed: &BTreeSet<usize>) -> Option<IndexedMesh> {
    let faces: Vec<[u32; 3]> = mesh
        .faces()
        .iter()
        .enumerate()
        .filter(|(index, _)| !removed.contains(index))
        .map(|(_, f)| *f)
        .collect();
    IndexedMesh::new(mesh.positions().to_vec(), faces).ok()
}

/// Accept a guarded candidate: it is polished first (duplicate faces,
/// orientation, boundary-chord splitting, incident faces, slivers) and then
/// judged against the accepted reference. No defect category may worsen, the
/// bad-edge total must strictly drop, the face count may not collapse, and
/// volume, bounds and components must survive the repair tolerance.
fn commit(
    mesh: &mut IndexedMesh,
    metrics: &mut Metrics,
    stage: &'static str,
    stats: &mut RepairStats,
    candidate: IndexedMesh,
    tolerance: f64,
) -> bool {
    let (candidate, polish_stats) = polish(candidate, tolerance);
    let mut candidate = candidate;
    let next = inspect(&mut candidate);
    if bad_total(next.defects) >= bad_total(metrics.defects) {
        return false;
    }
    if candidate.faces().len() * 10 < mesh.faces().len() * 9 {
        return false;
    }
    match validate_repair(metrics, &next) {
        Ok(()) => {
            *mesh = candidate;
            *metrics = next;
            stats.merge(&polish_stats);
            true
        }
        Err(rejection) => {
            stats.reject(stage, rejection);
            false
        }
    }
}

/// Local guarded passes applied to a candidate before it is judged: exact
/// welding and degenerate drop, duplicate-face removal, orientation
/// propagation, boundary-chord splitting, incident-face removal and sliver
/// collapse. Every pass is guarded against the candidate itself, so a
/// rejected outer candidate never leaves partial damage.
fn polish(mut mesh: IndexedMesh, tolerance: f64) -> (IndexedMesh, RepairStats) {
    let mut stats = RepairStats::default();
    if let Some((normalized, dropped)) = normalize(&mesh) {
        mesh = normalized;
        stats.dropped_faces += dropped;
    }
    stats.removed_duplicate_faces += remove_duplicate_faces(&mut mesh);
    stats.flipped_faces += repair_orientation_local(&mut mesh);
    if tolerance > 0.0 {
        stats.split_faces += split_junctions_local(&mut mesh, tolerance);
    }
    stats.removed_duplicate_faces += remove_duplicate_faces(&mut mesh);
    stats.removed_incident_faces += remove_incident_faces(&mut mesh);
    (mesh, stats)
}

/// Per-edge defect category used to score candidate face removals without
/// rebuilding the whole topology for every candidate.
#[derive(Clone, Copy, PartialEq, Eq)]
enum EdgeKind {
    Ok,
    Boundary,
    NonManifold,
    Orientation,
}

fn kind_slot(kind: EdgeKind) -> Option<usize> {
    match kind {
        EdgeKind::Ok => None,
        EdgeKind::Boundary => Some(0),
        EdgeKind::NonManifold => Some(1),
        EdgeKind::Orientation => Some(2),
    }
}

fn edge_kind(mut sides: impl Iterator<Item = (u32, u32)>) -> EdgeKind {
    let Some(first) = sides.next() else {
        return EdgeKind::Ok;
    };
    let Some(second) = sides.next() else {
        return EdgeKind::Boundary;
    };
    if sides.next().is_some() {
        return EdgeKind::NonManifold;
    }
    if first.0 == second.0 {
        EdgeKind::Orientation
    } else {
        EdgeKind::Ok
    }
}

/// Bad-edge improvement of removing `removed` faces, scored from the current
/// edge incidences. Returns `None` when any defect category would worsen.
fn removal_gain(
    topology: &Topology,
    face_edges: &[[usize; 3]],
    removed: &BTreeSet<usize>,
) -> Option<usize> {
    let mut affected: Vec<usize> = Vec::new();
    for &face in removed {
        for &edge in &face_edges[face] {
            if !affected.contains(&edge) {
                affected.push(edge);
            }
        }
    }
    let mut deltas = [0i64; 3];
    for edge in affected {
        let incidences = topology.incidences(&topology.edges()[edge]);
        let before = edge_kind(incidences.iter().map(|i| (i.from, i.to)));
        let after = edge_kind(
            incidences
                .iter()
                .filter(|i| !removed.contains(&i.face))
                .map(|i| (i.from, i.to)),
        );
        if before != after {
            if let Some(slot) = kind_slot(before) {
                deltas[slot] -= 1;
            }
            if let Some(slot) = kind_slot(after) {
                deltas[slot] += 1;
            }
        }
    }
    if deltas.iter().any(|&delta| delta > 0) {
        return None;
    }
    let gain: i64 = deltas.iter().map(|&delta| -delta).sum();
    (gain > 0).then_some(gain as usize)
}

/// Repeated-face removal local loop: keep the first copy or drop every copy
/// of each duplicate group, scoring candidates from the current edge
/// incidences and validating only the best candidates. Returns faces removed.
fn remove_duplicate_faces(mesh: &mut IndexedMesh) -> usize {
    let mut removed_total = 0usize;
    for _ in 0..32 {
        let face_count = mesh.faces().len();
        let mut groups: BTreeMap<[u32; 3], Vec<usize>> = BTreeMap::new();
        for (face, f) in mesh.faces().iter().enumerate() {
            let mut key = *f;
            key.sort_unstable();
            groups.entry(key).or_default().push(face);
        }
        let mut candidates: Vec<(usize, BTreeSet<usize>)> = Vec::new();
        {
            let topology = mesh.topology();
            let mut face_edges = vec![[usize::MAX; 3]; face_count];
            let mut non_manifold = vec![false; face_count];
            for (edge_index, edge) in topology.edges().iter().enumerate() {
                let incidences = topology.incidences(edge);
                let non_manifold_edge = incidences.len() > 2;
                for incidence in incidences {
                    face_edges[incidence.face][incidence.side] = edge_index;
                    if non_manifold_edge {
                        non_manifold[incidence.face] = true;
                    }
                }
            }
            for group in groups.values() {
                if group.len() < 2 || !group.iter().any(|&face| non_manifold[face]) {
                    continue;
                }
                for variant in [group[1..].to_vec(), group.clone()] {
                    let removed: BTreeSet<usize> = variant.into_iter().collect();
                    if let Some(gain) = removal_gain(&topology, &face_edges, &removed) {
                        candidates.push((gain, removed));
                    }
                }
            }
        }
        if candidates.is_empty() {
            break;
        }
        candidates.sort_by(|a, b| {
            b.0.cmp(&a.0)
                .then(a.1.len().cmp(&b.1.len()))
                .then(a.1.iter().next().cmp(&b.1.iter().next()))
        });
        let metrics = inspect(mesh);
        let mut applied = false;
        for (_, removed) in candidates {
            let Some(mut candidate) = faces_without(mesh, &removed) else {
                continue;
            };
            let next = inspect(&mut candidate);
            if !next.defects.no_worse_than(metrics.defects)
                || bad_total(next.defects) >= bad_total(metrics.defects)
            {
                continue;
            }
            if validate_repair(&metrics, &next).is_err() {
                continue;
            }
            *mesh = candidate;
            removed_total += removed.len();
            applied = true;
            break;
        }
        if !applied {
            break;
        }
    }
    removed_total
}

/// Greedy removal of faces incident to non-manifold edges: score each face by
/// the bad-edge improvement of dropping it, then validate the best candidates.
fn remove_incident_faces(mesh: &mut IndexedMesh) -> usize {
    let mut removed_total = 0usize;
    for _ in 0..16 {
        let face_count = mesh.faces().len();
        let mut candidates: Vec<(usize, usize)> = Vec::new();
        {
            let topology = mesh.topology();
            let mut face_edges = vec![[usize::MAX; 3]; face_count];
            let mut incident = Vec::new();
            let mut seen = vec![false; face_count];
            for (edge_index, edge) in topology.edges().iter().enumerate() {
                let incidences = topology.incidences(edge);
                let non_manifold_edge = incidences.len() > 2;
                for incidence in incidences {
                    face_edges[incidence.face][incidence.side] = edge_index;
                    if non_manifold_edge && !seen[incidence.face] {
                        seen[incidence.face] = true;
                        incident.push(incidence.face);
                    }
                }
            }
            for &face in &incident {
                let removed: BTreeSet<usize> = [face].into_iter().collect();
                if let Some(gain) = removal_gain(&topology, &face_edges, &removed) {
                    candidates.push((gain, face));
                }
            }
        }
        if candidates.is_empty() {
            break;
        }
        candidates.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
        let metrics = inspect(mesh);
        let mut applied = false;
        for (_, face) in candidates {
            let removed: BTreeSet<usize> = [face].into_iter().collect();
            let Some(mut candidate) = faces_without(mesh, &removed) else {
                continue;
            };
            if candidate.faces().len() * 10 < face_count * 9 {
                continue;
            }
            let next = inspect(&mut candidate);
            if !next.defects.no_worse_than(metrics.defects)
                || bad_total(next.defects) >= bad_total(metrics.defects)
            {
                continue;
            }
            if validate_repair(&metrics, &next).is_err() {
                continue;
            }
            *mesh = candidate;
            removed_total += 1;
            applied = true;
            break;
        }
        if !applied {
            break;
        }
    }
    removed_total
}

/// Split boundary chords at lying vertices, guarded relative to the mesh's
/// own current metrics. Returns faces added.
fn split_junctions_local(mesh: &mut IndexedMesh, tolerance: f64) -> usize {
    let mut metrics = inspect(mesh);
    if metrics.defects.boundary_edges == 0 {
        return 0;
    }
    let Some(mut candidate) = split_boundary_junctions(mesh, tolerance) else {
        return 0;
    };
    let before = mesh.faces().len();
    if candidate.faces().len() > before * 2 {
        return 0;
    }
    let repaired = inspect(&mut candidate);
    if repaired.defects.boundary_edges >= metrics.defects.boundary_edges
        || !repaired.defects.no_worse_than(metrics.defects)
    {
        return 0;
    }
    if validate_repair(&metrics, &repaired).is_err() {
        return 0;
    }
    let added = candidate.faces().len().saturating_sub(before);
    *mesh = candidate;
    metrics = repaired;
    let _ = metrics;
    added
}

fn repair_orientation_local(mesh: &mut IndexedMesh) -> usize {
    let metrics = inspect(mesh);
    if metrics.defects.orientation_edges == 0 {
        return 0;
    }
    let Some((mut candidate, flipped)) = repair_orientation(mesh) else {
        return 0;
    };
    let next = inspect(&mut candidate);
    // Flipping a face legitimately reverses the sign of the signed volume
    // when the inverted face dominates it, so compare magnitudes only.
    if !next.defects.no_worse_than(metrics.defects)
        || bad_total(next.defects) >= bad_total(metrics.defects)
        || (next.signed_volume.abs() - metrics.signed_volume.abs()).abs()
            > metrics.signed_volume.abs() * 1e-4
    {
        return 0;
    }
    *mesh = candidate;
    flipped
}

/// Local guarded cleanup for a simplification candidate: orientation
/// propagation, duplicate and incident-face removal, sliver collapse. Each
/// pass is guarded against the candidate itself; the caller still validates
/// the result against the pre-simplification reference.
pub(crate) fn settle(mesh: &mut IndexedMesh) {
    let _ = repair_orientation_local(mesh);
    let _ = remove_duplicate_faces(mesh);
    let _ = remove_incident_faces(mesh);
    let _ = collapse_sliver_faces_local(mesh);
}

fn collapse_sliver_faces_local(mesh: &mut IndexedMesh) -> usize {
    let mut total = 0usize;
    for _ in 0..3 {
        let metrics = inspect(mesh);
        let Some(diagonal) = metrics.bounds.map(|b| b.diagonal()).filter(|&d| d > 0.0) else {
            break;
        };
        // Escalate from representation-level slivers (sin^2 <= 1e-12) to
        // small flaps: only faces whose area is a negligible fraction of the
        // model are eligible, so genuine thin walls stay intact.
        let mut applied = false;
        for (sin2, area_factor) in [
            (1e-12, f64::INFINITY),
            (1e-10, 1e-3),
            (1e-8, 1e-3),
            (1e-6, 1e-3),
            (1e-4, 1e-3),
            (3e-4, 1e-3),
            (1e-3, 1e-3),
        ] {
            let max_area = if area_factor.is_finite() {
                (diagonal * area_factor).powi(2)
            } else {
                f64::INFINITY
            };
            let Some((mut candidate, collapsed)) = collapse_sliver_faces(mesh, sin2, max_area)
            else {
                continue;
            };
            if let Some((normalized, _)) = normalize(&candidate) {
                candidate = normalized;
            }
            if candidate.faces().len() * 10 < mesh.faces().len() * 9 {
                continue;
            }
            let next = inspect(&mut candidate);
            let area_tol = (metrics.area * 1e-6).max(diagonal * diagonal * 1e-12);
            if !next.defects.no_worse_than(metrics.defects)
                || (next.area - metrics.area).abs() > area_tol
                || validate_repair(&metrics, &next).is_err()
            {
                continue;
            }
            *mesh = candidate;
            total += collapsed;
            applied = true;
            break;
        }
        if !applied {
            break;
        }
    }
    total
}

fn pinch_edge_stage(mesh: &mut IndexedMesh, metrics: &mut Metrics, stats: &mut RepairStats) -> bool {
    if metrics.defects.non_manifold_edges == 0 {
        return false;
    }
    let Some((mut candidate, _flips)) = flip_pinch_edges(mesh) else {
        return false;
    };
    let next = inspect(&mut candidate);
    if next.defects.no_worse_than(metrics.defects)
        && bad_total(next.defects) < bad_total(metrics.defects)
        && validate_repair_geometry(metrics, &next).is_ok()
    {
        *mesh = candidate;
        *metrics = next;
        return true;
    }
    stats.reject("pinch-edges", Rejection::Topology);
    false
}

fn seam_weld_stage(mesh: &mut IndexedMesh, metrics: &mut Metrics, stats: &mut RepairStats) -> bool {
    let Some(diagonal) = metrics.bounds.map(|b| b.diagonal()).filter(|&d| d > 0.0) else {
        return false;
    };
    let mut progress = false;
    for factor in [1e-4, 3e-4, 1e-3] {
        if bad_total(metrics.defects) == 0 {
            break;
        }
        let tolerance = diagonal * factor;
        let Some((candidate, welded)) = weld_bad_edge_vertices(mesh, tolerance) else {
            continue;
        };
        if commit(mesh, metrics, "seam-weld", stats, candidate, tolerance) {
            stats.welded_vertices += welded;
            progress = true;
        }
    }
    progress
}

fn global_weld_stage(
    mesh: &mut IndexedMesh,
    metrics: &mut Metrics,
    stats: &mut RepairStats,
) -> bool {
    let Some(diagonal) = metrics.bounds.map(|b| b.diagonal()).filter(|&d| d > 0.0) else {
        return false;
    };
    let mut progress = false;
    for factor in [3e-5, 1e-4, 3e-4, 1e-3] {
        if bad_total(metrics.defects) == 0 {
            break;
        }
        let tolerance = diagonal * factor;
        let Some((candidate, welded)) = weld_vertices(mesh, tolerance) else {
            continue;
        };
        if commit(mesh, metrics, "weld", stats, candidate, tolerance) {
            stats.welded_vertices += welded;
            progress = true;
        }
    }
    progress
}

fn bad_edge_sliver_stage(
    mesh: &mut IndexedMesh,
    metrics: &mut Metrics,
    stats: &mut RepairStats,
) -> bool {
    let Some(diagonal) = metrics.bounds.map(|b| b.diagonal()).filter(|&d| d > 0.0) else {
        return false;
    };
    let tolerance = diagonal * 1e-4;
    let mut progress = false;
    for sin2 in [1e-7, 1e-5, 1e-3] {
        if bad_total(metrics.defects) == 0 {
            break;
        }
        let Some(candidate) = drop_bad_edge_sliver_faces(mesh, sin2) else {
            continue;
        };
        if commit(
            mesh,
            metrics,
            "bad-edge-slivers",
            stats,
            candidate,
            tolerance,
        ) {
            progress = true;
        }
    }
    progress
}

fn split_stage(mesh: &mut IndexedMesh, metrics: &mut Metrics, stats: &mut RepairStats) -> bool {
    let Some(diagonal) = metrics.bounds.map(|b| b.diagonal()).filter(|&d| d > 0.0) else {
        return false;
    };
    let mut progress = false;
    for factor in [1e-5, 1e-4, 3e-4, 1e-3] {
        if metrics.defects.boundary_edges == 0 && metrics.defects.non_manifold_edges == 0 {
            break;
        }
        let tolerance = diagonal * factor;
        let Some(mut candidate) = split_boundary_junctions(mesh, tolerance) else {
            continue;
        };
        let before = mesh.faces().len();
        if candidate.faces().len() > before * 2 {
            stats.reject("split", Rejection::Topology);
            continue;
        }
        let repaired = inspect(&mut candidate);
        // Splitting can trade boundary edges for a temporary non-manifold edge
        // and emit degenerate or repeated fragments at a twin seam (the
        // TypeScript splitter allows the same trades, and the loop's next
        // pass removes them). The bad-edge total must strictly fall and
        // orientation may not worsen; the cleanup keeps the last state that
        // was at least as good as the baseline per category.
        if bad_total(repaired.defects) >= bad_total(metrics.defects)
            || repaired.defects.orientation_edges > metrics.defects.orientation_edges
        {
            continue;
        }
        match validate_repair_geometry(metrics, &repaired) {
            Ok(()) => {
                stats.split_faces += candidate.faces().len().saturating_sub(before);
                *mesh = candidate;
                *metrics = repaired;
                progress = true;
            }
            Err(rejection) => stats.reject("split", rejection),
        }
    }
    if metrics.defects.boundary_edges > 0 {
        let Some(mut candidate) = split_boundary_loop_chords(mesh, diagonal) else {
            return progress;
        };
        let before = mesh.faces().len();
        if candidate.faces().len() > before * 2 {
            return progress;
        }
        let repaired = inspect(&mut candidate);
        if bad_total(repaired.defects) >= bad_total(metrics.defects)
            || repaired.defects.orientation_edges > metrics.defects.orientation_edges
        {
            return progress;
        }
        match validate_repair_geometry(metrics, &repaired) {
            Ok(()) => {
                stats.split_faces += candidate.faces().len().saturating_sub(before);
                *mesh = candidate;
                *metrics = repaired;
                progress = true;
            }
            Err(rejection) => stats.reject("loop-chords", rejection),
        }
    }
    progress
}

/// Targeted seam welding: weld only vertices incident to bad edges, each to
/// the nearest earlier leader within `tolerance` (ties: lowest leader index);
/// legitimate tiny fragment edges elsewhere stay untouched. Leaders keep
/// their original coordinates, so clusters are one-hop and cannot drift
/// transitively through a chain of nearby vertices.
fn weld_bad_edge_vertices(mesh: &mut IndexedMesh, tolerance: f64) -> Option<(IndexedMesh, usize)> {
    if !(tolerance > 0.0) {
        return None;
    }
    let bad_vertices: Vec<u32> = {
        let topology = mesh.topology();
        let mut vertices = BTreeSet::new();
        for edge in topology.edges() {
            if topology.incidences(edge).len() != 2 {
                vertices.insert(edge.vertices[0]);
                vertices.insert(edge.vertices[1]);
            }
        }
        vertices.into_iter().collect()
    };
    if bad_vertices.is_empty() {
        return None;
    }
    let positions = mesh.positions().to_vec();
    let cell = tolerance;
    let cell_of = |p: [f32; 3]| -> (i64, i64, i64) {
        (
            (f64::from(p[0]) / cell).floor() as i64,
            (f64::from(p[1]) / cell).floor() as i64,
            (f64::from(p[2]) / cell).floor() as i64,
        )
    };
    // Grid holds only leaders (a subset of the original vertices) so every
    // match is to an original coordinate, never to an already-moved vertex.
    let mut grid: BTreeMap<(i64, i64, i64), Vec<u32>> = BTreeMap::new();
    let mut representative: Vec<u32> = (0..positions.len() as u32).collect();
    let limit2 = tolerance * tolerance;
    let mut welded = 0usize;
    for &v in &bad_vertices {
        let p = positions[v as usize];
        if !p.iter().all(|c| c.is_finite()) {
            continue;
        }
        let (cx, cy, cz) = cell_of(p);
        let mut best: Option<(f64, u32)> = None;
        for dx in -1..=1i64 {
            for dy in -1..=1i64 {
                for dz in -1..=1i64 {
                    if let Some(bucket) = grid.get(&(cx + dx, cy + dy, cz + dz)) {
                        for &u in bucket {
                            if u == v {
                                continue;
                            }
                            let q = positions[u as usize];
                            let d2: f64 = (0..3)
                                .map(|axis| {
                                    let d = f64::from(p[axis]) - f64::from(q[axis]);
                                    d * d
                                })
                                .sum();
                            if d2 <= limit2
                                && best.map_or(true, |(best_d, best_u)| {
                                    d2 < best_d || (d2 == best_d && u < best_u)
                                })
                            {
                                best = Some((d2, u));
                            }
                        }
                    }
                }
            }
        }
        match best {
            Some((_, leader)) => {
                representative[v as usize] = leader;
                welded += 1;
            }
            None => grid.entry((cx, cy, cz)).or_default().push(v),
        }
    }
    if welded == 0 {
        return None;
    }
    let mut compact = vec![u32::MAX; positions.len()];
    let mut new_positions = Vec::new();
    for (index, p) in positions.iter().enumerate() {
        if representative[index] == index as u32 {
            compact[index] = new_positions.len() as u32;
            new_positions.push(*p);
        }
    }
    let mut faces = Vec::with_capacity(mesh.faces().len());
    for f in mesh.faces() {
        let mapped = f.map(|v| compact[representative[v as usize] as usize]);
        if mapped[0] == mapped[1] || mapped[1] == mapped[2] || mapped[0] == mapped[2] {
            continue;
        }
        faces.push(mapped);
    }
    let welded = positions.len() - new_positions.len();
    IndexedMesh::new(new_positions, faces)
        .ok()
        .map(|candidate| (candidate, welded))
}

/// Leader-cluster weld within `tolerance`: each vertex joins the nearest
/// earlier leader inside the tolerance (ties: lowest leader index), otherwise
/// it becomes a leader that keeps its exact coordinates. Deterministic and
/// drift-free: leaders are original positions, never accumulated averages.
fn weld_vertices(mesh: &IndexedMesh, tolerance: f64) -> Option<(IndexedMesh, usize)> {
    if !(tolerance > 0.0) {
        return None;
    }
    let positions = mesh.positions();
    if positions.is_empty() {
        return None;
    }
    let cell = tolerance;
    let cell_of = |p: [f32; 3]| -> (i64, i64, i64) {
        (
            (f64::from(p[0]) / cell).floor() as i64,
            (f64::from(p[1]) / cell).floor() as i64,
            (f64::from(p[2]) / cell).floor() as i64,
        )
    };
    let limit2 = tolerance * tolerance;
    let mut grid: BTreeMap<(i64, i64, i64), Vec<u32>> = BTreeMap::new();
    let mut leaders: Vec<u32> = Vec::new();
    let mut remap: Vec<u32> = vec![0; positions.len()];
    let mut welded = 0usize;
    for (index, p) in positions.iter().enumerate() {
        let vertex = index as u32;
        if !p.iter().all(|c| c.is_finite()) {
            remap[index] = leaders.len() as u32;
            leaders.push(vertex);
            continue;
        }
        let (cx, cy, cz) = cell_of(*p);
        let mut best: Option<(f64, u32)> = None;
        for dx in -1..=1i64 {
            for dy in -1..=1i64 {
                for dz in -1..=1i64 {
                    if let Some(bucket) = grid.get(&(cx + dx, cy + dy, cz + dz)) {
                        for &compact in bucket {
                            let leader = positions[leaders[compact as usize] as usize];
                            let d2: f64 = (0..3)
                                .map(|axis| {
                                    let d = f64::from(p[axis]) - f64::from(leader[axis]);
                                    d * d
                                })
                                .sum();
                            if d2 <= limit2
                                && best.map_or(true, |(best_d, best_c)| {
                                    d2 < best_d || (d2 == best_d && compact < best_c)
                                })
                            {
                                best = Some((d2, compact));
                            }
                        }
                    }
                }
            }
        }
        match best {
            Some((_, compact)) => {
                remap[index] = compact;
                welded += 1;
            }
            None => {
                let compact = leaders.len() as u32;
                leaders.push(vertex);
                remap[index] = compact;
                grid.entry(cell_of(*p)).or_default().push(compact);
            }
        }
    }
    if welded == 0 {
        return None;
    }
    let new_positions: Vec<[f32; 3]> = leaders.iter().map(|&v| positions[v as usize]).collect();
    let mut faces = Vec::with_capacity(mesh.faces().len());
    for f in mesh.faces() {
        let mapped = f.map(|v| remap[v as usize]);
        if mapped[0] == mapped[1] || mapped[1] == mapped[2] || mapped[0] == mapped[2] {
            continue;
        }
        faces.push(mapped);
    }
    IndexedMesh::new(new_positions, faces)
        .ok()
        .map(|candidate| (candidate, welded))
}

/// Drop paper-thin sliver faces incident to a bad edge: seam chords emitted
/// by BSP splitting can leave near-collinear triangles whose long chord
/// overlaps the welded seam chain, blocking repair as non-manifold edges.
fn drop_bad_edge_sliver_faces(mesh: &mut IndexedMesh, sin2_tolerance: f64) -> Option<IndexedMesh> {
    let counts: Vec<usize> = {
        let topology = mesh.topology();
        topology
            .edges()
            .iter()
            .map(|edge| topology.incidences(edge).len())
            .collect()
    };
    let face_count = mesh.faces().len();
    let bad_faces: Vec<usize> = {
        let topology = mesh.topology();
        (0..face_count)
            .filter(|&face| {
                // Incidences of this face's edge = neighbours + itself.
                (0..3).any(|side| topology.face_neighbours(face, side).count() + 1 != 2)
            })
            .collect()
    };
    if bad_faces.is_empty() {
        return None;
    }
    let _ = counts;
    let mut dropped = 0usize;
    let mut kept = Vec::with_capacity(face_count);
    let positions = mesh.positions();
    let is_sliver = |face: [u32; 3]| -> bool {
        let [a, b, c] = face.map(|v| positions[v as usize].map(f64::from));
        let u = subtract(b, a);
        let v = subtract(c, a);
        let normal = cross(u, v);
        dot(normal, normal) <= dot(u, u) * dot(v, v) * sin2_tolerance
    };
    let bad: BTreeSet<usize> = bad_faces.into_iter().collect();
    for (face, f) in mesh.faces().iter().enumerate() {
        if bad.contains(&face) && is_sliver(*f) {
            dropped += 1;
            continue;
        }
        kept.push(*f);
    }
    if dropped == 0 {
        return None;
    }
    IndexedMesh::new(mesh.positions().to_vec(), kept).ok()
}

/// BFS orientation propagation across manifold edges; each component keeps
/// the winding of the majority of its faces (cavity shells stay negative).
fn repair_orientation(mesh: &mut IndexedMesh) -> Option<(IndexedMesh, usize)> {
    let face_count = mesh.faces().len();
    let pairs: Vec<(usize, usize, bool)> = {
        let topology = mesh.topology();
        let mut pairs = Vec::new();
        for edge in topology.edges() {
            if let [a, b] = topology.incidences(edge) {
                pairs.push((a.face, b.face, a.from == b.from));
            }
        }
        pairs
    };
    if pairs.is_empty() {
        return None;
    }
    let mut adjacency: Vec<Vec<(usize, bool)>> = vec![Vec::new(); face_count];
    for (a, b, same) in pairs {
        adjacency[a].push((b, same));
        adjacency[b].push((a, same));
    }
    let mut flip: Vec<i8> = vec![-1; face_count];
    let mut queue: Vec<usize> = Vec::new();
    for start in 0..face_count {
        if flip[start] != -1 {
            continue;
        }
        let component_start = queue.len();
        let mut flipped = 0i32;
        flip[start] = 0;
        queue.push(start);
        let mut head = component_start;
        while head < queue.len() {
            let face = queue[head];
            head += 1;
            flipped += i32::from(flip[face]);
            for &(neighbor, same) in &adjacency[face] {
                let required = if same { flip[face] ^ 1 } else { flip[face] };
                if flip[neighbor] == -1 {
                    flip[neighbor] = required;
                    queue.push(neighbor);
                }
            }
        }
        let count = (queue.len() - component_start) as i32;
        if flipped > count / 2 {
            for &face in &queue[component_start..] {
                flip[face] ^= 1;
            }
        }
    }
    let flipped = flip.iter().filter(|&&f| f == 1).count();
    if flipped == 0 {
        return None;
    }
    let faces: Vec<[u32; 3]> = mesh
        .faces()
        .iter()
        .enumerate()
        .map(|(index, f)| {
            if flip[index] == 1 {
                [f[0], f[2], f[1]]
            } else {
                *f
            }
        })
        .collect();
    IndexedMesh::new(mesh.positions().to_vec(), faces)
        .ok()
        .map(|candidate| (candidate, flipped))
}

/// Collapse faces too thin to survive f32 export (sin^2 <= 1e-12) at their
/// closest edge; the surface stays closed and the smallest edge disappears.
fn collapse_sliver_faces(
    mesh: &IndexedMesh,
    sin2_tolerance: f64,
    max_area: f64,
) -> Option<(IndexedMesh, usize)> {
    let positions = mesh.positions();
    let mut parent: Vec<u32> = (0..positions.len() as u32).collect();
    let mut found = false;
    for face in mesh.faces() {
        let [a, b, c] = *face;
        let pa = positions[a as usize].map(f64::from);
        let pb = positions[b as usize].map(f64::from);
        let pc = positions[c as usize].map(f64::from);
        let u = subtract(pb, pa);
        let v = subtract(pc, pa);
        let normal = cross(u, v);
        let u2 = dot(u, u);
        let v2 = dot(v, v);
        let cross2 = dot(normal, normal);
        if cross2 > u2 * v2 * sin2_tolerance || cross2 > 4.0 * max_area * max_area {
            continue;
        }
        found = true;
        let w = subtract(pc, pb);
        let mut pairs = [(a, b, u2), (b, c, dot(w, w)), (c, a, v2)];
        pairs.sort_by(|x, y| x.2.total_cmp(&y.2).then(x.0.cmp(&y.0)).then(x.1.cmp(&y.1)));
        let (x, y) = (pairs[0].0, pairs[0].1);
        let rx = find(&mut parent, x);
        let ry = find(&mut parent, y);
        if rx != ry {
            let (low, high) = if rx < ry { (rx, ry) } else { (ry, rx) };
            parent[high as usize] = low;
        }
    }
    if !found {
        return None;
    }
    let mut compact = vec![u32::MAX; positions.len()];
    let mut new_positions = Vec::new();
    for index in 0..positions.len() {
        if parent[index] == index as u32 {
            compact[index] = new_positions.len() as u32;
            new_positions.push(positions[index]);
        }
    }
    let mut faces = Vec::with_capacity(mesh.faces().len());
    let mut collapsed = 0usize;
    for face in mesh.faces() {
        let mapped = face.map(|v| compact[find(&mut parent, v) as usize]);
        if mapped[0] == mapped[1] || mapped[1] == mapped[2] || mapped[0] == mapped[2] {
            collapsed += 1;
            continue;
        }
        faces.push(mapped);
    }
    IndexedMesh::new(new_positions, faces)
        .ok()
        .map(|candidate| (candidate, collapsed))
}

fn split_boundary_junctions(mesh: &mut IndexedMesh, tolerance: f64) -> Option<IndexedMesh> {
    if !(tolerance > 0.0) {
        return None;
    }
    let positions = mesh.positions().to_vec();
    let mut faces = mesh.faces().to_vec();
    let point = |vertex: u32| positions[vertex as usize].map(f64::from);
    let topology = mesh.topology();
    // Every unmatched boundary edge can carry a T-junction vertex.
    let bad: Vec<(u32, u32, Vec<(usize, u32, u32)>)> = topology
        .edges()
        .iter()
        .filter_map(|edge| {
            let incidences = topology.incidences(edge);
            if incidences.len() != 1 {
                return None;
            }
            Some((
                edge.vertices[0],
                edge.vertices[1],
                vec![(incidences[0].face, incidences[0].from, incidences[0].to)],
            ))
        })
        .collect();
    if bad.is_empty() {
        return None;
    }

    // Edge-graph adjacency and the referenced vertex set: a split point must
    // be reachable from the edge ends through vertices lying near the edge's
    // segment. Merely being near a long edge is not a T-junction — splitting
    // there fans unrelated faces (TS `splitTJunctions` rule).
    let mut referenced = BTreeSet::new();
    let mut adjacency: HashMap<u32, Vec<u32>> = HashMap::new();
    for edge in topology.edges() {
        let [a, b] = edge.vertices;
        referenced.insert(a);
        referenced.insert(b);
        adjacency.entry(a).or_default().push(b);
        adjacency.entry(b).or_default().push(a);
    }
    let by_axis: [Vec<u32>; 3] = std::array::from_fn(|axis| {
        let mut order: Vec<_> = referenced.iter().copied().collect();
        order.sort_unstable_by(|&a, &b| {
            positions[a as usize][axis]
                .total_cmp(&positions[b as usize][axis])
                .then(a.cmp(&b))
        });
        order
    });

    let mut used: BTreeSet<u32> = BTreeSet::new();
    let mut face_fragments: HashMap<usize, Vec<[u32; 3]>> = HashMap::new();
    for (a_vertex, b_vertex, incidences) in bad {
        let a = point(a_vertex);
        let b = point(b_vertex);
        let delta = subtract(b, a);
        let length_squared = dot(delta, delta);
        if length_squared == 0.0 {
            continue;
        }
        let edge_length = length_squared.sqrt();
        let axis = (0..3).max_by(|&i, &j| delta[i].abs().total_cmp(&delta[j].abs()))?;
        let order = &by_axis[axis];
        let (lo, hi) = (a[axis].min(b[axis]), a[axis].max(b[axis]));
        let first = order.partition_point(|&v| point(v)[axis] <= lo);
        let last = order.partition_point(|&v| point(v)[axis] < hi);
        let near: Vec<(u32, f64)> = order[first..last]
            .iter()
            .filter_map(|&v| {
                if v == a_vertex || v == b_vertex || used.contains(&v) {
                    return None;
                }
                let offset = subtract(point(v), a);
                let projected = dot(offset, delta);
                // Meaningfully interior: not within tolerance of an end.
                if projected <= tolerance * edge_length
                    || length_squared - projected <= tolerance * edge_length
                {
                    return None;
                }
                (length(cross(delta, offset)) <= tolerance * edge_length)
                    .then_some((v, projected / length_squared))
            })
            .collect();
        if near.is_empty() {
            continue;
        }
        let near_set: BTreeSet<u32> = std::iter::once(a_vertex)
            .chain(std::iter::once(b_vertex))
            .chain(near.iter().map(|&(v, _)| v))
            .collect();
        let reach = |start: u32| -> BTreeSet<u32> {
            let mut seen = BTreeSet::new();
            let mut stack = vec![start];
            seen.insert(start);
            while let Some(current) = stack.pop() {
                if let Some(neighbours) = adjacency.get(&current) {
                    for &next in neighbours {
                        if near_set.contains(&next) && seen.insert(next) {
                            stack.push(next);
                        }
                    }
                }
            }
            seen
        };
        let from_a = reach(a_vertex);
        if !from_a.contains(&b_vertex) {
            continue;
        }
        let from_b = reach(b_vertex);
        let mut splits: Vec<(f64, u32)> = near
            .into_iter()
            .filter(|&(v, _)| from_a.contains(&v) && from_b.contains(&v))
            .map(|(v, t)| (t, v))
            .collect();
        if splits.is_empty() || splits.len() > 32 {
            continue;
        }
        splits.sort_unstable_by(|(x, a), (y, b)| x.total_cmp(y).then(a.cmp(b)));

        for &(face, from, to) in &incidences {
            // Splits are ordered along the canonical edge direction; reverse
            // them for an incidence traversed the other way.
            let ordered: Vec<u32> = if from == a_vertex {
                splits.iter().map(|&(_, v)| v).collect()
            } else {
                splits.iter().rev().map(|&(_, v)| v).collect()
            };
            let fragments = face_fragments
                .entry(face)
                .or_insert_with(|| vec![faces[face]]);
            let mut start = from;
            for split in ordered {
                if split == start || split == to {
                    continue;
                }
                let Some((fragment, side)) = fragments.iter().enumerate().find_map(|(idx, f)| {
                    (0..3)
                        .find(|&side| f[side] == start && f[(side + 1) % 3] == to)
                        .map(|side| (idx, side))
                }) else {
                    break;
                };
                let other = fragments[fragment][(side + 2) % 3];
                // A triangle's own third vertex cannot split its edge: doing
                // so would emit two zero-area fragments and corrupt topology.
                if split == other {
                    continue;
                }
                fragments[fragment] = [start, split, other];
                fragments.push([split, to, other]);
                start = split;
                used.insert(split);
            }
        }
    }
    if face_fragments.is_empty() {
        return None;
    }
    for (index, mut fragments) in face_fragments
        .into_iter()
        .collect::<std::collections::BTreeMap<_, _>>()
    {
        faces[index] = fragments[0];
        faces.extend(fragments.drain(1..));
    }
    IndexedMesh::new(positions, faces).ok()
}

/// Insert `interior` vertices into the faces owning each keyed undirected
/// edge, splitting a face sequentially at each vertex. A triangle's own third
/// vertex cannot split its edge (that would emit zero-area fragments).
fn split_face_edges_at(
    mut faces: Vec<[u32; 3]>,
    positions: Vec<[f32; 3]>,
    interior_by_edge: &HashMap<(u32, u32), Vec<u32>>,
) -> Option<IndexedMesh> {
    let mut fragments_by_face: HashMap<usize, Vec<[u32; 3]>> = HashMap::new();
    for (index, face) in faces.iter().copied().enumerate() {
        for side in 0..3 {
            let from = face[side];
            let to = face[(side + 1) % 3];
            let key = (from.min(to), from.max(to));
            let Some(interior) = interior_by_edge.get(&key) else {
                continue;
            };
            let ordered: Vec<u32> = if from == key.0 {
                interior.clone()
            } else {
                interior.iter().rev().copied().collect()
            };
            let ordered: Vec<u32> = ordered
                .into_iter()
                .filter(|w| *w != from && *w != to && !face.contains(w))
                .collect();
            if ordered.is_empty() {
                continue;
            }
            let fragments = fragments_by_face.entry(index).or_insert_with(|| vec![face]);
            let mut start = from;
            for split in ordered {
                if split == start || split == to {
                    continue;
                }
                let Some((fragment, side)) = fragments.iter().enumerate().find_map(|(idx, f)| {
                    (0..3)
                        .find(|&s| f[s] == start && f[(s + 1) % 3] == to)
                        .map(|s| (idx, s))
                }) else {
                    break;
                };
                let other = fragments[fragment][(side + 2) % 3];
                if split == other {
                    continue;
                }
                fragments[fragment] = [start, split, other];
                fragments.push([split, to, other]);
                start = split;
            }
        }
    }
    if fragments_by_face.is_empty() {
        return None;
    }
    for (index, mut fragments) in fragments_by_face
        .into_iter()
        .collect::<std::collections::BTreeMap<_, _>>()
    {
        faces[index] = fragments[0];
        faces.extend(fragments.drain(1..));
    }
    IndexedMesh::new(positions, faces).ok()
}

/// Split chord edges of simple collinear boundary loops at the loop's own
/// vertices (`splitBoundaryLoopChords` in `boolean-cleanup.ts`): a closed
/// zero-area boundary loop made of one long chord edge opposite a subdivided
/// chain of collinear short edges closes without moving any coordinate when
/// the chord is split at the intervening loop vertices.
fn split_boundary_loop_chords(mesh: &mut IndexedMesh, diagonal: f64) -> Option<IndexedMesh> {
    if !(diagonal > 0.0) {
        return None;
    }
    let tolerance = diagonal * 1e-4;
    let positions = mesh.positions().to_vec();
    let faces = mesh.faces().to_vec();
    let point = |vertex: u32| positions[vertex as usize].map(f64::from);
    let topology = mesh.topology();
    let boundary: Vec<(u32, u32)> = topology
        .edges()
        .iter()
        .filter_map(|edge| {
            let incidences = topology.incidences(edge);
            if incidences.len() != 1 {
                return None;
            }
            Some((incidences[0].from, incidences[0].to))
        })
        .collect();
    if boundary.len() < 2 {
        return None;
    }
    let mut adjacency: HashMap<u32, Vec<u32>> = HashMap::new();
    for &(from, to) in &boundary {
        adjacency.entry(from).or_default().push(to);
        adjacency.entry(to).or_default().push(from);
    }
    let mut visited: BTreeSet<u32> = BTreeSet::new();
    // Chord key (min, max) -> interior loop vertices ordered along min -> max.
    let mut interior_by_edge: HashMap<(u32, u32), Vec<u32>> = HashMap::new();
    for &start in adjacency.keys() {
        if visited.contains(&start) {
            continue;
        }
        let mut stack = vec![start];
        let mut component = Vec::new();
        while let Some(vertex) = stack.pop() {
            if !visited.insert(vertex) {
                continue;
            }
            component.push(vertex);
            if let Some(neighbours) = adjacency.get(&vertex) {
                for &next in neighbours {
                    if !visited.contains(&next) {
                        stack.push(next);
                    }
                }
            }
        }
        if component.len() < 3
            || component
                .iter()
                .any(|vertex| adjacency.get(vertex).map_or(true, |n| n.len() != 2))
        {
            continue;
        }
        // Farthest vertex pair defines the loop's line.
        let (mut p0, mut p1, mut max_d2) = (component[0], component[0], -1.0);
        for (index, &x) in component.iter().enumerate() {
            for &y in &component[index + 1..] {
                let delta = subtract(point(x), point(y));
                let d2 = dot(delta, delta);
                if d2 > max_d2 {
                    max_d2 = d2;
                    p0 = x;
                    p1 = y;
                }
            }
        }
        if max_d2 <= 0.0 {
            continue;
        }
        let line_a = point(p0);
        let line_delta = subtract(point(p1), line_a);
        let line_length_squared = dot(line_delta, line_delta);
        let collinear = component.iter().all(|&x| {
            let projected = dot(subtract(point(x), line_a), line_delta) / line_length_squared;
            let nearest = std::array::from_fn(|axis| line_a[axis] + line_delta[axis] * projected);
            length(subtract(point(x), nearest)) <= tolerance
        });
        if !collinear {
            continue;
        }
        let component_set: BTreeSet<u32> = component.into_iter().collect();
        for &(from, to) in &boundary {
            if !component_set.contains(&from) || !component_set.contains(&to) {
                continue;
            }
            let a = point(from);
            let delta = subtract(point(to), a);
            let length_squared = dot(delta, delta);
            if length_squared == 0.0 {
                continue;
            }
            let edge_length = length_squared.sqrt();
            let mut interior: Vec<(f64, u32)> = component_set
                .iter()
                .filter_map(|&w| {
                    if w == from || w == to {
                        return None;
                    }
                    let offset = subtract(point(w), a);
                    let t = dot(offset, delta) / length_squared;
                    if t <= 1e-9
                        || t >= 1.0 - 1e-9
                        || t * edge_length <= tolerance
                        || (1.0 - t) * edge_length <= tolerance
                    {
                        return None;
                    }
                    let nearest = std::array::from_fn(|axis| a[axis] + delta[axis] * t);
                    (length(subtract(point(w), nearest)) <= tolerance).then_some((t, w))
                })
                .collect();
            if interior.is_empty() || interior.len() > 64 {
                continue;
            }
            interior.sort_unstable_by(|(x, a), (y, b)| x.total_cmp(y).then(a.cmp(b)));
            let key = (from.min(to), from.max(to));
            let forward = from == key.0;
            interior_by_edge.entry(key).or_insert_with(|| {
                let ordered: Vec<u32> = interior.into_iter().map(|(_, w)| w).collect();
                if forward {
                    ordered
                } else {
                    ordered.into_iter().rev().collect()
                }
            });
        }
    }
    if interior_by_edge.is_empty() {
        return None;
    }
    split_face_edges_at(faces, positions, &interior_by_edge)
}

/// Retriangulate coplanar face pairs that share a non-manifold edge with a
/// second surface sheet (two surfaces tangent along an edge). Flipping the
/// coplanar pair to its other diagonal removes that shared edge while
/// preserving the surface and volume.
fn flip_pinch_edges(mesh: &IndexedMesh) -> Option<(IndexedMesh, usize)> {
    let positions = mesh.positions().to_vec();
    let mut faces = mesh.faces().to_vec();
    let mut flips = 0usize;
    for _ in 0..64 {
        let mut probe = IndexedMesh::new(positions.clone(), faces.clone()).ok()?;
        let topology = probe.topology();
        let mut chosen: Option<(usize, usize, [u32; 3], [u32; 3])> = None;
        for edge in topology.edges() {
            let incidences = topology.incidences(edge);
            if incidences.len() != 4 {
                continue;
            }
            'pairs: for i in 0..4 {
                for j in (i + 1)..4 {
                    let a1 = incidences[i];
                    let a2 = incidences[j];
                    if a1.from != a2.to || a1.to != a2.from {
                        continue;
                    }
                    let third = |face: [u32; 3], from: u32, to: u32| -> Option<u32> {
                        (0..3).find_map(|k| {
                            (face[k] == from && face[(k + 1) % 3] == to)
                                .then(|| face[(k + 2) % 3])
                        })
                    };
                    let (Some(a), Some(b)) = (
                        third(faces[a1.face], a1.from, a1.to),
                        third(faces[a2.face], a2.from, a2.to),
                    ) else {
                        continue;
                    };
                    if a == b || a == a1.from || a == a1.to || b == a1.from || b == a1.to {
                        continue;
                    }
                    let point = |v: u32| positions[v as usize].map(f64::from);
                    let u = a1.from;
                    let v = a1.to;
                    let normal1 = cross(subtract(point(v), point(u)), subtract(point(a), point(u)));
                    let normal2 =
                        cross(subtract(point(u), point(v)), subtract(point(b), point(v)));
                    let (length1, length2) = (length(normal1), length(normal2));
                    if !(length1 > 0.0 && length2 > 0.0) {
                        continue;
                    }
                    if dot(normal1, normal2) < 0.999999 * length1 * length2 {
                        continue;
                    }
                    // The two triangles must form a convex quad [v, a, u, b]
                    // so the other diagonal [a, b] lies inside it.
                    let quad = [v, a, u, b];
                    let mut convex = true;
                    for k in 0..4 {
                        let p0 = point(quad[k]);
                        let p1 = point(quad[(k + 1) % 4]);
                        let p2 = point(quad[(k + 2) % 4]);
                        let turn = cross(subtract(p1, p0), subtract(p2, p1));
                        if dot(turn, normal1) <= 0.0 {
                            convex = false;
                            break;
                        }
                    }
                    if !convex {
                        continue;
                    }
                    let diagonal_exists = topology.vertex_faces(a).iter().any(|&face| {
                        face != a1.face && face != a2.face && faces[face].contains(&b)
                    });
                    if diagonal_exists {
                        continue;
                    }
                    chosen = Some((a1.face, a2.face, [v, a, b], [a, u, b]));
                    break 'pairs;
                }
            }
            if chosen.is_some() {
                break;
            }
        }
        let Some((face1, face2, triangle1, triangle2)) = chosen else {
            break;
        };
        faces[face1] = triangle1;
        faces[face2] = triangle2;
        flips += 1;
    }
    if flips == 0 {
        return None;
    }
    IndexedMesh::new(positions, faces)
        .ok()
        .map(|candidate| (candidate, flips))
}

pub fn cleanup(mesh: IndexedMesh) -> IndexedMesh {
    cleanup_with_stats(mesh).0
}

/// Repair then simplify, reporting what each guarded stage accepted or
/// rejected. Stages never apply a mesh that worsens a defect category, and
/// simplification runs against the repaired reference metrics.
fn copy_mesh(mesh: &IndexedMesh) -> IndexedMesh {
    IndexedMesh::new(mesh.positions().to_vec(), mesh.faces().to_vec()).expect("valid indexed mesh")
}

/// Closing seam repair after duplicate/incident removal: try targeted seam
/// welding, bad-edge sliver dropping, chord/T-junction splitting, duplicate and
/// incident-face removal in small guarded rounds. Candidates may trade defects
/// between categories, but must stay within the pre-cleanup baseline in every
/// category and strictly reduce the bad-edge total.
fn closing_seam_repair(mesh: &mut IndexedMesh, baseline: &Metrics, stats: &mut RepairStats) {
    let Some(diagonal) = baseline.bounds.map(|b| b.diagonal()).filter(|&d| d > 0.0) else {
        return;
    };
    let baseline_face_count = mesh.faces().len();
    let initial = inspect(mesh);
    let mut best_defects = initial.defects;
    let mut best_metrics = initial;
    for _pass in 0..4 {
        if bad_total(best_defects) == 0 {
            break;
        }
        let mut progressed = false;
        for factor in [1e-4, 3e-4, 1e-3] {
            if bad_total(best_defects) == 0 {
                break;
            }
            let seam_tol = diagonal * factor;
            let best_faces = mesh.faces().len();
            let mut bases = vec![(copy_mesh(mesh), 0)];
            let mut scratch = copy_mesh(mesh);
            if let Some((targeted, welded)) = weld_bad_edge_vertices(&mut scratch, seam_tol) {
                bases.push((targeted, welded));
            }
            let mut chosen: Option<(IndexedMesh, Metrics, RepairStats)> = None;
            for (base, welded) in &bases {
                for (drop_slivers, sin2) in [(false, 0.0), (true, 1e-7), (true, 1e-5), (true, 1e-3)]
                {
                    let mut candidate = copy_mesh(base);
                    let mut repairs = RepairStats {
                        welded_vertices: *welded,
                        ..RepairStats::default()
                    };
                    if drop_slivers {
                        if let Some(dropped) = drop_bad_edge_sliver_faces(&mut candidate, sin2) {
                            repairs.dropped_faces +=
                                candidate.faces().len() - dropped.faces().len();
                            candidate = dropped;
                        }
                    }
                    if let Some(split) = split_boundary_loop_chords(&mut candidate, diagonal) {
                        repairs.split_faces +=
                            split.faces().len().saturating_sub(candidate.faces().len());
                        candidate = split;
                    }
                    for _ in 0..2 {
                        if let Some(split) = split_boundary_junctions(&mut candidate, seam_tol) {
                            repairs.split_faces +=
                                split.faces().len().saturating_sub(candidate.faces().len());
                            candidate = split;
                        }
                        repairs.removed_duplicate_faces += remove_duplicate_faces(&mut candidate);
                        repairs.removed_incident_faces += remove_incident_faces(&mut candidate);
                    }
                    let mut metrics = inspect(&mut candidate);
                    if metrics.defects.orientation_edges > 0 {
                        let mut probe = copy_mesh(&candidate);
                        if let Some((repaired, flipped)) = repair_orientation(&mut probe) {
                            let mut repaired = repaired;
                            let repaired_metrics = inspect(&mut repaired);
                            if bad_total(repaired_metrics.defects) < bad_total(metrics.defects) {
                                repairs.flipped_faces += flipped;
                                candidate = repaired;
                                metrics = repaired_metrics;
                            }
                        }
                    }
                    let faces = candidate.faces().len();
                    let face_count_ok = (faces as f64 >= best_faces as f64 * 0.9
                        || best_faces == 0)
                        && faces <= baseline_face_count * 2;
                    if !metrics.defects.no_worse_than(baseline.defects)
                        || bad_total(metrics.defects) >= bad_total(best_defects)
                        || !face_count_ok
                    {
                        continue;
                    }
                    if let Err(reason) = validate_repair_geometry(&best_metrics, &metrics) {
                        stats.reject("closing-seam", reason);
                        continue;
                    }
                    if (metrics.area - best_metrics.area).abs() > best_metrics.area * 1e-4 {
                        stats.reject("closing-seam", Rejection::Area);
                        continue;
                    }
                    let better = match &chosen {
                        None => true,
                        Some((chosen_mesh, chosen_metrics, _)) => {
                            bad_total(metrics.defects) < bad_total(chosen_metrics.defects)
                                || (bad_total(metrics.defects) == bad_total(chosen_metrics.defects)
                                    && faces < chosen_mesh.faces().len())
                        }
                    };
                    if better {
                        chosen = Some((candidate, metrics, repairs));
                    }
                }
            }
            if let Some((candidate, metrics, repairs)) = chosen {
                *mesh = candidate;
                best_defects = metrics.defects;
                best_metrics = metrics;
                stats.merge(&repairs);
                progressed = true;
            }
        }
        if !progressed {
            break;
        }
    }
}

pub fn cleanup_with_stats(mut mesh: IndexedMesh) -> (IndexedMesh, RepairStats) {
    let mut stats = RepairStats::default();
    let baseline = inspect(&mut mesh);
    if baseline.defects != Defects::default() {
        if let Some((mut candidate, dropped)) = normalize(&mesh) {
            let current = inspect(&mut candidate);
            if current.defects.no_worse_than(baseline.defects) {
                mesh = candidate;
                stats.dropped_faces += dropped;
            } else {
                stats.reject("normalize", Rejection::Topology);
            }
        }
        // Last state at least as good as the baseline in every defect
        // category. A stage may trade one category for another (the splitter
        // can turn a boundary seam into a temporary non-manifold edge); the
        // loop resolves the trade, and this snapshot guarantees the final
        // mesh never ends worse per category than the input.
        let mut last_valid = (copy_mesh(&mesh), stats.clone());
        for _ in 0..8 {
            let mut progress = false;
            let removed = remove_duplicate_faces(&mut mesh);
            if removed > 0 {
                stats.removed_duplicate_faces += removed;
                progress = true;
            }
            let flipped = repair_orientation_local(&mut mesh);
            if flipped > 0 {
                stats.flipped_faces += flipped;
                progress = true;
            }
            let removed = remove_incident_faces(&mut mesh);
            if removed > 0 {
                stats.removed_incident_faces += removed;
                progress = true;
            }
            let mut metrics = inspect(&mut mesh);
            progress |= pinch_edge_stage(&mut mesh, &mut metrics, &mut stats);
            // Weld targeted seam twins before splitting: splitting first can
            // insert one twin while the opposite faces carry the other,
            // trading boundary for non-manifold subedges. Split closes
            // T-junctions at existing vertices, then the global weld and
            // sliver stages handle leftover seams.
            progress |= seam_weld_stage(&mut mesh, &mut metrics, &mut stats);
            progress |= split_stage(&mut mesh, &mut metrics, &mut stats);
            progress |= global_weld_stage(&mut mesh, &mut metrics, &mut stats);
            progress |= bad_edge_sliver_stage(&mut mesh, &mut metrics, &mut stats);
            if !progress {
                break;
            }
            stats.passes += 1;
            let current = inspect(&mut mesh);
            if current.defects.no_worse_than(baseline.defects) {
                last_valid = (copy_mesh(&mesh), stats.clone());
            }
        }
        closing_seam_repair(&mut mesh, &baseline, &mut stats);
        let collapsed = collapse_sliver_faces_local(&mut mesh);
        stats.collapsed_slivers += collapsed;
        let metrics = inspect(&mut mesh);
        let simplified = if metrics.defects == Defects::default() {
            coplanar::simplify_checked(&mut mesh, &metrics)
        } else {
            coplanar::simplify_repair(&mut mesh, &metrics)
        };
        match simplified {
            Ok(simplified) => {
                stats.simplified_faces =
                    mesh.faces().len().saturating_sub(simplified.faces().len());
                mesh = simplified;
                if inspect(&mut mesh).defects != Defects::default() {
                    closing_seam_repair(&mut mesh, &baseline, &mut stats);
                }
            }
            Err(rejection) => {
                stats.reject("simplify", rejection);
            }
        }
        let current = inspect(&mut mesh);
        if !current.defects.no_worse_than(baseline.defects)
            || bad_total(current.defects) > bad_total(baseline.defects)
        {
            let (fallback, mut accepted_stats) = last_valid;
            accepted_stats.rejections = stats.rejections;
            mesh = fallback;
            stats = accepted_stats;
        }
        (mesh, stats)
    } else {
        match coplanar::simplify_checked(&mut mesh, &baseline) {
            Ok(simplified) => {
                stats.simplified_faces =
                    mesh.faces().len().saturating_sub(simplified.faces().len());
                (simplified, stats)
            }
            Err(rejection) => {
                stats.reject("simplify", rejection);
                (mesh, stats)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh_validation::Defects;

    fn tetrahedron(faces: Vec<[u32; 3]>) -> IndexedMesh {
        IndexedMesh::new(
            vec![
                [0.0, 0.0, 0.0],
                [1.0, 0.0, 0.0],
                [0.0, 1.0, 0.0],
                [0.0, 0.0, 1.0],
                [0.0, 0.5, 0.0],
            ],
            faces,
        )
        .unwrap()
    }

    #[test]
    fn splits_a_boundary_chord_then_reuses_the_shared_chain() {
        let mut mesh = tetrahedron(vec![[0, 4, 1], [4, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]]);
        assert_eq!(inspect(&mut mesh).defects.boundary_edges, 3);
        let mut result = cleanup(mesh);
        assert_eq!(result.faces().len(), 4);
        assert_eq!(inspect(&mut result).defects, Defects::default());
    }

    #[test]
    fn removes_a_repeated_face_pair_at_a_four_incidence_seam() {
        let mut mesh = tetrahedron(vec![
            [0, 2, 1],
            [0, 1, 3],
            [0, 3, 2],
            [1, 2, 3],
            [0, 2, 1],
            [0, 1, 2],
        ]);
        assert_eq!(inspect(&mut mesh).defects.non_manifold_edges, 3);
        let mut result = cleanup(mesh);
        assert_eq!(result.faces().len(), 4);
        assert_eq!(inspect(&mut result).defects, Defects::default());
    }

    #[test]
    fn removes_same_winding_repeated_faces_and_reports_stats() {
        let mut mesh = tetrahedron(vec![
            [0, 2, 1],
            [0, 1, 3],
            [0, 3, 2],
            [1, 2, 3],
            [0, 2, 1],
            [0, 2, 1],
        ]);
        assert_eq!(inspect(&mut mesh).defects.non_manifold_edges, 3);
        let (mut result, stats) = cleanup_with_stats(mesh);
        assert_eq!(result.faces().len(), 4);
        assert_eq!(inspect(&mut result).defects, Defects::default());
        assert_eq!(stats.removed_duplicate_faces, 2);
    }

    #[test]
    fn bad_edge_weld_does_not_chain_across_tolerance() {
        // A=(0,0,0), B=(0.6,0,0), C=(1.2,0,0), tolerance 1: A within
        // tolerance of B and B within tolerance of C, but A and C are 1.2
        // apart. A transitive cluster would snap C to A (1.2 of drift);
        // leader welding keeps C at its original position.
        let mut mesh = IndexedMesh::new(
            vec![[0.0, 0.0, 0.0], [0.6, 0.0, 0.0], [1.2, 0.0, 0.0]],
            vec![[0, 1, 2]],
        )
        .unwrap();
        let (candidate, welded) = weld_bad_edge_vertices(&mut mesh, 1.0).unwrap();
        assert_eq!(welded, 1, "only B joins the earlier leader A");
        assert_eq!(candidate.positions().len(), 2);
        let kept: Vec<[f32; 3]> = candidate.positions().to_vec();
        assert_eq!(kept[0], [0.0, 0.0, 0.0]);
        assert_eq!(kept[1], [1.2, 0.0, 0.0]);
        let distance = ((kept[0][0] - kept[1][0]).powi(2)
            + (kept[0][1] - kept[1][1]).powi(2)
            + (kept[0][2] - kept[1][2]).powi(2))
        .sqrt();
        assert!(
            distance > 1.0,
            "cluster diameter must not exceed the weld tolerance: {distance}"
        );
    }

    #[test]
    fn welds_twin_vertices_on_bad_edges() {
        // One face uses a twin of vertex 1 (1e-5 away): its edges are open
        // and the twin pair sits on bad edges.
        let mut mesh = IndexedMesh::new(
            vec![
                [0.0, 0.0, 0.0],
                [1.0, 0.0, 0.0],
                [0.0, 1.0, 0.0],
                [0.0, 0.0, 1.0],
                [0.0, 0.5, 0.0],
                [1.0 + 1e-5, 0.0, 0.0],
            ],
            vec![[0, 2, 1], [0, 5, 3], [0, 3, 2], [1, 2, 3]],
        )
        .unwrap();
        assert_eq!(inspect(&mut mesh).defects.boundary_edges, 4);
        let (mut result, stats) = cleanup_with_stats(mesh);
        assert_eq!(result.faces().len(), 4);
        assert_eq!(inspect(&mut result).defects, Defects::default());
        assert!(stats.welded_vertices >= 1, "stats: {stats:?}");
    }

    #[test]
    fn propagates_orientation_across_manifold_edges() {
        let mut mesh = tetrahedron(vec![[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 3, 2]]);
        assert_eq!(inspect(&mut mesh).defects.orientation_edges, 3);
        let (mut result, stats) = cleanup_with_stats(mesh);
        assert_eq!(result.faces().len(), 4);
        assert_eq!(inspect(&mut result).defects, Defects::default());
        assert_eq!(stats.flipped_faces, 1);
        assert!(inspect(&mut result).signed_volume > 0.0);
    }

    #[test]
    fn records_rejection_reasons_and_stops_without_progress() {
        // A minimal closed solid has nothing to repair or simplify.
        let (clean, clean_stats) = cleanup_with_stats(tetrahedron(vec![
            [0, 2, 1],
            [0, 1, 3],
            [0, 3, 2],
            [1, 2, 3],
        ]));
        assert_eq!(clean.faces().len(), 4);
        assert_eq!(clean_stats.passes, 0);
        assert!(clean_stats
            .rejections
            .contains(&("simplify", Rejection::NoProgress)));

        // An open patch cannot be repaired: no stage progresses, the
        // simplification is rejected for its defects and the mesh is returned.
        let open = IndexedMesh::new(
            vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
            vec![[0, 1, 2]],
        )
        .unwrap();
        let (mut result, stats) = cleanup_with_stats(open);
        assert_eq!(result.faces().len(), 1);
        assert_eq!(stats.passes, 0);
        assert!(stats
            .rejections
            .contains(&("simplify", Rejection::Topology)));
        assert_eq!(inspect(&mut result).defects.boundary_edges, 3);
    }

    #[test]
    fn flips_a_coplanar_pinch_pair_off_the_shared_edge() {
        let mesh = IndexedMesh::new(
            vec![
                [0.0, 0.0, 0.0],
                [1.0, 0.0, 0.0],
                [0.5, 1.0, 0.0],
                [0.5, -1.0, 0.0],
                [0.5, 1.0, 1.0],
                [0.5, -1.0, 1.0],
            ],
            vec![[0, 1, 2], [1, 0, 3], [0, 1, 4], [1, 0, 5]],
        )
        .unwrap();
        let (mut candidate, flips) = flip_pinch_edges(&mesh).expect("pinch pair flips");
        assert_eq!(flips, 1);
        let topology = candidate.topology();
        for edge in topology.edges() {
            let incidences = topology.incidences(edge);
            assert!(
                incidences.len() <= 2,
                "shared pinch edge still has {} faces",
                incidences.len()
            );
        }
        assert_eq!(candidate.faces().len(), mesh.faces().len());
    }
}
