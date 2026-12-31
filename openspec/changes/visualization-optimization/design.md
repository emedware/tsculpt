# Design

## Context

After visualization-module, use its scene snapshot and GLB writer together with core decimateMeshDetailed. The existing reducer can stop short to preserve manifold topology.

## Goals / Non-Goals

Offer optional delivery variants to all scenes. Keep collision generation, game engines and runtime LOD switching outside this provider.

## Decisions

Require visualization through the descriptor graph. Contribute settings, a preparation step and diagnostics scoped to its target. Default to disabled. A single budget produces one variant. Multiple named budgets produce separate files with stable suffixes, avoiding viewer-specific LOD extensions. Reject duplicate normalized suffixes and path separators before processing.

Use unique stored triangle counts so repeated nodes share geometry. Allocate each budget proportionally by source face count with deterministic remainder assignment by mesh ID. Leave meshes below their allocation intact. Protect at least one face per nonempty resource and report any shortfall. Compute each variant directly from the immutable source to avoid accumulating error. Reuse attribute propagation and protect boundaries and discontinuities. Refresh derived normals after collapse while respecting hard edges.

Pass named scenes to the shared output lifecycle. Inspect counts per level and stage the entire encoded set before download. Never register another GLB writer.

## Risks / Trade-offs

Multiple variants increase memory → prepare sequentially and release temporary maps. Unsupported topology → report the failing resource and level without silently repairing it.

## Migration Plan

Ship the optional subpath independently. Removing its import restores parent-only delivery. Keep saved child options dormant when the provider is absent.
