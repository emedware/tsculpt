# Spec Delta

## Purpose
Explain assembly using placed parts, ordered steps and reusable technical illustrations.

## ADDED Requirements

### Requirement: Guide composition
tsculpt/manufacturing/assembly SHALL require scenes and manufacturing and contribute a distinct guide target. Each step SHALL have an ID, instruction, referenced scene state and introduced instance IDs. Optional annotations SHALL support arrows, labels and callouts. No printer selection or visual material SHALL be required.

#### Scenario: Fasteners
- **WHEN** one step introduces four instances of a screw and a later step references them
- **THEN** the inventory lists four screws once as a grouped quantity and later references do not increase the count

#### Scenario: Bad reference
- **WHEN** two steps introduce the same physical instance or a label points to a missing part
- **THEN** preparation blocks with the step and instance IDs

### Requirement: Interactive inspection
The guide SHALL support previous, next and direct selection. Each illustration SHALL distinguish newly introduced parts from prior parts, omit future additions and preserve the original assembly and print placements.

#### Scenario: Exploded placement
- **WHEN** a user returns to a shelf insertion step
- **THEN** the same camera, offset, arrow and highlighted shelf appear without moving the shelf in printable output

### Requirement: Guide delivery
Both hosts SHALL derive a printable HTML guide, numbered SVG illustrations and machine-readable inventory from the same validated steps. Missing required resources SHALL block the set. Requested assembly checks SHALL keep unresolved measurements visible.

#### Scenario: Print without textures
- **WHEN** a two-step guide is exported without visualization
- **THEN** two ordered illustrations, the guide and inventory open offline and match the inspected counts and placements

#### Scenario: Uncertain insertion
- **WHEN** the requested path check exhausts its sampling budget
- **THEN** the affected step warns that clearance remains unresolved
