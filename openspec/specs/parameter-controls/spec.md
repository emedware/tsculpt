# parameter-controls Specification

## Purpose

Let users adjust generation parameters with sliders and numeric inputs that display and commit values predictably.

## Requirements

### Requirement: Live slider value

While a parameter slider is being interacted with, its numeric input SHALL display the slider's current value instead of the last committed value.

#### Scenario: Drag preview

- **WHEN** a user drags a parameter slider
- **THEN** the numeric input shows the value at the slider's current position before the drag is released

#### Scenario: Keyboard and track change

- **WHEN** a user changes a parameter slider with the keyboard or by clicking its track
- **THEN** the numeric input shows the new value immediately

### Requirement: Commit on interaction

A drag SHALL commit the parameter value when the drag ends; track clicks and keyboard changes SHALL commit on the change itself, so the owning viewer re-renders with the new value.

#### Scenario: Track click commits

- **WHEN** a user clicks a parameter slider track
- **THEN** the new value is committed to the parent and the rendered mesh updates

#### Scenario: Keyboard commits

- **WHEN** a user changes a parameter slider with the keyboard
- **THEN** the new value is committed to the parent and the rendered mesh updates

#### Scenario: Drag commits on release

- **WHEN** a user drags a parameter slider and releases it
- **THEN** the new value is committed on release and the rendered mesh updates

### Requirement: Committed value display

After the parent applies a committed value, the numeric input SHALL display the committed model value and stop showing the slider preview.

#### Scenario: Parent round-trip

- **WHEN** the parent updates the parameter to the committed value
- **THEN** the numeric input shows that value as the model value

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
