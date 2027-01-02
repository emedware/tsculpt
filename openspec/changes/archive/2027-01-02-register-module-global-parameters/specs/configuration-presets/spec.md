## ADDED Requirements

### Requirement: Structured module global addresses

Presets, locks, resets, provenance and batch axes SHALL address global leaves by module identity and identifier path without encoded library keys. Nested global overrides SHALL merge by leaf. Batch preflight SHALL validate registered module fields and manifests SHALL record resolved structured globals.

#### Scenario: Locked global field

- **WHEN** a preset updates two global fields and one is locked
- **THEN** the unlocked leaf updates, the locked leaf retains its value and the skip identifies its module and path

#### Scenario: Module-specific batch axis

- **WHEN** a batch varies one module's global width while another module also declares width
- **THEN** only the selected module varies and each manifest entry records both modules' resolved values
- **AND** an unknown module or field fails before output writes
