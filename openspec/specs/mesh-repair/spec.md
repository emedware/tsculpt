# mesh-repair Specification

## Purpose

Provide predictable mesh repair behavior across the supported geometry workflows and their consumers.

## Requirements

### Requirement: Reliable mesh repair
The system SHALL satisfy the following observable behavior for supported inputs.

#### Scenario: Regression behavior
- **WHEN** users repair a solid with a simple concave planar hole and a locally reversed triangle
- **THEN** repair creates a nonoverlapping cap, consistent winding, and a report while leaving input unchanged

#### Scenario: Locally reversed triangles are re-oriented individually
- **WHEN** a connected solid contains a locally reversed triangle (neighbouring faces traverse shared edges in the same direction) with positive total signed volume
- **THEN** repair re-winds only the disagreeing faces, reports them in `reoriented`, and the repaired mesh has consistent orientation without flipping the whole solid

#### Scenario: Fully inside-out solid is flipped outward
- **WHEN** every triangle of a solid component is reversed (consistent local winding, negative signed volume)
- **THEN** repair flips the component outward, reports `normalsFlipped`, and the repaired mesh has positive signed volume

#### Scenario: Valid small triangles survive repair
- **WHEN** users repair a valid small solid whose triangles are individually tiny but non-degenerate (collinearity judged scale-independently, as in mesh validation)
- **THEN** no faces are removed as degenerate and the repaired mesh remains printable

#### Scenario: Unsuitable hole boundaries are skipped with diagnostics
- **WHEN** a hole boundary is non-planar, self-intersecting, ambiguous (a vertex with other than one incoming and one outgoing boundary edge), or does not trace as a single directed cycle
- **THEN** repair leaves that hole open, creates no cap for it, and reports the skip reason in `issues`; other fillable holes are still filled

#### Scenario: Invalid faces are dropped and reported, never thrown on
- **WHEN** users repair a mesh containing a face with an out-of-range or non-integer index, or referencing a non-finite vertex
- **THEN** repair completes without throwing, drops those faces, reports them in `issues`, and proceeds with the remaining faces

#### Scenario: Non-orientable and non-manifold components are preserved and reported distinctly
- **WHEN** a component cannot be oriented consistently (non-orientable), or an edge is shared by more than two faces (non-manifold)
- **THEN** repair leaves a non-orientable component's faces exactly as input and reports it as non-orientable, reports non-manifold edges separately without propagating orientation across them, and still applies the outward volume flip to an orientable component

#### Scenario: Source mesh is preserved
- **WHEN** users repair any mesh
- **THEN** the input mesh's faces and vectors are unchanged, caps reuse existing vertices (no new vertices are appended), and the returned report describes every action taken or skipped

### Requirement: Opt-in repair of additional boundary topology

Opt-in repair SHALL cap supported non-planar loops and separate unambiguous non-manifold fans while reporting unresolved cases and preserving the source mesh.

#### Scenario: Repair an unambiguous non-planar loop

- **WHEN** the caller opts in and the simple boundary admits a nonintersecting cap
- **THEN** repair closes the loop with consistently wound faces and reports the repair

### Requirement: Opt-in fan separation

Opt-in fan separation SHALL split independently manifold shells sharing a vertex or edge when the split is unambiguous.

#### Scenario: Separate touching closed shells

- **WHEN** two otherwise closed shells touch at a single indexed vertex and fan separation is enabled
- **THEN** the shells have separate topology and the repair report records the split

#### Scenario: Separate shells sharing an edge

- **WHEN** two otherwise closed shells share an indexed edge and the incident faces can be assigned unambiguously to the two shells
- **THEN** the repaired shells have distinct copies of the shared edge and are each manifold
