# Spec Delta

## Purpose
Make optional tools available only to the models that import them.

## ADDED Requirements

### Requirement: Entry isolation
Browser and CLI SHALL discover descriptors through direct runtime imports, explicit side-effect imports and reachable runtime dependencies. Discovery SHALL exclude type-only imports and private core dependencies. Import alone SHALL leave geometry, defaults and export selection unchanged.

#### Scenario: Concurrent entries
- **WHEN** one entry reaches the same provider twice and a second has only its types
- **THEN** only the first offers its tools, once, and removing its last runtime import removes them on reload

#### Scenario: Ambiguous identity
- **WHEN** two distinct providers claim the same module ID
- **THEN** the affected entry reports both origins and neither overrides the other

### Requirement: Scoped contributions
Modules SHALL be able to contribute independent namespaced parameter groups, presets, surface properties, operations and overlays. Validation, reset and saved values SHALL respect ownership and invalidate only affected work.

#### Scenario: Shared label
- **WHEN** two modules save a material and one group is reset after reload
- **THEN** the other value and unchanged model computations survive

#### Scenario: Selected wall
- **WHEN** a surface overlay reads a property keyed by the selected wall
- **THEN** only its surviving fragments highlight and toggling the overlay leaves generation and export unchanged

### Requirement: Composable providers
A descriptor SHALL support multiple required modules, optional capabilities and contributions to multiple hosts. Required modules SHALL resolve transitively once per entry in deterministic dependency order. A parent SHALL function independently without loading its children. Optional capabilities SHALL activate only when available. Placement SHALL preserve contributor ownership.

#### Scenario: Shared dependency
- **WHEN** two imported extensions require the same parent and one also contributes to another available host
- **THEN** browser and CLI resolve the parent once, expose both extensions in stable order and retain distinct saved settings

#### Scenario: Missing optional integration
- **WHEN** an independent module declares an integration with an absent optional host
- **THEN** its standalone tools remain available and no integration controls or checks run

#### Scenario: Invalid dependency graph
- **WHEN** a required dependency is missing or a required cycle exists
- **THEN** report the dependency path before activating any partial manifest for that entry and leave other entries usable
