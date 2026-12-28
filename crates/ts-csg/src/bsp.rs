//! Boolean operations on triangle meshes.

mod cap;
mod clipping;
mod geometry;
mod hull;
mod mesh;
mod tree;

#[cfg(test)]
mod tests;

pub(crate) use clipping::Boundary;
pub use geometry::Polygon;
pub use hull::convex_hull;
pub(crate) use mesh::arrays_to_polygons;
pub use mesh::polygons_to_arrays;
pub use tree::{reset_truncations, take_truncations, BspNode};

use cap::{planar_intersection, planar_truncation_cap, single_crossing_plane};
use clipping::{
    clip_inside_convex, clip_inside_solid, clip_outside_convex, is_convex_polys,
    split_into_components,
};
use geometry::{Tri, V3};
use mesh::closed_mesh;

pub fn csg_union(va: &[V3], fa: &[Tri], vb: &[V3], fb: &[Tri]) -> (Vec<V3>, Vec<Tri>) {
    let polys_a = arrays_to_polygons(va, fa);
    let polys_b = arrays_to_polygons(vb, fb);
    // Empty operands (e.g. a chained disjoint intersection): A∪∅ = A.
    // Must precede the convex dispatch — an empty operand is vacuously
    // "convex" and would enter the clip with zero planes.
    if polys_a.is_empty() {
        return polygons_to_arrays(&polys_b);
    }
    if polys_b.is_empty() {
        return polygons_to_arrays(&polys_a);
    }
    if is_convex_polys(&polys_a) && is_convex_polys(&polys_b) {
        // Convex operands: keep each surface outside the other solid.
        // Coincident-boundary fragments survive on the A side only, so
        // A∪A keeps its boundary exactly once.
        let mut result = clip_outside_convex(&polys_a, &polys_b, Boundary::Same);
        result.extend(clip_outside_convex(&polys_b, &polys_a, Boundary::Neither));
        return polygons_to_arrays(&result);
    }
    let tree_b = BspNode::build(polys_b.clone());
    let tree_a = BspNode::build(polys_a.clone());
    let mut result = Vec::new();
    if let Some(ref bsp_b) = tree_b {
        result.extend(bsp_b.clip_polygons(&polys_a, false, Boundary::Same));
    } else {
        result.extend(polys_a);
    }
    if let Some(ref bsp_a) = tree_a {
        result.extend(bsp_a.clip_polygons(&polys_b, false, Boundary::Neither));
    } else {
        result.extend(polys_b);
    }
    polygons_to_arrays(&result)
}

pub fn csg_intersection(va: &[V3], fa: &[Tri], vb: &[V3], fb: &[Tri]) -> (Vec<V3>, Vec<Tri>) {
    let polys_a = arrays_to_polygons(va, fa);
    let polys_b = arrays_to_polygons(vb, fb);
    // A∩∅ = ∅ (see csg_union: empty must not enter the convex dispatch).
    if polys_a.is_empty() || polys_b.is_empty() {
        return (Vec::new(), Vec::new());
    }
    let convex_a = is_convex_polys(&polys_a);
    let convex_b = is_convex_polys(&polys_b);
    if convex_a && convex_b {
        // Convex operands: keep each surface inside the other solid.
        // A's coincident (same-normal) boundary is retained — this is what
        // supplies the closed faces of a coplanar partial overlap; B's is
        // dropped to avoid duplicating A's coincident faces.
        let mut result = clip_inside_convex(&polys_a, &polys_b, true);
        result.extend(clip_inside_convex(&polys_b, &polys_a, false));
        return polygons_to_arrays(&result);
    }
    // One convex operand with a single plane crossing the other:
    // derived-cap path (see planar_intersection).
    if convex_b {
        if let Some(result) = planar_intersection(&polys_a, &polys_b) {
            return result;
        }
    }
    if convex_a {
        if let Some(result) = planar_intersection(&polys_b, &polys_a) {
            return result;
        }
    }
    let tree_b = BspNode::build(polys_b.clone());
    let tree_a = BspNode::build(polys_a.clone());
    let mut result = Vec::new();
    if let Some(ref bsp_b) = tree_b {
        result.extend(bsp_b.clip_polygons(&polys_a, true, Boundary::Same));
    }
    if let Some(ref bsp_a) = tree_a {
        result.extend(bsp_a.clip_polygons(&polys_b, true, Boundary::Neither));
    }
    polygons_to_arrays(&result)
}

pub fn csg_difference(va: &[V3], fa: &[Tri], vb: &[V3], fb: &[Tri]) -> (Vec<V3>, Vec<Tri>) {
    let polys_a = arrays_to_polygons(va, fa);
    let polys_b = arrays_to_polygons(vb, fb);

    // Empty operands: A\∅ = A, ∅\B = ∅. (An empty cutter is vacuously
    // "convex" and would otherwise enter the convex dispatch.)
    if polys_b.is_empty() {
        return polygons_to_arrays(&polys_a);
    }
    if polys_a.is_empty() {
        return (Vec::new(), Vec::new());
    }

    if is_convex_polys(&polys_b) {
        // Single convex cutter — use half-space clipping. Hole walls use
        // the strict inside clip: B's faces coincident with A's boundary
        // are boundary of the result already via the A side, and emitting
        // them flipped would resurrect the removed interior block.
        let mut result = clip_outside_convex(&polys_a, &polys_b, Boundary::Opposite);
        // Cap construction mutates the retained surface. Keep the original
        // for the generic fallback, copying only for single-plane cuts.
        if let Some(plane) = single_crossing_plane(&polys_a, &polys_b) {
            let mut retained = result.clone();
            if let Some(cap) = planar_truncation_cap(&mut retained, &polys_a, plane, true) {
                retained.extend(cap);
                if let Some(mesh) = closed_mesh(&retained) {
                    return mesh;
                }
            }
        }
        result.extend(
            clip_inside_solid(&polys_b, &polys_a)
                .into_iter()
                .map(|p| p.flip()),
        );
        if let Some(mesh) = closed_mesh(&result) {
            return mesh;
        }
        // Neither convex cap path is closed/manifold for this source; let
        // the generic BSP difference below handle it.
    }

    // Non-convex cutter — try decomposing into connected components
    let components = split_into_components(&polys_b);
    if components.len() > 1 {
        // A \ (B1 ∪ B2 ∪ ...) = (...(A \ B1) \ B2) \ ...
        // Components are geometrically ordered (split_into_components), so
        // this sequence — and therefore the result — is deterministic.
        // (A fully sequential variant that added each component's walls
        // against the intermediate solid was measured and rejected: it
        // produced more faces and no fewer boundary edges, because the
        // wall clip against a holed solid goes through the BSP tree.)
        let mut remaining_a = polys_a.clone();
        for comp in &components {
            if is_convex_polys(comp) {
                let result = clip_outside_convex(&remaining_a, comp, Boundary::Opposite);
                remaining_a = result;
            } else {
                // Non-convex component — fall back to BSP for this step
                let tree = BspNode::build(comp.clone());
                if let Some(ref bsp) = tree {
                    remaining_a = bsp.clip_polygons(&remaining_a, false, Boundary::Opposite);
                }
            }
        }
        // Add hole walls (clip cutter inside original A, flip). Rim seams
        // against the retained surface are closed by the scale-aware
        // weld/T-junction stitch in polygons_to_arrays.
        let tree_a = BspNode::build(polys_a.clone());
        for comp in &components {
            if is_convex_polys(comp) {
                remaining_a.extend(
                    clip_inside_solid(comp, &polys_a)
                        .into_iter()
                        .map(|p| p.flip()),
                );
            } else if let Some(ref bsp_a) = tree_a {
                remaining_a.extend(
                    bsp_a
                        .clip_polygons(comp, true, Boundary::Neither)
                        .into_iter()
                        .map(|p| p.flip()),
                );
            }
        }
        return polygons_to_arrays(&remaining_a);
    }

    // Single non-convex component — fall back to BSP
    let tree_b = BspNode::build(polys_b.clone());
    let tree_a = BspNode::build(polys_a.clone());

    let mut result = Vec::new();
    if let Some(ref bsp_b) = tree_b {
        result.extend(bsp_b.clip_polygons(&polys_a, false, Boundary::Opposite));
    } else {
        result.extend(polys_a);
    }
    if let Some(ref bsp_a) = tree_a {
        result.extend(
            bsp_a
                .clip_polygons(&polys_b, true, Boundary::Neither)
                .into_iter()
                .map(|p| p.flip()),
        );
    }
    polygons_to_arrays(&result)
}
