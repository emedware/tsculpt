# Design

## Context

Depends on modules and surfaces. The existing manufacturing entry point exposes generic-fdm-220, pla, calibration helpers and opt-in compensation. The manufacturing-profiles contract limits controls to reachable uses.

## Goals / Non-Goals

Deliver a printable-part workflow with no mandatory profile questions. Exclude slicer toolpaths, automatic printer control, UV processing and a replacement catalog.

## Decisions

### Keep import inexpensive

Attach a descriptor to the existing subpath. Show a collapsed group for discovery. A density read exposes material selection alone. Selecting Printable makes printer, material, process and check settings relevant. Keep calibration keyed by the existing process and feature context. A global preset mutation would affect sibling exports.

### Prepare the target

Use catalog defaults for the 0.4 mm nozzle and Standard 0.2 mm layer. Start Draft, Standard and Fine with respective layer heights of 0.28, 0.20 and 0.12 mm and suggested chord tolerances of 0.10, 0.05 and 0.03 mm. Treat these as initial FDM recommendations for the generic setup, benchmark before release and expose effective overrides. Keep grain and explicit segments compatible. Store finish labels externally by surface identity for inspection only.

Use existing compensation records to detect repeated application and duplicate slicer corrections. Apply feature corrections at their modeling stage and build-axis corrections after placement. Keep nominal dimensions for comparison. Validate final health, oriented bounds, wall and feature limits and configured overhang guidance. Block invalid solids or exceeded volume. Report unresolved analysis and advisory limits as warnings with locations. Reuse STL and 3MF writers so format choice alone never activates compensation.

## Risks / Trade-offs

Incorrect scale → convert declared model units to millimetres once and expose the assumption for unitless input. Costly analysis → run on the prepared target and cache by profile and geometry.

## Migration Plan

Expose the descriptor alongside current helper exports. Verify legacy direct calls against baseline meshes. Removing the descriptor restores the standalone helpers.

## Future specialization

Keep tsculpt/manufacturing and its existing helper exports intact. Group printing controls, operations and checks under the printable target inside the current descriptor. Keep catalog and calibration access independent of that target. Future processes can contribute sibling targets through module slots without acquiring printer controls. No new printing subpath or additional process ships here.
