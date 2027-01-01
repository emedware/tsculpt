## ADDED Requirements

### Requirement: Mounting sites shared across parts

A named set of local mounting frames SHALL be reusable by independently callable part builders. Each consumer SHALL be able to choose its own operation, depth and placement relative to the common datum. Site identity and orientation SHALL survive changes to the datum's placement.

#### Scenario: Board and case registration

- **WHEN** the enclosure board footprint or mounting inset changes
- **THEN** the PCB holes and corresponding standoff seats SHALL have coincident axes at all active site IDs in assembly coordinates
- **AND** changing the exploded preview SHALL preserve the native positions of those features in each printable part.
