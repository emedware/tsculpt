# Spec Delta

## Purpose
Compose reusable geometry and inspect independent states without domain modules.

## ADDED Requirements

### Requirement: Instance hierarchy
tsculpt/scenes SHALL allow named definitions, stable instance IDs and single-parent nodes with finite invertible local transforms. It SHALL reject duplicate IDs, missing references, multiple parents and cycles with the offending path. Browser and CLI SHALL agree on world placements.

#### Scenario: Two storeys
- **WHEN** each floor places the same window definition
- **THEN** two selectable instances reference one geometry and each world transform includes its floor

#### Scenario: Invalid hierarchy
- **WHEN** A contains B and B contains A
- **THEN** the error includes both IDs before any partial result is displayed

### Requirement: Named views
Scenes SHALL provide orthographic and perspective cameras, named views and inherited visibility without loading manufacturing or visualization. An active view SHALL be inspectable with ordinary viewer shading.

#### Scenario: Hidden group
- **WHEN** a floor is hidden in one view
- **THEN** all descendants are hidden in that view and other views retain their visibility

### Requirement: Repeatable sequences
Ordered states SHALL address instance IDs and carry visibility, local pose overrides, explode offsets and selected views. Selecting a state directly SHALL produce the same result as stepping through the sequence. Base placements and shared definitions SHALL remain immutable.

#### Scenario: Revisit a step
- **WHEN** an exploded state is opened twice after jumping to the end
- **THEN** its displacement is applied once and assembly coordinates are unchanged

#### Scenario: Stale reference
- **WHEN** a referenced instance disappears after editing
- **THEN** the affected state identifies the missing ID without applying the override to a different part
