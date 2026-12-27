# Spec Delta

## ADDED Requirements

### Requirement: Automatic curved sampling edge-length cap

Positive generation.maxEdgeLength SHALL bound automatically sampled curved chords on supported constructors, with explicit segment requests retaining precedence.

#### Scenario: Sample a circular primitive

- **WHEN** a cylinder is automatically tessellated with a positive maximum sampled edge length
- **THEN** consecutive rim vertices lie within the requested distance and explicit segments still select the stated count
