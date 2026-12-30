## ADDED Requirements

### Requirement: CLI awaits tracked module initialization

The CLI SHALL await all tracked module-initialization work before selecting or evaluating an export, validating parameters against exported descriptors, or writing output. Tracked initialization failures SHALL fail compilation with the collected findings and leave existing output untouched.

#### Scenario: Suspended tracked initialization settles before export use
- **WHEN** a sculpt starts a suspended tracked `withGlobals` scope at module scope without top-level `await` and emits a finding
- **THEN** compilation waits for that scope to settle before selecting the export, reports its finding once, applies normal error or advisory handling, and leaves no temporary module file behind

#### Scenario: Tracked initialization failure leaves output untouched
- **WHEN** tracked module-initialization work rejects after a suspension
- **THEN** compilation fails with that failure and its collected findings, removes its temporary module file, and leaves any preexisting output unchanged
