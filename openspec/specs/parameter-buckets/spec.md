# parameter-buckets Specification

## Purpose

Support shared labels and nested function arguments consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Model identity

Model controls SHALL share a value across exports of one sculpt by case-sensitive input property path. A root field and a nested instance of the same bucket SHALL be independently configurable. Destructuring aliases, presentation groups and captions SHALL preserve identity.

#### Scenario: Model identity in use

- **WHEN** a caller supplies `{"x":2,"target":{"x":9}}` and the sculpt binds root x locally as startX
- **THEN** the root position SHALL receive 2 and target SHALL receive 9 through direct, viewer and CLI evaluation.

### Requirement: Declaration errors

Managed evaluation SHALL reject incompatible types, bounds, defaults, units or choices at a shared path, scalar/group collisions, and overlapping declarations within one export. Diagnostics SHALL identify the export, conflicting paths and declarations.

#### Scenario: Declaration errors in use

- **WHEN** two root buckets both declare x in one export
- **THEN** discovery SHALL report both declarations before geometry evaluation.

### Requirement: Reusable bucket inputs

A public callable parameterBucket SHALL expose defaults and a TypeScript partial input shape via typeof bucket.Input. Applying it SHALL fill absent or undefined declared own fields on the supplied mutable object, return the same reference typed with resolved fields, preserve provided zero, false and empty strings, and leave unrelated root fields untouched. Calls without arguments SHALL get independent objects.

#### Scenario: In-place resolution

- **WHEN** target contains only x and the author calls positionBucket(target)
- **THEN** subsequent reads on the same target object SHALL observe the default y and steps, and the typed return value SHALL expose resolved fields.

#### Scenario: Narrow export

- **WHEN** a lid mounts a projection of board containing length and width and the PCB mounts the complete board at the same path
- **THEN** both SHALL consume the same declared metadata and values for length and width and only the PCB SHALL receive thickness.

### Requirement: Identifier-based shipped model inputs

Shipped examples, runnable demos and authoring guidance SHALL declare model inputs with safe identifier property names and optional JSDoc captions. Shared model fields SHALL use reusable bucket declarations. Model inputs SHALL NOT redeclare module global controls or accept encoded library keys.

#### Scenario: Calibration block inputs

- **WHEN** users inspect or evaluate the calibration block
- **THEN** its model input is width with default 20 and Decimal bounds 10 through 40, captioned Part width through JSDoc
- **AND** manufacturing controls come from registered globals without library descriptors or value-map reconstruction in the sculpt

#### Scenario: Repository migration completeness

- **WHEN** shipped examples and Press demos are inspected after migration
- **THEN** no caption-as-property model declarations or encoded library argument keys remain
- **AND** captions remain visible in controls while direct calls use identifier properties
