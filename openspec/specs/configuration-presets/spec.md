# configuration-presets Specification

## Purpose

Support reusable presets and batch variants consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Preset composition

Users SHALL save, compare, inherit and compose complete or bucket presets, lock fields against preset changes and reset a field, bucket or model. Only the viewer SHALL optionally restore last-used state.

#### Scenario: Preset composition in use

- **WHEN** a material preset changes a locked clearance and an unlocked density
- **THEN** clearance stays fixed with a visible skip and density updates, while an independent CLI build ignores viewer history

### Requirement: Batch generation

CLI SHALL support named variants, selected exports and Cartesian matrices with deterministic distinct output paths and a resolved settings manifest.

#### Scenario: Batch generation in use

- **WHEN** two sizes and three materials are requested for two exports
- **THEN** twelve outputs map to twelve manifest entries in repeatable order

### Requirement: Preflight

Cyclic inheritance, incompatible profiles and duplicate output paths SHALL fail before batch writes.

#### Scenario: Preflight in use

- **WHEN** two variant names expand to one path
- **THEN** the error identifies both combinations and no file is overwritten

### Requirement: Path-addressed presets and batch axes

Model presets SHALL merge nested objects by leaf. Field locks, matrix axes, resets and provenance SHALL identify individual model paths. Batch preflight SHALL validate paths against the selected exports and record the resolved nested settings.

#### Scenario: Independent axes and locks

- **WHEN** a preset changes x and target.x while model:target.x is locked
- **THEN** x SHALL update and target.x SHALL retain its value with the skip reported at its path.

### Requirement: Structured module global addresses

Presets, locks, resets, provenance and batch axes SHALL address global leaves by module identity and identifier path without encoded library keys. Nested global overrides SHALL merge by leaf. Batch preflight SHALL validate registered module fields and manifests SHALL record resolved structured globals.

#### Scenario: Locked global field

- **WHEN** a preset updates two global fields and one is locked
- **THEN** the unlocked leaf updates, the locked leaf retains its value and the skip identifies its module and path

#### Scenario: Module-specific batch axis

- **WHEN** a batch varies one module's global width while another module also declares width
- **THEN** only the selected module varies and each manifest entry records both modules' resolved values
- **AND** an unknown module or field fails before output writes
