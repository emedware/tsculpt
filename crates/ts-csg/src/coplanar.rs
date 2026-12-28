//! Connected planar patch simplification with shared boundary vertices.

use std::collections::{BTreeMap, BTreeSet};

use crate::indexed_mesh::{IndexedMesh, Topology};
use crate::mesh_validation::{
    cross, dot, inspect, length, subtract, validate_candidate, Metrics, Point, Rejection,
};

struct Plane {
    origin: Point,
    normal: Point,
}

impl Plane {
    fn accepts(&self, triangle: [Point; 3], normal: Point, tolerance: f64) -> bool {
        dot(self.normal, normal) > 0.0
            && triangle
                .iter()
                .all(|&p| dot(self.normal, subtract(p, self.origin)).abs() <= tolerance)
    }

    fn project(&self, vertices: &[[f32; 3]], loops: &[Vec<u32>]) -> Vec<Vec<[f64; 2]>> {
        let axis = if self.normal[0].abs() < 0.8 {
            [1.0, 0.0, 0.0]
        } else {
            [0.0, 1.0, 0.0]
        };
        let u = cross(axis, self.normal);
        let u = u.map(|v| v / length(u));
        let v = cross(self.normal, u);
        loops
            .iter()
            .map(|chain| {
                chain
                    .iter()
                    .map(|&index| {
                        let p = subtract(vertices[index as usize].map(f64::from), self.origin);
                        [dot(p, u), dot(p, v)]
                    })
                    .collect()
            })
            .collect()
    }
}

fn patches(
    triangles: &[[Point; 3]],
    topology: &Topology,
    tolerance: f64,
) -> (Vec<Plane>, Vec<usize>) {
    let normals: Vec<_> = triangles
        .iter()
        .map(|&[a, b, c]| cross(subtract(b, a), subtract(c, a)))
        .collect();
    let mut seeds: Vec<_> = (0..triangles.len()).collect();
    seeds.sort_unstable_by(|&a, &b| {
        dot(normals[b], normals[b])
            .total_cmp(&dot(normals[a], normals[a]))
            .then(a.cmp(&b))
    });

    let mut ids = vec![usize::MAX; triangles.len()];
    let mut planes = Vec::new();
    let mut queue = Vec::new();
    for seed in seeds {
        if ids[seed] != usize::MAX {
            continue;
        }
        let id = planes.len();
        let plane = Plane {
            origin: triangles[seed][0],
            normal: normals[seed].map(|v| v / length(normals[seed])),
        };
        ids[seed] = id;
        queue.push(seed);
        while let Some(face) = queue.pop() {
            for side in 0..3 {
                for neighbour in topology.face_neighbours(face, side) {
                    if ids[neighbour] == usize::MAX
                        && plane.accepts(triangles[neighbour], normals[neighbour], tolerance)
                    {
                        ids[neighbour] = id;
                        queue.push(neighbour);
                    }
                }
            }
        }
        planes.push(plane);
    }
    (planes, ids)
}

type PatchPair = [usize; 2];
type BoundaryLink = (u32, PatchPair);

fn boundaries(
    topology: &Topology,
    patches: &[usize],
    directed: &mut [Vec<(u32, u32)>],
    links: &mut [Vec<BoundaryLink>],
) -> Option<()> {
    for edge in topology.edges() {
        let [a, b] = topology.incidences(edge) else {
            return None;
        };
        let [pa, pb] = [patches[a.face], patches[b.face]];
        if pa == pb {
            continue;
        }
        directed[pa].push((a.from, a.to));
        directed[pb].push((b.from, b.to));
        let pair = [pa.min(pb), pa.max(pb)];
        links[a.from as usize].push((a.to, pair));
        links[a.to as usize].push((a.from, pair));
    }
    Some(())
}

fn redundant_point(a: Point, b: Point, c: Point, tolerance: f64) -> bool {
    let ac = subtract(c, a);
    let ab = subtract(b, a);
    let projection = dot(ab, ac);
    projection > 0.0 && projection < dot(ac, ac) && length(cross(ac, ab)) <= tolerance * length(ac)
}

fn shared_corners(
    positions: &[[f32; 3]],
    links: &[Vec<BoundaryLink>],
    tolerance: f64,
) -> Vec<bool> {
    let point = |v: u32| positions[v as usize].map(f64::from);
    let mut keep: Vec<_> = links
        .iter()
        .enumerate()
        .map(|(vertex, list)| match list.as_slice() {
            &[(a, first), (c, second)] if first == second => {
                !redundant_point(point(a), point(vertex as u32), point(c), tolerance)
            }
            _ => true,
        })
        .collect();
    // Check each whole replacement segment so small local turns cannot accumulate
    // into a material change between the two retained endpoints.
    let mut visited = vec![false; links.len()];
    for start in 0..links.len() {
        if !keep[start] {
            continue;
        }
        for &(next, _) in &links[start] {
            let mut chain = Vec::new();
            let (mut previous, mut vertex) = (start as u32, next);
            while !keep[vertex as usize] && !visited[vertex as usize] {
                visited[vertex as usize] = true;
                chain.push(vertex);
                let choices = &links[vertex as usize];
                let next = if choices[0].0 == previous {
                    choices[1].0
                } else {
                    choices[0].0
                };
                (previous, vertex) = (vertex, next);
            }
            if chain
                .iter()
                .any(|&v| !redundant_point(point(start as u32), point(v), point(vertex), tolerance))
            {
                for v in chain {
                    keep[v as usize] = true;
                }
            }
        }
    }
    for (vertex, was_visited) in visited.into_iter().enumerate() {
        if !was_visited {
            keep[vertex] = true;
        }
    }
    keep
}

fn trace_loops(edges: &[(u32, u32)], keep: &[bool]) -> Option<Vec<Vec<u32>>> {
    let mut outgoing = BTreeMap::new();
    let mut incoming = BTreeSet::new();
    for &(from, to) in edges {
        if outgoing.insert(from, to).is_some() || !incoming.insert(to) {
            return None;
        }
    }
    let mut loops = Vec::new();
    while let Some((&start, _)) = outgoing.first_key_value() {
        let mut chain = Vec::new();
        let mut vertex = start;
        loop {
            if keep[vertex as usize] {
                chain.push(vertex);
            }
            vertex = outgoing.remove(&vertex)?;
            if vertex == start {
                break;
            }
        }
        if chain.len() < 3 {
            return None;
        }
        loops.push(chain);
    }
    Some(loops)
}

fn area2(loop_points: &[[f64; 2]]) -> f64 {
    loop_points
        .iter()
        .zip(loop_points.iter().cycle().skip(1))
        .map(|(a, b)| a[0] * b[1] - a[1] * b[0])
        .sum()
}


fn triangulate(
    plane: &Plane,
    positions: &[[f32; 3]],
    mut loops: Vec<Vec<u32>>,
) -> Option<Vec<[u32; 3]>> {
    let mut projected = plane.project(positions, &loops);
    let areas: Vec<_> = projected
        .iter()
        .map(|loop_points| area2(loop_points))
        .collect();
    let (outer, &outer_area) = areas
        .iter()
        .enumerate()
        .max_by(|a, b| a.1.abs().total_cmp(&b.1.abs()))?;
    // The largest loop is the outer contour; every other loop is a hole.
    // Traced loop orientation can flip with seam jitter (a tiny hole loop
    // arriving counter-clockwise), so orient explicitly: outer
    // counter-clockwise, holes clockwise, then triangulate.
    let expected_area: f64 = outer_area.abs()
        - areas
            .iter()
            .enumerate()
            .map(|(index, &area)| if index == outer { 0.0 } else { area.abs() })
            .sum::<f64>();
    if expected_area <= 0.0 {
        return None;
    }
    for (index, (points, chain)) in projected.iter_mut().zip(loops.iter_mut()).enumerate() {
        let flip = if index == outer {
            areas[index] < 0.0
        } else {
            areas[index] > 0.0
        };
        if flip {
            points.reverse();
            chain.reverse();
        }
    }
    projected.swap(0, outer);
    loops.swap(0, outer);

    let mut flat = Vec::new();
    let mut vertices = Vec::new();
    let mut holes = Vec::new();
    for (index, (points, indices)) in projected.iter().zip(loops).enumerate() {
        if index != 0 {
            holes.push(vertices.len());
        }
        for point in points {
            flat.extend(point);
        }
        vertices.extend(indices);
    }
    let indices = earcutr::earcut(&flat, &holes, 2).ok()?;
    let mut faces = Vec::new();
    let mut triangle_area = 0.0;
    for f in indices.chunks_exact(3) {
        let points = [f[0], f[1], f[2]].map(|i| [flat[2 * i], flat[2 * i + 1]]);
        let area = area2(&points);
        if area == 0.0 {
            return None;
        }
        triangle_area += area.abs();
        let mut face = [vertices[f[0]], vertices[f[1]], vertices[f[2]]];
        if area < 0.0 {
            face.swap(1, 2);
        }
        faces.push(face);
    }
    ((triangle_area - expected_area).abs() <= expected_area * 1e-6).then_some(faces)
}

/// Accept a complete replacement only if all patches share the same chains and
/// the exported mesh matches the original topology and geometry constraints.
pub fn simplify(mesh: &mut IndexedMesh) -> Option<IndexedMesh> {
    let reference = inspect(mesh);
    simplify_checked(mesh, &reference).ok()
}

/// Simplify against `reference`, reporting why a candidate was rejected.
pub(crate) fn simplify_checked(
    mesh: &mut IndexedMesh,
    reference: &Metrics,
) -> Result<IndexedMesh, Rejection> {
    if reference.defects != Default::default() {
        return Err(Rejection::Topology);
    }
    simplify_impl(mesh, reference)
}

/// Repair-mode simplification: allows a defective reference and accepts a
/// candidate only when the topology validator proves no defect category
/// worsened and the geometry matches `validate_candidate` tolerances. Clean
/// closed inputs keep using [`simplify_checked`].
pub(crate) fn simplify_repair(
    mesh: &mut IndexedMesh,
    reference: &Metrics,
) -> Result<IndexedMesh, Rejection> {
    simplify_impl(mesh, reference)
}

fn simplify_impl(mesh: &mut IndexedMesh, reference: &Metrics) -> Result<IndexedMesh, Rejection> {
    let diagonal = reference.bounds.ok_or(Rejection::Bounds)?.diagonal();
    let positions = mesh.positions().to_vec();
    let triangles: Vec<_> = mesh
        .faces()
        .iter()
        .map(|f| f.map(|v| positions[v as usize].map(f64::from)))
        .collect();
    let topology = mesh.topology();
    // f32 coordinates near a model of this size quantize to eps * coordinate
    // magnitude, so an origin-far patch (the ring at x = -8 has coordinates
    // around 10 with a 9.5e-7 ulp) needs a few ulps of slack; half an ulp of
    // the diagonal alone splits one planar cap into separate patches.
    let tolerance = diagonal.max(1.0) * f64::from(f32::EPSILON) * 2.0;
    let (planes, ids) = patches(&triangles, topology, tolerance);
    let mut directed = vec![Vec::new(); planes.len()];
    let mut links = vec![Vec::new(); positions.len()];
    boundaries(topology, &ids, &mut directed, &mut links).ok_or(Rejection::Topology)?;
    let keep = shared_corners(&positions, &links, tolerance);
    let mut candidate = Vec::new();
    for (plane, edges) in planes.iter().zip(directed) {
        let loops = trace_loops(&edges, &keep).ok_or(Rejection::Topology)?;
        candidate.extend(triangulate(plane, &positions, loops).ok_or(Rejection::Topology)?);
    }
    if candidate.len() >= triangles.len() {
        return Err(Rejection::NoProgress);
    }
    let mut candidate = IndexedMesh::new(positions, candidate).map_err(|_| Rejection::Topology)?;
    // Earcut can fold a triangle when a tiny hole is nearly degenerate; settle
    // the candidate (orientation, duplicates, incident faces, slivers) before
    // judging it against the reference. Settling may also collapse a sliver
    // and change geometry slightly, so when the settled candidate fails the
    // simplification tolerances but the unsettled triangulation passes, keep
    // the unsettled one: the missing settles then were not folds, and the
    // simplification tolerances are the contract.
    let unsettled = IndexedMesh::new(candidate.positions().to_vec(), candidate.faces().to_vec())
        .map_err(|_| Rejection::Topology)?;
    crate::mesh_repair::settle(&mut candidate);
    if validate_candidate(reference, &inspect(&mut candidate)).is_ok() {
        return Ok(candidate);
    }
    let mut unsettled = unsettled;
    validate_candidate(reference, &inspect(&mut unsettled))?;
    Ok(unsettled)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(bytes: &[u8]) -> IndexedMesh {
        let mut words = bytes
            .chunks_exact(4)
            .map(|w| u32::from_le_bytes(w.try_into().unwrap()));
        let coordinate_count = words.next().unwrap() as usize;
        let index_count = words.next().unwrap() as usize;
        let positions: Vec<_> = words
            .by_ref()
            .take(coordinate_count)
            .map(f32::from_bits)
            .collect();
        let indices: Vec<_> = words.collect();
        assert_eq!(indices.len(), index_count);
        IndexedMesh::from_flat(&positions, &indices).unwrap()
    }

    #[test]
    fn triangulates_a_concave_patch_with_a_hole() {
        let positions = [
            [0.0, 0.0, 0.0],
            [4.0, 0.0, 0.0],
            [4.0, 2.0, 0.0],
            [2.0, 2.0, 0.0],
            [2.0, 4.0, 0.0],
            [0.0, 4.0, 0.0],
            [0.5, 0.5, 0.0],
            [0.5, 1.5, 0.0],
            [1.5, 1.5, 0.0],
            [1.5, 0.5, 0.0],
        ];
        let plane = Plane {
            origin: [0.0; 3],
            normal: [0.0, 0.0, 1.0],
        };
        let faces = triangulate(
            &plane,
            &positions,
            vec![vec![6, 7, 8, 9], vec![0, 1, 2, 3, 4, 5]],
        )
        .unwrap();
        let geometry = inspect(&mut IndexedMesh::new(positions.to_vec(), faces).unwrap());
        assert_eq!(geometry.area, 11.0);
        assert_eq!(geometry.defects.boundary_edges, 10);
        assert_eq!(geometry.defects.non_manifold_edges, 0);
        // A hole loop arriving counter-clockwise is re-oriented to clockwise
        // instead of rejecting the patch (seam jitter can flip loop winding).
        let reversed = triangulate(
            &plane,
            &positions,
            vec![vec![0, 1, 2, 3, 4, 5], vec![6, 9, 8, 7]],
        )
        .unwrap();
        let geometry = inspect(&mut IndexedMesh::new(positions.to_vec(), reversed).unwrap());
        assert_eq!(geometry.area, 11.0);
        assert_eq!(geometry.defects.non_manifold_edges, 0);
        // A loop identical to the outer contour leaves no area to cover.
        assert!(triangulate(
            &plane,
            &positions,
            vec![vec![0, 1, 2, 3, 4, 5], vec![0, 1, 2, 3, 4, 5]]
        )
        .is_none());
    }

    #[test]
    fn combines_noisy_faces_without_joining_disconnected_regions() {
        let positions = vec![
            [0.0, 0.0, 0.0],
            [1.0, 0.0, 0.0],
            [1.0, 1.0, 0.0],
            [0.0, 1.0, 0.0],
            [0.1, 0.1, 1e-8],
            [2.0, 0.0, 0.0],
            [3.0, 0.0, 0.0],
            [3.0, 1.0, 0.0],
        ];
        let faces = vec![[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4], [5, 6, 7]];
        let triangles: Vec<_> = faces
            .iter()
            .map(|f| {
                f.map(|v| {
                    let p: [f32; 3] = positions[v as usize];
                    p.map(f64::from)
                })
            })
            .collect();
        let mut mesh = IndexedMesh::new(positions, faces).unwrap();
        let (planes, ids) = patches(&triangles, mesh.topology(), 1e-7);
        assert_eq!(planes.len(), 2);
        assert!(ids[..4].iter().all(|&id| id == ids[0]));
        assert_ne!(ids[0], ids[4]);
    }

    #[test]
    fn repairs_a_four_incidence_seam_on_the_shallow_stud() {
        let mut mesh = fixture(include_bytes!("../fixtures/standard-stud-0.5.bin"));
        let face = mesh
            .faces()
            .iter()
            .copied()
            .find(|f| {
                f.iter()
                    .all(|&v| (mesh.positions()[v as usize][2] - 9.6).abs() < 1e-6)
            })
            .unwrap();
        let mut faces = mesh.faces().to_vec();
        faces.extend([face, [face[0], face[2], face[1]]]);
        mesh.replace_faces(faces).unwrap();
        assert_eq!(inspect(&mut mesh).defects.non_manifold_edges, 3);
        let mut cleaned = crate::mesh_repair::cleanup(mesh);
        assert_eq!(inspect(&mut cleaned).defects, Default::default());
        assert_eq!(cleaned.faces().len(), 210);
    }

    #[test]
    fn standard_stud_raw_fixtures() {
        for (overlap, bytes) in [
            (
                0.5,
                include_bytes!("../fixtures/standard-stud-0.5.bin").as_slice(),
            ),
            (
                1.0,
                include_bytes!("../fixtures/standard-stud-1.bin").as_slice(),
            ),
        ] {
            let mut raw = fixture(bytes);
            let metrics = inspect(&mut raw);
            let mut candidate = simplify(&mut raw)
                .unwrap_or_else(|| panic!("simplification failed at {overlap} mm"));
            let geometry = inspect(&mut candidate);
            assert_eq!(geometry.defects, Default::default());
            assert_eq!(validate_candidate(&metrics, &geometry), Ok(()));
            let (mut body, mut wall, mut cap) = (0, 0, 0);
            let mut facets = BTreeSet::new();
            for face in candidate.faces() {
                let [a, b, c] = face.map(|i| candidate.positions()[i as usize].map(f64::from));
                if [a, b, c].iter().all(|p| p[2] <= 9.6 + 1e-6) {
                    body += 1;
                } else if [a, b, c].iter().all(|p| (p[2] - 11.4).abs() <= 1e-6) {
                    cap += 1;
                } else {
                    wall += 1;
                    let normal = cross(subtract(b, a), subtract(c, a));
                    let angle = normal[1].atan2(normal[0]).rem_euclid(std::f64::consts::TAU);
                    facets.insert((angle * 48.0 / std::f64::consts::TAU).floor() as u32);
                }
            }
            println!("{overlap} mm: {body} body / {wall} wall / {cap} cap");
            assert_eq!(facets.len(), 48);
            assert!(wall + cap <= 150);
            assert!(body + wall + cap <= 220);
        }
    }
}
