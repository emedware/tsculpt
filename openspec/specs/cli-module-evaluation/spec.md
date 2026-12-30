# cli-module-evaluation Specification

## Purpose

Provide predictable CLI module evaluation behavior across the supported
geometry workflows and their consumers.

## Requirements

### Requirement: Reliable CLI module evaluation

The CLI SHALL evaluate each sculpt through its own exclusively-created
temporary module file placed beside the source (e.g.
`model.sculpt.ts.<uuid>.temp.mjs`), imported once via a `pathToFileURL`
URL, and SHALL remove only that file afterward — on success and on failure.
It SHALL NOT reuse a predictable shared temp filename, SHALL NOT overwrite
or delete a preexisting file (including one at the legacy
`<sculpt>.temp.mjs` path), and SHALL leave no temp file behind.

#### Scenario: Recompiling after editing evaluates the current source

- **WHEN** users compile a sculpt, edit the sculpt file, and compile it again in the same process
- **THEN** the second compilation evaluates the edited source, not a cached module from the first compilation

#### Scenario: Concurrent compiles of the same source evaluate independently

- **WHEN** users compile the same source concurrently
- **THEN** each compilation evaluates the source as its own module (a distinct module URL per compilation) and produces its own output
- **AND** each compilation removes only its own temporary file, leaving no temp files behind

#### Scenario: Preexisting file at the legacy temp path is untouched

- **WHEN** a file already exists at `<sculpt>.temp.mjs` and users compile that sculpt
- **THEN** compilation succeeds without overwriting or deleting that preexisting file

#### Scenario: Relative imports resolve from beside the source

- **WHEN** a sculpt imports a relative module (e.g. `./parts/helper.ts`)
- **THEN** the import resolves exactly as it would from the sculpt file itself, because the temp module sits beside the source

#### Scenario: Cleanup when evaluation throws

- **WHEN** evaluating a sculpt throws (e.g. the scene function throws)
- **THEN** the compilation fails with that error and its own temporary file is removed

#### Scenario: Source paths needing URL escaping

- **WHEN** the sculpt path contains characters such as spaces or `#` and users compile it through the packaged CLI
- **THEN** compilation succeeds and produces the sculpt's output, because the temp module is imported via a `pathToFileURL` URL that percent-encodes those characters

#### Scenario: Edited relative imports are cached within a process (known limit)

- **WHEN** users edit a module that the sculpt imports relatively and recompile in the same process
- **THEN** the recompilation MAY reuse the cached relative-import module; the no-stale-cache guarantee covers the sculpt entry file itself. CLI invocations are one process per compile, so this does not affect the packaged CLI contract

### Requirement: CLI awaits tracked module initialization

The CLI SHALL await all tracked module-initialization work before selecting or evaluating an export, validating parameters against exported descriptors, or writing output. Tracked initialization failures SHALL fail compilation with the collected findings and leave existing output untouched.

#### Scenario: Suspended tracked initialization settles before export use

- **WHEN** a sculpt starts a suspended tracked `withGlobals` scope at module scope without top-level `await` and emits a finding
- **THEN** compilation waits for that scope to settle before selecting the export, reports its finding once, applies normal error or advisory handling, and leaves no temporary module file behind

#### Scenario: Tracked initialization failure leaves output untouched

- **WHEN** tracked module-initialization work rejects after a suspension
- **THEN** compilation fails with that failure and its collected findings, removes its temporary module file, and leaves any preexisting output unchanged
