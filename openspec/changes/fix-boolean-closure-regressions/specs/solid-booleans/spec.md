# Spec Delta

## ADDED Requirements

### Requirement: Deterministic closed subtraction with disconnected cutters

Subtracting a disconnected union of separated cylinders from a closed plate SHALL produce a deterministic closed mesh for equivalent cutter component orders.

#### Scenario: Four-cylinder plate cut

- **WHEN** a plate is cut by the union of four separated through-cylinders
- **THEN** all four bores are clear, each edge has two oppositely directed incidences, and component order does not change canonical geometry
