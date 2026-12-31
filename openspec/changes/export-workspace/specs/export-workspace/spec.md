# Spec Delta

## Purpose
Inspect and download a prepared result without editing persistent quality preferences.

## ADDED Requirements

### Requirement: Structured defaults
The dialog SHALL group output choices, effective quality and statistics, and validation in separate labeled sections. It SHALL default to the selected format, current configuration and inherited output quality without mandatory questions. Neither preview nor final grain editors SHALL appear.

#### Scenario: Ordinary download
- **WHEN** a user chooses STL without any modules
- **THEN** the dialog needs no further selection and displays effective quality without preview controls or empty module sections

### Requirement: Contextual settings
The workspace SHALL offer compatible target and format choices, named configurations and applicable contributed controls. Advanced quality overrides SHALL be optional, resettable and limited to this export. The dialog SHALL show inherited sources and respect locks.

#### Scenario: Change targets
- **WHEN** a user switches from a printable target to a visualization target
- **THEN** incompatible fields and findings disappear and a compatible format is selected

#### Scenario: Cancel custom output
- **WHEN** a user cancels after overriding an unlocked value
- **THEN** reopening uses inherited quality and project, viewer and preset values remain unchanged

### Requirement: Preparation feedback
The workspace SHALL display pending, failed and ready states, provider findings and current repair status. Confirmation SHALL require a current validated result without blocking errors. Failures SHALL allow retry and warnings SHALL remain visible.

#### Scenario: Late result
- **WHEN** a previous check finishes after a repair or preset edit
- **THEN** only the current revision can update counts or enable download

#### Scenario: Retry
- **WHEN** final rendering fails with a valid viewport preview
- **THEN** confirmation remains disabled until a successful retry and validation
