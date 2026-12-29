# Spec Delta

## ADDED Requirements

### Requirement: Keyed loft holes
Explicit section holes SHALL accept records of hole payloads alongside identified arrays. Matching SHALL use keys across sections regardless of enumeration order. Computed collections, entries and loop fields SHALL resolve with the same semantics.

#### Scenario: Mixed sections
- **WHEN** one section supplies holes A and B by key and the next lists B then A by ID
- **THEN** both passages connect by identity and stay open

#### Scenario: Computed hole changes
- **WHEN** a computed loop changes within one keyed entry
- **THEN** the resolved loft matches the equivalent concrete array loft

#### Scenario: Missing key
- **WHEN** a later section omits hole A
- **THEN** lofting fails identifying A and the section
