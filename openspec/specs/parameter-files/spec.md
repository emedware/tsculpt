# parameter-files Specification

## Purpose

Support portable parameter documents consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Round trip

Viewer and compile SHALL read and write versioned YAML and JSON, preserving inactive values, nested argument reconstruction and library namespaces. Partial documents SHALL leave unspecified defaults intact.

#### Scenario: Round trip in use

- **WHEN** a viewer saves Rod diameter 19 and Show rods true and compile selects foot with --params-file rack.yaml
- **THEN** foot receives its diameter without Show rods, the JSON equivalent produces identical geometry and switching back restores Show rods

### Requirement: Layering

Later sources SHALL override earlier ones in order of declaration defaults, project defaultParams, ordered profiles, document values and explicit --params. Resolution SHALL expose the winning source.

#### Scenario: Layering in use

- **WHEN** project, file and inline settings request 17, 18 and 19 for the same diameter
- **THEN** 19 wins and the source is the inline override

### Requirement: Atomic validation

Unknown or duplicate keys, incompatible versions, invalid types, units or bounds and conflicting migration aliases SHALL report the document path before changing state or writing output.

#### Scenario: Atomic validation in use

- **WHEN** a YAML document repeats a model key
- **THEN** the viewer retains prior settings and CLI exits unsuccessfully with no output replacement
