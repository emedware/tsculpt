# Spec Delta

## MODIFIED Requirements

### Requirement: Download the current mesh
Confirming STL, OBJ, AMF or X3D export in the browser SHALL download the current mesh inspected in the export workspace with the selected extension and complete file contents.

#### Scenario: Export from viewer
- **WHEN** a user confirms STL, OBJ, AMF or X3D export for a rendered mesh with unchanged quality and configuration
- **THEN** the download has the selected extension, parses successfully, and represents that mesh without an unhandled serialization rejection

#### Scenario: Reduced viewport quality
- **WHEN** a reduced viewport and the validated output have different face counts
- **THEN** the decoded download matches the validated output geometry and count
