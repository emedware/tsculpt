# Spec Delta

## ADDED Requirements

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
