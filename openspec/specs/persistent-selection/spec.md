# persistent-selection Specification

## Purpose

Support persistent face, edge and vertex selection consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Persistent face, edge and vertex selection

The public API SHALL name faces, edges and vertices in sculpt code. Track them across parameter edits and report lost or ambiguous references after splits or merges.

#### Scenario: Persistent face, edge and vertex selection in use

- **WHEN** a named rim is resampled at twice the resolution
- **THEN** the selector returns the same geometric loop with its new edges

#### Scenario: Additional behavior for persistent selection

- **WHEN** a named vertex disappears after trimming
- **THEN** the selector reports a lost reference without redirecting it

### Requirement: Invalid or unresolved inputs

When a face splits into two indistinguishable descendants, the operation SHALL report ambiguity and both candidates instead of silently choosing one.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** a face splits into two indistinguishable descendants
- **THEN** the operation must report ambiguity and both candidates instead of silently choosing one.
