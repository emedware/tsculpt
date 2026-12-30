---
title: cli-module-evaluation
---

# cli-module-evaluation

Provide predictable CLI module evaluation behavior across the supported
geometry workflows and their consumers.

## How it works

### Reliable CLI module evaluation

The CLI evaluates each sculpt through its own exclusively-created
temporary module file placed beside the source (e.g.
`model.sculpt.ts.<uuid>.temp.mjs`), imported once via a `pathToFileURL`
URL, and removes only that file afterward — on success and on failure.
It does not reuse a predictable shared temp filename, does not overwrite
or delete a preexisting file (including one at the legacy
`<sculpt>.temp.mjs` path), and leaves no temp file behind.

When users compile a sculpt, edit the sculpt file, and compile it again in the same process, the second compilation evaluates the edited source, not a cached module from the first compilation.

When users compile the same source concurrently, each compilation evaluates the source as its own module (a distinct module URL per compilation) and produces its own output; each compilation removes only its own temporary file, leaving no temp files behind.

When a file already exists at `<sculpt>.temp.mjs` and users compile that sculpt, compilation succeeds without overwriting or deleting that preexisting file.

When a sculpt imports a relative module (e.g. `./parts/helper.ts`), the import resolves exactly as it would from the sculpt file itself, because the temp module sits beside the source.

When evaluating a sculpt throws (e.g. the scene function throws), the compilation fails with that error and its own temporary file is removed.

### Tracked module initialization

The CLI opens a tracked module-initialization session around every sculpt import, both in `compileMesh` and in the `importSculptModule` preflight used by batch compilation. Module-scope scoped work started during initialization (`withGlobals`, `withGlobalsRoot` and owned `scope.withDiagnostics`) is awaited—including suspended work and scopes spawned by awaited initialization callbacks—before export selection, parameter descriptor validation, export evaluation or any output write. Authors do not need top-level `await`.

Findings emitted by tracked initialization are collected once and follow normal error or advisory handling; rejection of tracked initialization fails compilation with the collected findings and its temporary module file removed, leaving any preexisting output unchanged. Batch preflight awaits initialization work so runtime metadata cannot race a detached promise, and discards preflight-only collection so the later compilation reports each finding once.

When the sculpt path contains characters such as spaces or `#` and users compile it through the packaged CLI, compilation succeeds and produces the sculpt's output, because the temp module is imported via a `pathToFileURL` URL that percent-encodes those characters.

When users edit a module that the sculpt imports relatively and recompile in the same process, the recompilation may reuse the cached relative-import module; the no-stale-cache guarantee covers the sculpt entry file itself. CLI invocations are one process per compile, so this does not affect the packaged CLI contract.

## See also

- [Getting started](./quickstart.md)
