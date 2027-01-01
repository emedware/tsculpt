## Purpose

Describe articulated assemblies using local mount frames and use the same revolute connections to place members and evaluate their travel.

## ADDED Requirements

### Requirement: Revolute placement

A designer SHALL be able to connect named parent and child instances by local rigid mount frames and a signed angle. At zero angle the two frames SHALL coincide. Positive rotation SHALL follow the right-hand rule about the parent mount's local Z axis. Nested placement SHALL propagate to descendants and preserve native part geometry and print transforms.

#### Scenario: Two-link arm

- **WHEN** the shoulder and elbow angles vary independently, including simultaneous nonzero angles
- **THEN** each pair of mounts SHALL share its origin and pivot axis, the tip SHALL match an independent two-link forward-kinematics reference, and preview and multipart assembly transforms SHALL describe the same pose.

#### Scenario: Invalid linkage

- **WHEN** a linkage contains a cycle, an unknown endpoint or two parents for a child instance
- **THEN** evaluation SHALL identify the offending connection and fail before publishing placements.

### Requirement: Motion check from the authored joint

A single-joint sweep SHALL derive its axis, pivot, moving placements and fixed-joint pose from the same connections as the preview. It SHALL preserve the assembly check's measured gaps, collision identities, sampling resolution and unresolved outcomes.

#### Scenario: Obstructed elbow

- **WHEN** the author requests elbow travel at a fixed nonzero shoulder angle with clear endpoints and an intermediate obstruction
- **THEN** the check SHALL identify the affected member and obstruction and report the intermediate collision and minimum gap consistently with checking the same physical travel directly
- **AND** checking the path SHALL preserve the displayed pose and printable coordinates.
