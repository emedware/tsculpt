# nurbs-surfaces Specification

## Purpose

Support nurbs and freeform surfaces consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: NURBS and freeform surfaces

The public API SHALL sample weighted spline curves and freeform surface patches into contours and meshes for industrial and organic forms.

#### Scenario: NURBS and freeform surfaces in use

- **WHEN** a rational quadratic quarter circle with middle weight sqrt(0.5) is swept across a control net
- **THEN** sampled radii agree within tolerance and neighboring spans have identical boundary samples

#### Scenario: Additional behavior for nurbs surfaces

- **WHEN** a rational patch has all weights multiplied by five
- **THEN** sample positions stay unchanged within numerical tolerance

### Requirement: Invalid or unresolved inputs

When knot order decreases or weight dimensions differ, the operation SHALL reject the offending axis or weight index.

#### Scenario: Invalid or unresolved inputs in use

- **WHEN** knot order decreases or weight dimensions differ
- **THEN** the operation must reject the offending axis or weight index.
