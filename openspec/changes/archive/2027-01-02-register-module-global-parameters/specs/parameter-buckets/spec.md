## ADDED Requirements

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
