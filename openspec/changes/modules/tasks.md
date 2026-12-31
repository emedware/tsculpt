# Tasks

## 1. Entry discovery

- [ ] 1.1 Define optional descriptor contributions and resolve runtime graphs in Vite and CLI. Test direct, transitive, side-effect and type-only imports plus core boundaries.
- [ ] 1.2 Bind providers per revision and reject conflicting IDs. Test duplicate paths, concurrent entries and removal during hot reload.
- [ ] 1.3 Map module-contributions in press/spec-map.json and document discovery in Press and tsculpt-parametric. Execute an isolated fixture against both hosts.

- [ ] 1.4 Resolve required dependency graphs and optional slots. Test missing paths, cycles, diamonds, multiple hosts, deterministic order and parent-only bundles in CLI and browser. Document descriptor examples in Press and run both import paths.

## 2. Workspace

- [ ] 2.1 Separate global settings from read filtering in Parameters.vue. Browser-test indirect sampling, search, reset and unused library visibility.
- [ ] 2.2 Reuse library namespaces for validated presets and locks. Test cross-module labels, save/reload and scope-specific invalidation.
- [ ] 2.3 Bind surface properties, operations and overlays to receiving snapshots. Test split walls, stale selections and unchanged output on display edits.
- [ ] 2.4 Update parameter-workspace Press guidance and tsculpt-parametric examples. Check displayed groups against browser fixtures.

## 3. Output lifecycle

- [ ] 3.1 Resolve target, writer, defaults and required capabilities in both hosts. Test standalone writers, missing channels, locked values and built-in formats.
- [ ] 3.2 Unify EntryViewer inspection, repair, analysis and encoding around one final revision. Cover issue #1 with preset, failed render, reset and stale response browser tests.
- [ ] 3.3 Dispatch applicable checks and stage output. Test CLI and browser parity for warning, blocking error, thrown provider and decoded mesh counts.
- [ ] 3.4 Map output-targets in press/spec-map.json and update Press and tsculpt-export. Execute the documented writer and compare output across hosts.

- [ ] 3.5 Test contributed operations returning named result sets, validation before publication and removing a child during preparation. Verify the documented ordering with two fixture providers.

## 4. Integration

- [ ] 4.1 Run targeted suites for each changed area and `npm run test:smoke` locally during implementation and review fixes. Repeat affected checks after corrections.
- [ ] 4.2 Run `npm --prefix press run check:docs` and verify all capability mappings, English pages and zh-Hans counterparts or translationPending markers. Run `npm --prefix press run check:demos` for changed demos.
