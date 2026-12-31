# Design

## Context

The current rack builds triangles directly. src/integration/coat-rack-reference.ts also exercises a separate Boolean workload. Preserve both baselines. Other examples need stable interfaces from pending changes.

## Goals / Non-Goals

Demonstrate reusable public operations and independent part generation. Keep each script readable without hand-built triangles or example-specific kernel branches. Mechanical checks describe geometry only and make no load or sealing claims.

## Decisions

Use one sculpt file per object. Reconstruct part inputs from shared labels and nested groups. Separate print coordinates from assembly transforms. Keep illustrations, PCB envelopes and motion diagnostics out of printable exports. Supply a default and a non-default configuration per model using the parameter-file schema.

- Rack depends on parameter buckets, frames, planar faces, hole features, sewing, edge selection and loft correspondence. Freeze the current source before editing it. Retain the default hub and legacy labels and exports for CLI, benchmark and slider tests.
- LEGO uses one 4×2 layout for the brick and plate. Derive the shell, stud pattern and underside tubes from the same pitch, roof thickness and body height. Use public shell, pattern and tube operations without face-by-face construction or ad hoc Boolean offsets. Verify tube winding before relying on it and track any remaining kernel defect separately. Stack a brick and plate in the preview using their seating planes.
- Enclosure depends on shell, manufacturing profiles, mating fits, print joints, fastener seats, feature patterns, text and multipart export. Drive case and lid from a common perimeter and PCB datum. Group controls by dimensions, board, fastening, ventilation, appearance and manufacturing.
- Arm depends on local frames, geometric constraints, mating fits and assembly checks. Compose two pivot rotations and translations independently of printable link geometry. Check forward kinematics against a two-link planar reference and sample the motion path.
- Manifold depends on branching lofts, surface patches, surface sewing and section checks. Construct inner and outer junctions around the same branch frames. Join them at annular ports so material is closed and air passages remain open.

## Risks / Trade-offs

Version the rack baseline before any parameter migration. Use the paired protocol in press/docs/benchmarks.md. Compare section areas and connectivity rather than triangle order. Validate each printable body separately because assemblies can include distinct moving parts. Keep unsupported prerequisites visible as outstanding tasks instead of simulating them with private APIs.
