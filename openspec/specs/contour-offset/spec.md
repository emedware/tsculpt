# contour-offset Specification

## Purpose

Create clearances and wall profiles by moving the boundary of a closed planar contour.

## Requirements

### Requirement: Signed offset distance

The Clipper2 offset operation SHALL expand closed polygons for positive distances and contract them for negative distances, using miter joins with a miter limit of 2.

#### Scenario: Outset

- **WHEN** a 10 by 10 square is offset by 3
- **THEN** the result is a concentric 16 by 16 square with sharp corners

#### Scenario: Inset

- **WHEN** a 10 by 10 square is offset by -2
- **THEN** the result is a concentric 6 by 6 square

### Requirement: Computed contour access

The computed function `offset(contour, delta)` and the computed contour method `contour.offset(delta)` SHALL apply the same operation as `offsetBase` on the resolved contour.

#### Scenario: Updated profile

- **WHEN** a computed square changes from side 10 to side 12 and is invalidated
- **THEN** recomputing either form with delta -2 yields a square of side 8
