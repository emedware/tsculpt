# Design

## Context

Core placements and multipart placement records already describe positions. Scene consumers additionally need shared resources, cameras and independent display states.

## Goals / Non-Goals

Offer a standalone scenes provider without a printer, texture system, timeline renderer or domain-specific assembly steps.

## Decisions

### Compose a graph of resources and a tree of placements

Use an ordinary module factory. Declare a scene representation, inspectors and view controls. Store one immutable evaluated resource per definition with separate instance IDs and a parent index. Reject cycles before deriving world transforms. Repeated geometry uses multiple placements rather than a node with ambiguous parents. Transfer each resource once and rebind surface slots per snapshot. Do not allocate scene tables for bare geometry.

### Resolve views independently

Save camera projection, transform and clipping ranges with named views. Validate finite values and positive ranges. Resolve inherited visibility with hidden ancestors taking precedence. A state starts from the base plus its named view, then applies explicit local overrides and parent-space explode offsets. Ordered state IDs define navigation only. An authoring helper may expand incremental changes into absolute states once. Avoid mutating shared nodes during playback. Preserve unresolved selections by instance ID.

Expose a read-only evaluated scene to optional consumers. The viewer owns camera controls and temporary highlights. Dispose them when switching entries. Base assembly, presentation and print poses remain separate.

## Risks / Trade-offs

Many states → share unchanged resources and store sparse overrides. Name collisions → resolve references by ID only.

## Migration Plan

Ship the optional subpath with worker serialization and basic viewer controls. Remove its descriptor to disable integration without touching ordinary model evaluation.
