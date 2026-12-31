# Spec Delta

## Purpose
Choose reproducible geometry quality while allowing a faster local preview.

## ADDED Requirements

### Requirement: Reference quality
Browser, worker and CLI SHALL resolve the same Draft, Standard, Fine or Custom profile. Unprofiled models SHALL retain legacy defaults. Target advice SHALL fill defaults only, explicit project values SHALL win over advice and temporary output overrides SHALL respect locks.

#### Scenario: Shared configuration
- **WHEN** a saved Fine profile is opened in another host
- **THEN** effective values and sampled counts match and reset restores inherited settings

#### Scenario: Legacy model
- **WHEN** no profile or overrides are supplied
- **THEN** grain is 0.5 and the four optional controls remain disabled

### Requirement: Validated editing
The editor SHALL show distance units, angles in degrees, disabled limits as Auto and grain as an advanced compatibility setting. Profile inputs SHALL reject nonfinite values, nonpositive grain, negative limits, angles above 180 degrees and enabled minimums exceeding maximums before dispatch.

#### Scenario: Contradiction
- **WHEN** a preset supplies minimum 2 and maximum 1
- **THEN** both fields are identified, the last valid preview remains and CLI rejects the same preset

### Requirement: Preview isolation
Viewer preferences SHALL offer Automatic, Fast and Full quality locally. Reduced previews SHALL be identified and SHALL leave saved reference values and production output unchanged.

#### Scenario: Full inspection
- **WHEN** a user switches a reduced preview to Full
- **THEN** the reference settings are used and subsequent exports remain identical
