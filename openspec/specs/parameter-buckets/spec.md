# parameter-buckets Specification

## Purpose

Support shared labels and nested function arguments consistently across parameterized sculpt models and repeated evaluations.

## Requirements

### Requirement: Model identity

Model parameters SHALL share one value per exact case-sensitive label within one sculpt file regardless of nesting, export, order or binding name. The viewer and CLI SHALL reconstruct only each export’s declared arguments.

#### Scenario: Model identity in use

- **WHEN** a user sets Rod diameter to 19 across differently grouped declarations
- **THEN** hangerHub, foot, centerHooks and sideHooks use radius 9.5 before allowances, while Show rods remains exclusive to the hub

### Requirement: Declaration errors

Conflicting types, units, bounds, choices or defaults SHALL identify both paths and stop managed evaluation. Distinct labels and files SHALL remain independent.

#### Scenario: Declaration errors in use

- **WHEN** two Socket depth declarations have different ranges
- **THEN** both export paths are reported and neither declaration wins by order

### Requirement: Compatibility

Flat controls, nested defaults, units and optional presentation groups SHALL coexist without requiring a second declaration.

#### Scenario: Compatibility in use

- **WHEN** a group moves and a binding is renamed
- **THEN** the saved label still resolves and direct calls without arguments use the declared defaults
