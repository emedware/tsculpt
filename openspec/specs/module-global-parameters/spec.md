# module-global-parameters Specification

## Purpose

Let imported modules declare typed global controls once and consume their current evaluation values independently of model function inputs.

## Requirements

### Requirement: Typed module registration

A module SHALL register its stable identity, typed defaults and field metadata during module initialization. Hosts SHALL discover the registration without sculpt-side descriptor re-exports. Metadata SHALL retain numeric bounds, choices, units and JSDoc presentation after packaging.

#### Scenario: Imported module provides controls

- **WHEN** a sculpt imports and uses a packaged module with registered globals
- **THEN** viewer and CLI discover the same identifier paths, defaults and validation metadata without duplicating declarations in the sculpt
- **AND** TypeScript consumers obtain typed reads and typed partial overrides from that registration

#### Scenario: Registration collision and reload

- **WHEN** different declarations claim the same module identity in one entry graph
- **THEN** discovery rejects the collision before evaluation
- **AND** reloading the same canonical declaration replaces the entry revision without retaining stale fields

### Requirement: Evaluation-scoped global reads

Module global reads SHALL resolve the active evaluation's validated values, falling back to declaration defaults outside managed evaluation. Globals SHALL NOT be passed as model function arguments. Reads SHALL participate in dependency tracking across deferred and awaited work.

#### Scenario: Independent asynchronous evaluations

- **WHEN** two evaluations use different global settings and suspend or resolve deferred geometry
- **THEN** each operation reads its own settings and invalidates only computations dependent on changed fields
- **AND** success or failure restores the prior scope without leaking values to later evaluations

#### Scenario: Ordinary direct call

- **WHEN** a caller invokes a model with only its model inputs outside a managed evaluation
- **THEN** library operations use registered defaults
- **AND** an explicit evaluation scope can override globals without changing the model signature

### Requirement: Entry-local registration ownership

Registration availability SHALL follow the selected entry's imported module graph. Unrelated open entries SHALL NOT acquire controls from a process-wide registry. Registration SHALL declare metadata without evaluating model geometry.

#### Scenario: Unload a provider

- **WHEN** an entry revision removes a provider import while another entry retains it
- **THEN** the first entry drops its controls and the other retains its own registration and values
