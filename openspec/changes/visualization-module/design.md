# Design

## Context

Modules resolve contributions and run final checks. Geometry attributes preserve corner data independently of surface identity. The export workspace displays provider settings and inspected output.

## Goals / Non-Goals

Deliver a static scene suitable for presentation or downstream tools. Defer technical drawings, BIM semantics, rendering, animation, physics and engine conventions. Optional optimization owns simplification policy and multiple levels.

## Decisions

### Share resources

Wrap a single mesh in a default root. Store immutable resources separately from placement nodes and compose local transforms down the tree. Reject cycles and ambiguous parentage. Reuse identical mesh and material bindings across nodes. Different bindings can share accessors while using separate material groups. Flattening would discard placements and multiply repeated geometry.

### Resolve appearance

Bind materials to surface handles within the evaluated snapshot. Translate color, metallic, roughness and opacity to glTF metallic-roughness materials. Resolve supplied image references from project assets or provided bytes and embed supported PNG or JPEG data. Never fetch arbitrary URLs. Preserve corner UVs by default. Allow explicit model-plane projection with normalized extents and diagnose collapsed projections. Split encoded vertices at distinct position, normal and UV tuples while retaining geometric adjacency in the source.

### Encode the scene

Expose a prepared scene to optional module contributions before final validation. Keep the parent independent of all child imports. Group primitives by material, convert declared units to metres and axes to right-handed Y-up once, and account for reflected transforms when verifying winding. Show the unit assumption for unitless input. Encode cameras as glTF cameras and lights with KHR_lights_punctual when present. Write aligned GLB chunks and accessor bounds. Use one self-contained binary for the initial release.

## Risks / Trade-offs

Texture payloads and seams increase file size → reuse image resources and report encoded counts separately. Viewer light support varies → expose extension usage and test with an independent reader.

## Migration Plan

Publish the new subpath and descriptor together. Removing the descriptor restores the existing target list. No game-specific subpath has shipped or needs migration.
