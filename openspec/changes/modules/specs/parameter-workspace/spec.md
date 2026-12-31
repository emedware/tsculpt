# Spec Delta

## MODIFIED Requirements

### Requirement: Discovery

The viewer SHALL display the union of model controls and all global generation controls and reachable library controls, distinguishing active, conditional and disabled unrelated values. The global section SHALL remain accessible independently of static parameter reads and module imports. Search, collapsible groups and a relevant-only toggle SHALL preserve hidden values.

#### Scenario: Discovery in use

- **WHEN** a box-only model imports an unused library, then a conditional curved part is added
- **THEN** unused library settings stay hidden, curve settings become discoverable even before the branch runs and unrelated exports show them disabled

#### Scenario: Indirect sampling
- **WHEN** a primitive reads grain internally and the model declares no explicit global reads
- **THEN** the global section offers grain, tolerance, angular tolerance and both edge length limits even with no contributed modules
