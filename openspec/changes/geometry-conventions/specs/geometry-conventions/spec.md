# Spec Delta

## Purpose
Share physical dimensions, bases and placement semantics across modeling and output.

## ADDED Requirements

### Requirement: Model convention
A model SHALL expose a length unit (mm, cm, m or inch), up axis and handedness consistently across browser, workers and CLI. Undeclared models SHALL retain numeric coordinates and use the visible assumption of millimetres and right-handed Z-up for physical interpretation. Existing angle APIs SHALL retain their documented units.

#### Scenario: Unspecified model
- **WHEN** a legacy 25-unit cube is evaluated
- **THEN** its coordinates remain unchanged and a physical target reports the assumed 25 mm size

#### Scenario: Invalid declaration
- **WHEN** axes are dependent or a unit is unknown
- **THEN** resolution identifies the invalid field before dispatch

### Requirement: Dimensional conversion
Conversions SHALL distinguish model lengths, absolute physical distances, relative fractions of an explicit positive reference length, areas, volumes and unitless values. Target adaptation SHALL convert from the declared source once without mutating it.

#### Scenario: Physical tolerance
- **WHEN** 0.05 mm is resolved for a model in metres
- **THEN** the model distance is 0.00005 and a unitless UV value is unchanged

#### Scenario: Repeated conversion
- **WHEN** a cubic metre is inspected twice in centimetres
- **THEN** both inspections report 1000000 cubic centimetres

### Requirement: Geometry placement
A lightweight geometry reference and local transform SHALL support composition and inversion without loading scenes. Basis changes SHALL distinguish points, directions and normals and preserve front faces across reflections.

#### Scenario: Reflected placement
- **WHEN** an asymmetric triangle is transformed through a reflected nonuniform placement
- **THEN** winding and normalized normals agree and the inverse restores the original points within numeric precision
