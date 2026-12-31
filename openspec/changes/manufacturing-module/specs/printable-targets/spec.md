# Spec Delta

## Purpose
Prepare printable geometry from optional process settings and report manufacturing findings.

## ADDED Requirements

### Requirement: Optional print profile
Importing tsculpt/manufacturing SHALL expose the manufacturing group and printable target. Reachable model controls SHALL remain contextual. Target settings SHALL offer generic FDM defaults and Draft, Standard and Fine presets without compulsory setup. Sampling suggestions SHALL respect explicit model settings and remain local to the target.

#### Scenario: Density only
- **WHEN** a model reads only material density
- **THEN** material is available, fit controls remain hidden and no print workflow runs

#### Scenario: Quick print
- **WHEN** a user selects Printable without configuration
- **THEN** Generic FDM 220, PLA and Standard are shown with compensation off and no additional questions

#### Scenario: Custom sampling
- **WHEN** the model specifies tolerance and the print preset recommends another
- **THEN** the effective output retains the explicit value and changing presets leaves other targets untouched

### Requirement: Surface finish and compensation
The target SHALL support optional surface finish labels scoped to the current construction and apply requested compensation exactly once while reporting nominal and corrected dimensions.

#### Scenario: Split face
- **WHEN** a labeled face splits and its corrected result is inspected and exported
- **THEN** both descendants show the finish in inspection and encoded dimensions match the single correction

### Requirement: Print checks
The target SHALL automatically check build volume, mesh health and applicable process limits including thin walls before STL or 3MF encoding without requesting texture channels. Unresolved measurements SHALL be distinguished from passes.

#### Scenario: Oversized part
- **WHEN** a part exceeds the selected volume
- **THEN** a blocking finding identifies the offending extent and printer

#### Scenario: Coarse sampling
- **WHEN** wall analysis cannot resolve a detail
- **THEN** the result warns with refinement guidance and no UV channels are allocated
