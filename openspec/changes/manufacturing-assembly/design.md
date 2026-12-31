# Design

## Context

Assembly checks measure insertion and rotation, and multipart export distinguishes assembly and print poses. Neither defines an authored instruction sequence.

## Goals / Non-Goals

Create deterministic illustrated instructions. Defer automatic sequencing, animation, dedicated PDF encoding and photorealistic rendering.

## Decisions

### Compose providers

Declare both required providers through the module graph. Bind an assembly representation to an isolated guide instance. Resolve immutable scene states and author-supplied step IDs in order. Collect introduced physical instances by definition, optionally including explicitly listed initial parts. Treat connections, highlights and arrows as references. Validate references and duplicate introductions before projection. Allow partial guides without counting unrelated scene objects. Only run requested assembly checks on physical placements.

### Prepare once for viewing and print

Compute visibility from the cumulative introduced set and state visibility. Project through the selected camera, clipping to the page. Use depth-aware outlines and a second visual cue such as hatching for new parts. Project arrows and labels from instance anchors. Reuse prepared page primitives for interactive inspection and SVG. Browser navigation changes the inspected page only.

Emit index.html with print page breaks, deterministic step filenames and inventory.json grouped by definition with instance IDs. Escape text, disallow active markup and use local relative resources only. Stage through the shared artifact publisher. Browser print can produce PDF without a separate PDF dependency.

## Risks / Trade-offs

Occlusion → allow authored offsets and view overrides. Unresolved assembly checks → show per-step warnings on screen and in print.

## Migration Plan

Add a separate optional subpath. Test without visualization and with both providers present. Removing the guide import restores existing targets.
