# Press demos delta

## ADDED Requirements

### Requirement: Readers can activate a demo viewport to inspect geometry

A rendered demo SHALL provide an identifiable, keyboard-accessible activation control. An active viewport SHALL support orbit, pan and zoom using the main viewer's applicable pointer and touch gesture conventions. Camera changes SHALL visibly redraw the scene. The viewport SHALL release activation on Escape, focus leaving the viewport and an explicit exit action.

#### Scenario: An inactive demo is under the pointer

- **WHEN** a reader wheels over an inactive viewport or swipes vertically across it
- **THEN** the page scrolls normally and the demo camera stays unchanged

#### Scenario: A reader explores an active demo

- **WHEN** the reader activates the viewport and orbits, pans or zooms
- **THEN** the corresponding camera change appears immediately
- **AND** a wheel gesture over the active viewport zooms without scrolling the page

#### Scenario: A reader exits exploration

- **WHEN** the reader exits the viewport or moves focus away
- **THEN** the viewport stops consuming scrolling gestures

#### Scenario: Geometry is recomputed after exploration

- **WHEN** a parameter change replaces the geometry
- **THEN** the demo keeps the current camera view and shows the previous geometry until the replacement is ready

### Requirement: Embedded demos expose valid parameter controls

Numeric demo controls SHALL derive their admissible values and defaults from declared parameter metadata. Sliders and number fields SHALL keep the displayed value and submitted value consistent. Invalid edits SHALL NOT trigger a geometry run. Invalid numeric declarations SHALL fail prepublication checks with the demo and parameter names.

#### Scenario: Segments is adjusted

- **WHEN** a reader drags or keys the Bézier demo's Segments slider anywhere in its range
- **THEN** it submits a whole number in range and renders without an invalid-segment error

#### Scenario: A typed value is incomplete

- **WHEN** a reader temporarily clears a numeric field or enters an invalid value
- **THEN** the last valid geometry remains visible and the invalid value is withheld from the sculpt

### Requirement: Displayed example source fits the reading area

The demo sculpt source SHALL be formatted with concise lines. Displayed source SHALL be readable within the Guide's content width without horizontal scrolling at standard desktop and mobile widths. The listing SHALL remain selectable and copyable and SHALL represent the same source used by the demo.

#### Scenario: A reader opens the Bézier example on a narrow phone

- **WHEN** the page is opened at a 360 CSS pixel viewport width
- **THEN** the listing and the page fit horizontally and the reader can copy the source
