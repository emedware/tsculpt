# surface-sewing Specification

## Purpose

Support generic surface stitching and sewing consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Generic surface stitching and sewing
The public API SHALL join independently generated surfaces into watertight solids without Boolean operations. Reconcile boundary subdivisions within an explicit tolerance and report gaps, overlaps and ambiguous joins. Preserve intentional clearances.

#### Scenario: Generic surface stitching and sewing in use
- **WHEN** a six-panel cube has a subdivided lid edge
- **THEN** the closed result has volume equal to the cube and zero unmatched edges without Boolean calls

#### Scenario: Additional behavior for surface sewing
- **WHEN** two shells lie within sewing tolerance but their facing seams are marked as separate
- **THEN** the requested gap and independent components survive

### Requirement: Invalid or unresolved inputs
When three panels claim one seam, the operation SHALL return the competing edge IDs and leave the panels intact.

#### Scenario: Invalid or unresolved inputs in use
- **WHEN** three panels claim one seam
- **THEN** the operation must return the competing edge IDs and leave the panels intact.
