# Proposal

## Why

Printer catalogs, fits and print analysis already exist behind an optional entry point. Model authors need a printable target that combines these tools without configuring every helper.

## What Changes

- Contribute printer, material and process presets from tsculpt/manufacturing.
- Offer target-local sampling advice and optional surface finish annotations.
- Prepare, check and export a printable part using existing STL and 3MF writers.

## Capabilities

### New Capabilities
- `printable-targets` covers process selection, print preparation and final checks.

### Modified Capabilities

## Impact

Requires modules and surfaces. Reuses manufacturing profiles, print feature analysis and mesh export. No UV or visualization dependency. Keep the existing public subpath for printing.
