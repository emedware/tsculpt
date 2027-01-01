## MODIFIED Requirements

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

## REMOVED Requirements

### Requirement: Compatibility

**Reason**: Model inputs now use property paths throughout the alpha.
**Migration**: Rewrite repository sculpts, callers and parameter documents together. Historical display labels have no alias or conversion contract.

## ADDED Requirements

### Requirement: Reusable bucket inputs

A public callable parameterBucket SHALL expose defaults and a TypeScript partial input shape via typeof bucket.Input. Applying it SHALL fill absent or undefined declared own fields on the supplied mutable object, return the same reference typed with resolved fields, preserve provided zero, false and empty strings, and leave unrelated root fields untouched. Calls without arguments SHALL get independent objects.

#### Scenario: In-place resolution

- **WHEN** target contains only x and the author calls positionBucket(target)
- **THEN** subsequent reads on the same target object SHALL observe the default y and steps, and the typed return value SHALL expose resolved fields.

#### Scenario: Narrow export

- **WHEN** a lid mounts a projection of board containing length and width and the PCB mounts the complete board at the same path
- **THEN** both SHALL consume the same declared metadata and values for length and width and only the PCB SHALL receive thickness.
