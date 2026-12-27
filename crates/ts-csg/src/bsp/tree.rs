use super::clipping::{is_coplanar_with, Boundary};
use super::geometry::{v3_dot, Plane};
use super::Polygon;

const MAX_BSP_DEPTH: usize = 64;

// ── BSP Node ──

pub struct BspNode {
    plane: Plane,
    front: Option<Box<BspNode>>,
    back: Option<Box<BspNode>>,
}

impl BspNode {
    fn build_with_depth(polygons: Vec<Polygon>, depth: usize) -> Option<Box<BspNode>> {
        if polygons.is_empty() || depth > MAX_BSP_DEPTH {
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
            front: Self::build_with_depth(front_polys, depth + 1),
            back: Self::build_with_depth(back_polys, depth + 1),
        }))
    }
    pub(super) fn build(polygons: Vec<Polygon>) -> Option<Box<BspNode>> {
        Self::build_with_depth(polygons, 0)
    }

    /// Build a BSP tree with diagnostic logging
    pub fn build_with_log(polygons: Vec<Polygon>, log: &mut String) -> Option<Box<BspNode>> {
        Self::build_with_depth_log(polygons, 0, log)
    }

    fn build_with_depth_log(
        polygons: Vec<Polygon>,
        depth: usize,
        log: &mut String,
    ) -> Option<Box<BspNode>> {
        use std::fmt::Write;
        if polygons.is_empty() {
            return None;
        }
        if depth > MAX_BSP_DEPTH {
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
            front: Self::build_with_depth_log(front_polys, depth + 1, log),
            back: Self::build_with_depth_log(back_polys, depth + 1, log),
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
