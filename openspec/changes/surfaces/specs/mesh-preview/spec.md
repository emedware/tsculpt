## ADDED Requirements

### Requirement: Surface inspection mode
The viewer SHALL offer opt-in mesh coloring by surface identity. It SHALL keep colors consistent for disconnected parts of one surface and distinguish adjacent groups without blending across shared vertices. Toggling the mode SHALL preserve geometry, statistics, export and existing default shading.

#### Scenario: Inspect a bore
- **WHEN** surface coloring is enabled on a tube
- **THEN** the bore and outer wall each have uniform assigned colors distinct from the adjacent caps
- **AND** toggling off and back on restores the same assignments for the same result

#### Scenario: Return to regular preview
- **WHEN** inspection is disabled and the model exported
- **THEN** the prior shading returns and the exported triangles and statistics match the original preview
