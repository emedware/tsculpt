use std::cell::Cell;

use super::clipping::{is_coplanar_with, Boundary};
use super::geometry::{bbox_diagonal, v3_dot, Plane};
use super::Polygon;

/// Depth cap for the splitter-tree recursion.
///
/// A convex shell needs one node per supporting plane, so a 48-segment
/// cylinder is ~50 deep and a 48-segment ring (outer + inner walls, caps) is
/// ~100 deep. Exceeding the cap drops the remaining subtree, which makes
/// `clip_polygons` misclassify every polygon routed there (lost volume and
/// boundary seams), so the cap must cover faceted shells with holes.
const MAX_BSP_DEPTH: usize = 512;

thread_local! {
    /// Subtrees dropped by [`MAX_BSP_DEPTH`] since the last reset. Reduction
    /// diagnostics read this counter so a truncated build is reported instead
    /// of only appearing in the debug trace log.
    static TRUNCATIONS: Cell<usize> = const { Cell::new(0) };
}

fn record_truncation() {
    TRUNCATIONS.with(|count| count.set(count.get() + 1));
}

/// Reset the truncation counter before a measured reduction.
pub fn reset_truncations() {
    TRUNCATIONS.with(|count| count.set(0));
}

/// Read the truncation count and reset it to zero.
pub fn take_truncations() -> usize {
    TRUNCATIONS.with(|count| count.replace(0))
}

// ── BSP Node ──

pub struct BspNode {
    plane: Plane,
    front: Option<Box<BspNode>>,
    back: Option<Box<BspNode>>,
}

/// True when a triangle is thinner than `width_tol` at its smallest altitude.
/// Splitting near-coplanar polygons can emit paper-thin slivers whose computed
/// plane normal is unstable; recursing on those slivers can grow the tree
/// without bound (each split shaving another sliver). Polygons below the
/// model-scale tolerance are ignored while building the tree.
fn is_sliver(poly: &Polygon, width_tol: f32) -> bool {
    let [a, b, c] = poly.vertices.map(|v| v.map(f64::from));
    let edge = |p: [f64; 3], q: [f64; 3]| {
        let e = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
        ([e[0], e[1], e[2]], e[0] * e[0] + e[1] * e[1] + e[2] * e[2])
    };
    let (ab, ab2) = edge(a, b);
    let (ac, ac2) = edge(a, c);
    let (_, bc2) = edge(b, c);
    let cross = [
        ab[1] * ac[2] - ab[2] * ac[1],
        ab[2] * ac[0] - ab[0] * ac[2],
        ab[0] * ac[1] - ab[1] * ac[0],
    ];
    let cross2 = cross[0] * cross[0] + cross[1] * cross[1] + cross[2] * cross[2];
    let max_edge2 = ab2.max(ac2).max(bc2);
    let tol = f64::from(width_tol);
    cross2 <= tol * tol * max_edge2
}

fn prune_slivers(polygons: &mut Vec<Polygon>, width_tol: f32) {
    polygons.retain(|poly| !is_sliver(poly, width_tol));
}

impl BspNode {
    fn build_with_depth(
        mut polygons: Vec<Polygon>,
        depth: usize,
        width_tol: f32,
    ) -> Option<Box<BspNode>> {
        if polygons.is_empty() {
            return None;
        }
        prune_slivers(&mut polygons, width_tol);
        if polygons.is_empty() {
            return None;
        }
        if depth > MAX_BSP_DEPTH {
            record_truncation();
            return None;
        }
        let plane = polygons[0].plane;
        let mut front_polys = Vec::new();
        let mut back_polys = Vec::new();
        for poly in polygons {
            // Skip polygons lying on the splitter plane: `split` routes
            // same-normal coplanar faces to the front bucket, so recursing
            // into them would just re-split against this same plane until
            // MAX_BSP_DEPTH, truncating the subtree below it. The plane
            // itself is stored on this node, so classification is unaffected.
            if is_coplanar_with(&poly, &plane) {
                continue;
            }
            let (f, b, _) = poly.split(&plane);
            front_polys.extend(f);
            back_polys.extend(b);
        }
        Some(Box::new(BspNode {
            plane,
            front: Self::build_with_depth(front_polys, depth + 1, width_tol),
            back: Self::build_with_depth(back_polys, depth + 1, width_tol),
        }))
    }
    pub(super) fn build(polygons: Vec<Polygon>) -> Option<Box<BspNode>> {
        let width_tol = (bbox_diagonal(&polygons) * 1e-5).max(super::geometry::EPSILON);
        Self::build_with_depth(polygons, 0, width_tol)
    }

    /// Build a BSP tree with diagnostic logging
    pub fn build_with_log(polygons: Vec<Polygon>, log: &mut String) -> Option<Box<BspNode>> {
        let width_tol = (bbox_diagonal(&polygons) * 1e-5).max(super::geometry::EPSILON);
        Self::build_with_depth_log(polygons, 0, log, width_tol)
    }

    fn build_with_depth_log(
        mut polygons: Vec<Polygon>,
        depth: usize,
        log: &mut String,
        width_tol: f32,
    ) -> Option<Box<BspNode>> {
        use std::fmt::Write;
        if polygons.is_empty() {
            return None;
        }
        prune_slivers(&mut polygons, width_tol);
        if polygons.is_empty() {
            return None;
        }
        if depth > MAX_BSP_DEPTH {
            record_truncation();
            let _ = writeln!(
                log,
                "  BSP build HIT MAX DEPTH ({}), dropping {} polys",
                MAX_BSP_DEPTH,
                polygons.len()
            );
            return None;
        }
        let plane = polygons[0].plane;
        let mut front_polys = Vec::new();
        let mut back_polys = Vec::new();
        for poly in &polygons {
            // Same coplanar skip as build_with_depth (see there).
            if is_coplanar_with(poly, &plane) {
                continue;
            }
            let (f, b, _) = poly.split(&plane);
            front_polys.extend(f);
            back_polys.extend(b);
        }
        let _ = writeln!(
            log,
            "  BSP build depth={}: splitter norm=({:.3},{:.3},{:.3}), front={} back={}",
            depth,
            plane.0[0],
            plane.0[1],
            plane.0[2],
            front_polys.len(),
            back_polys.len()
        );
        Some(Box::new(BspNode {
            plane,
            front: Self::build_with_depth_log(front_polys, depth + 1, log, width_tol),
            back: Self::build_with_depth_log(back_polys, depth + 1, log, width_tol),
        }))
    }

    pub fn clip_polygons(
        &self,
        polygons: &[Polygon],
        keep_inside: bool,
        boundary: Boundary,
    ) -> Vec<Polygon> {
        if polygons.is_empty() {
            return vec![];
        }
        let mut front = Vec::new();
        let mut back = Vec::new();
        for poly in polygons {
            if is_coplanar_with(poly, &self.plane) {
                // Classify ownership on this plane, then let the chosen
                // subtree trim the fragment against the remaining planes.
                if boundary.keeps(v3_dot(&poly.plane.0, &self.plane.0)) == keep_inside {
                    back.push(poly.clone());
                } else {
                    front.push(poly.clone());
                }
            } else {
                let (f, b, _) = poly.split(&self.plane);
                front.extend(f);
                back.extend(b);
            }
        }
        let mut result = Vec::new();
        if let Some(node) = &self.front {
            result.extend(node.clip_polygons(&front, keep_inside, boundary));
        } else if !keep_inside {
            result.extend(front);
        }
        if let Some(node) = &self.back {
            result.extend(node.clip_polygons(&back, keep_inside, boundary));
        } else if keep_inside {
            result.extend(back);
        }
        result
    }
}
