# Parameter controls delta

## ADDED Requirements

### Requirement: Numeric controls emit admissible values

Controls for declared numeric sculpt parameters SHALL emit finite values within the declared bounds. Integer controls SHALL step and emit in whole numbers. Decimal controls SHALL support fractional values on their declared or applicable fractional step. Neither preview nor commit SHALL emit an invalid value from a partial or out-of-range edit.

#### Scenario: An integer is adjusted with slider or keyboard

- **WHEN** a reader uses pointer or keyboard input on an integer slider
- **THEN** each emitted preview and committed value is an in-range integer

#### Scenario: A decimal value is selected

- **WHEN** the reader selects a permitted fractional value for a decimal parameter
- **THEN** the control displays and emits that fractional value without rounding it to an integer

#### Scenario: A number field receives an invalid edit

- **WHEN** the field contains a nonfinite, incomplete, out-of-range or fractional integer edit
- **THEN** the model keeps its last valid parameter value
- **AND** the field returns to that value or provides actionable validation when the edit is committed
