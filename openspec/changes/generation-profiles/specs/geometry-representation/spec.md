# Spec Delta

## MODIFIED Requirements

### Requirement: Sampling happens at construction

Curve and primitive samplers SHALL choose vertex counts when geometry is constructed, using explicit local sampling or resolved generation controls including baseline grain, chordal deviation, angular tolerance and sampled edge limits. Changing `generation.grain` after construction SHALL NOT change an existing contour or mesh; refining geometry SHALL require reconstructing it from source at the new density.

#### Scenario: Existing geometry is not re-sampled

- **WHEN** a circle contour is constructed while `generation.grain` is 1 and the global is later lowered to 0.1 without reconstructing it
- **THEN** the existing contour's vertex count is unchanged

#### Scenario: Finer grain produces more vertices

- **WHEN** the same circle or curve is reconstructed with a smaller `generation.grain` that increases the controlling count
- **THEN** the resulting polygon has more vertices

#### Scenario: Explicit segments control sampling

- **WHEN** a curve or shape constructor receives `segments`
- **THEN** the resulting vertex count follows that value instead of the grain estimate
