# named-collections Specification

## Purpose

Let model authors identify geometry inputs by record key while retaining array syntax for generated collections.

## Requirements

### Requirement: Public collection types

The API SHALL export `NamedCollection<T>` for readonly string-keyed payloads and `NamedOrAnonymousCollection<T>` for those records or readonly arrays of payloads with optional string IDs.

#### Scenario: Anonymous entries

- **WHEN** a caller supplies a readonly array of payloads without IDs
- **THEN** it satisfies NamedOrAnonymousCollection but does not satisfy NamedCollection

### Requirement: Record identity

Each own enumerable string key SHALL supply the entry ID without mutating input. Empty keys, non-object payloads and explicit inline IDs in record values SHALL be rejected with collection and key context. An empty record SHALL behave like an empty array.

#### Scenario: Conflicting identities

- **WHEN** a record entry keyed by left contains id right
- **THEN** evaluation identifies left and rejects the inline ID

#### Scenario: Inherited entries

- **WHEN** a record has one own entry and an inherited enumerable entry
- **THEN** only the own entry contributes to the result
