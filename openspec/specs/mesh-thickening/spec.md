# mesh-thickening Specification

## Purpose

Thickening can turn a supported planar open patch into a closed solid of the requested normal thickness.

## Requirements

### Requirement: Planar surface thickening

Thickening SHALL turn a supported planar open patch into a closed solid of the requested normal thickness.

#### Scenario: Thicken a planar patch with a hole

- **WHEN** an orientable planar patch with a hole is thickened
- **THEN** the two sides have the requested separation and closed rim walls preserve the hole
