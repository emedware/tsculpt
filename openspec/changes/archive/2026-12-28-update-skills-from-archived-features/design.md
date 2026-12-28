# Design

## Context

The repository has eight short task-oriented guides in `skills/`. The profiles guide describes the contour helper `loft()`. The current public facade also exposes `loftSolid()`, `planarFace()`, `textContour()`, and `frame()`. Press already has guides for these operations and the mesh-processing features. See the proposal for the reason to update the skills.

## Goals / Non-Goals

**Goals**

- Give agents a clear entry point for each recently shipped modeling workflow.
- Preserve the existing tessellation-first guidance and keep API names, signatures, and preconditions current.

## Decisions

- Review archive entries introduced during the December 25–28, 2026 audit window. Use Git history to find those entries and group their deltas by user workflow. Cover follow-up deltas alongside their base features, including loft correspondence, fillet selection, and topology repair. Group internal work such as preview caching and site deployment outside the skill update unless it changes a user instruction.
- Extend the existing guides so their current discovery paths still work. Put contour creation, curves, polygon editing, planar faces, and lofts in profiles. Put mirroring, arrays, local frames, and tessellation controls in primitives. Put solid shelling, hollowing, fillets, and chamfers in mechanical. Use validation for mesh inspection, processing, and repair, with a modeling cross-link for operations such as projection and thickening. Use parametric and export for control and CLI workflows. A separate guide per operation would increase the number of entry points for workflows that combine several operations.
- Use the archive to identify what shipped, the current public exports and CLI help for callable interfaces, and Press pages and demos for usage and constraints. Use concise examples where operation selection or input requirements are easy to misread. Full API walkthroughs already have a home in Press.

## Risks / Trade-offs

- Archived examples may predate follow-up changes. Verify signatures and defaults against the current public interface and check each example added to a guide.
- Closely related operations can be confused. Explain when to use the contour helper, solid loft, or planar face, and call out relevant mesh preconditions where users choose a repair or processing operation.
