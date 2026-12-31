# Spec Delta

## Purpose
Offer optional levels of detail for any visualization scene.

## ADDED Requirements

### Requirement: Opt-in composition
Importing tsculpt/visualization/optimization SHALL resolve visualization once and contribute its own Optimization group under that target. Until enabled, the default single output SHALL be unchanged. Other targets SHALL remain unaffected.

#### Scenario: Standalone child import
- **WHEN** only the optimization entry point is imported
- **THEN** one visualization target is available and no reduction runs until requested

#### Scenario: Reload
- **WHEN** the child import is removed while the parent remains
- **THEN** its controls and checks disappear and the parent still exports the original scene

### Requirement: Independent levels
Each requested level SHALL use a unique safe name and positive integer triangle budget across unique mesh resources. Derive each independently from the reference scene. Preserve hierarchy, instance reuse, transforms, boundary loops, topology, surface and material boundaries, UV seams and hard shading edges. Report requested and achieved counts and warn on protected shortfalls.

#### Scenario: Repeated window
- **WHEN** ten nodes share one window mesh
- **THEN** each level stores one reduced window mesh and retains all ten placements

#### Scenario: Budget too low
- **WHEN** a further collapse would cross a UV seam
- **THEN** the seam survives and both counts accompany the warning

### Requirement: Checked delivery
Both hosts SHALL validate all levels before releasing any files, producing one deterministically named GLB per requested level with the parent writer.

#### Scenario: Invalid sibling
- **WHEN** the second level lacks required UVs
- **THEN** the error identifies the level and region and neither file is published

#### Scenario: Level independence
- **WHEN** a middle level is removed
- **THEN** decoded geometry and names of the remaining levels are unchanged
