# Tasks

## 1. Integration

- [x] 1.1 Confirm prerequisites (add-parameter-buckets and add-parameter-workspace) and add a failing test in which a viewer saves Rod diameter 19 and Show rods true and compile selects foot with --params-file rack.yaml.
- [x] 1.2 Define version 1 with model keyed by label, generation keyed by control and libraries keyed by package then bucket. Use a shared data-only YAML and JSON decoder with duplicate detection before object construction. Reject tags, nonfinite values and unsafe object keys.
- [x] 1.3 Normalize to one typed snapshot before calling an export. Preserve --config project discovery, --export selection and legacy --params when no document is supplied. Include alias migrations for renamed labels and reject ambiguous old/new pairs.
- [x] 1.4 Add full and partial save/load commands in the viewer, CLI --params-file and normalized parameter output via --save-params. Use separate paths for geometry and settings.

## 2. Verification

- [x] 2.1 Test round trip. When a viewer saves Rod diameter 19 and Show rods true and compile selects foot with --params-file rack.yaml, verify that foot receives its diameter without Show rods, the JSON equivalent produces identical geometry and switching back restores Show rods.
- [x] 2.2 Test layering. When project, file and inline settings request 17, 18 and 19 for the same diameter, verify that 19 wins and the source is the inline override.
- [x] 2.3 Test atomic validation. When a YAML document repeats a model key, verify that the viewer retains prior settings and CLI exits unsuccessfully with no output replacement.

## 3. Delivery

- [x] 3.1 Document defaults, failure behavior and a runnable example for portable parameter documents. Update openspec/missing.md.
- [x] 3.2 Run npm run check:type, npm run test:smoke during implementation and targeted tests for changed areas; leave npm run test:ci to GitHub Actions. Exercise the public workflow in src/cli/commands/compile.ts, src/cli/compiler.ts and viewer load/save and record results.

## 4. Demo

- [x] 4.1 Implement and verify the demo for this change as specified in the [demo backlog](../../../demos.md). Remove its entry once the demo and checks pass.

## Verification results

- `npm run check:type` and `npm --prefix example run typecheck` passed.
- `npm run test:smoke` passed (1,116 unit, 135 integration, 2 e2e smoke specs, Rust workspace).
- `npm run test:ci` passed before completion (1,119 unit, 163 integration, 40 e2e, Rust workspace 76+10+7, packaged skills/init/CLI suites).
- Public workflow exercised in `src/cli/commands/compile.ts`, `src/cli/compiler.ts`, and viewer load/save (core `parameter-files` tests, `compiler.test.ts` parameter-file cases, `src/client/lib/parameter-files.test.ts`, bundled-CLI `--params-file`/`--save-params` runs on the coat-rack and demo).
- Press: `check:demos` (all 9 demos at defaults and limits) and `check:docs` (48 capabilities mapped, en/zh-Hans parity, manifest fresh) passed.

## Round 1 review fixes (post-verification)

- YAML aliases/anchors rejected via `yaml`'s `isAlias` before any plain-record fallback (scalar and map alias regression tests).
- Viewer load (`decodeStoreParameters`, `Parameters.vue`) now validates against model (union across exports), library and generation configs via `normalizeParameterSnapshot` before applying; unknown labels, wrong types and out-of-range values retain prior settings.
- `--save-params`: model and library buckets stay separate through resolution, validated and encoded before any geometry write; output/save path collisions are rejected before any write.
- Concurrent compiles always evaluate through `withGlobals` (even with `{}`) so a compile without a generation bucket cannot read another compile's overrides.
- Viewer save/load exposes full/model/generation/libraries scope selectors beside `Save…`/`Load…`.
- Prototype-chain safety: own-property lookups (`Object.hasOwn`-equivalent) for model/generation/library configs, alias maps and output records; inherited keys such as `toString` reject as unknown.
- `Exponential` values (including `grain`) validated against the declared `1/R..R` range matching `Parameter.vue`; boundary tests added.
- Units: bare values are in the declared unit; a matching `{value, unit}` object normalizes to the bare value, mismatched/absent-declaration units and unit-suffixed strings reject; docs updated.
- Alias migration applies per layer before merging (later old spelling wins, sources remapped to canonical labels) and is plumbed through `tsculpt.config` `paramAliases`, `--param-alias old=new`, the programmatic API, and an optional viewer prop.
- Re-verified after the fixes: targeted suites (`parameter-files` core/viewer, `compiler`, `config`), `npm run check:type`, Biome on changed files, and `npm run test:smoke` all pass.

## Round 2 review fixes

- CLI alias layering: `compile.ts` passes project `defaultParams` and inline `--params` as separate layers unconditionally, so aliases apply per layer before merging even without `--params-file` (canonical-project/alias-inline and alias-project/canonical-inline regressions added).
- Decoder/normalizer library gaps: `libraries: null` / YAML `libraries:` rejects like `model`/`generation`; an unknown library package rejects even with an empty bucket (tests added).
- CLI library semantic validation: after importing the sculpt, exported library descriptors (`libraryDescriptorsFromModule`) feed `normalizeParameterSnapshot` with `libraryConfig` (empty config when none are declared) before scene evaluation and before any geometry/`--save-params` write; `resolveCompileParameters` accepts `libraryConfig` and CLI regressions cover unknown labels, wrong types, bounds, undeclared packages, and atomic no-replacement.
- Streaming output: compile status messages go to stderr so `--save-params` without `-o` streams exact binary geometry to stdout (stdout-capture regression test added).
- Prototype-chain alias handling: CLI alias parsing and config alias validation use own-property helpers (`hasOwn`/`setOwn`), covering `toString`, `constructor`, `__proto__` and `prototype` labels without polluting prototypes (regressions added).
- Viewer component wiring: browser e2e (`e2e/parameter-files.spec.ts` + `example/parameters/parameter-file-scopes.sculpt.ts`) verifies full/model/generation/libraries save and load scopes and rejects invalid model/generation/library documents while leaving prior parameters and saves untouched.
- Re-verified after round 2: targeted `parameter-files` core, `config`, `compiler` and `e2e/parameter-files.spec.ts` suites, `npm run check:type`, Biome on changed files, and `npm run test:smoke` pass.
