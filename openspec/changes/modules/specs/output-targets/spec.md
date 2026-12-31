# Spec Delta

## Purpose
Prepare a reproducible output and validate the same result that the writer receives.

## ADDED Requirements

### Requirement: Independent formats and targets
Modules SHALL register targets and formats independently. Browser and CLI SHALL offer compatible combinations and reject conflicting IDs or unavailable requirements before writing. Built-in mesh exports SHALL remain available.

#### Scenario: Format alone
- **WHEN** an imported writer accepts ordinary meshes
- **THEN** the writer is selectable without a custom target and existing formats retain their behavior

#### Scenario: Missing capability
- **WHEN** a format requires a channel that no selected provider can supply
- **THEN** the user sees the missing channel and no file is emitted

### Requirement: Automatic validation
Both hosts SHALL run applicable registered diagnostics automatically after preparation and before encoding, including on raw exports when declared applicable. Findings SHALL identify provider, severity and affected elements where available. Errors and failed required checks SHALL block writing. Warnings SHALL remain visible without blocking.

#### Scenario: Mixed providers
- **WHEN** a printable target has a wall warning and a visualization-only UV check is registered
- **THEN** the warning is reported, UV analysis is skipped and encoding can proceed

#### Scenario: Failed check
- **WHEN** a required checker throws
- **THEN** the export reports its source and emits no partial output

### Requirement: Snapshot consistency
Inspection, statistics, checks and encoding SHALL use the same prepared geometry and attributes. Changes to inputs, target, format, processing or repair SHALL invalidate affected results. Final generation failure SHALL never silently substitute a preview.

#### Scenario: Repair during analysis
- **WHEN** a superseded analysis returns after repair
- **THEN** only the repaired result can clear validation and the decoded download matches its displayed counts

#### Scenario: Generation failure
- **WHEN** the final render fails while a preview exists
- **THEN** the UI offers retry and CLI reports failure without encoding

### Requirement: Contributed preparation
Enabled contributions SHALL run in declared phase and stable dependency order. If preparation yields multiple named outputs, all members SHALL pass required checks and encode successfully before any are offered for publication.

#### Scenario: Late failure
- **WHEN** the last member fails to encode
- **THEN** the failure identifies the member and no earlier file is released
