---
title: parameter-files
translationPending: true
---

# Parameter files

Save a whole configuration — or a single bucket — as a portable version-1 YAML or JSON document and replay it unchanged from the viewer or the CLI. Inactive values (labels belonging to other exports) are preserved, nested arguments are reconstructed per export, and library settings stay namespaced by package.

## Format

```yaml
version: 1
model:
  Rod diameter: 19
  Show rods: true
generation:
  grain: 0.25
libraries:
  gear-lib:
    Tooth count: 12
```

- `version` is required and must be `1`.
- `model` is keyed by exact label (case-sensitive), one value per label regardless of grouping or export.
- Values are bare numbers/booleans in the unit declared by the parameter (its presentation unit, e.g. `mm`). A unit-qualified `{value: 19, unit: mm}` object is also accepted — it normalizes to the bare value — but a mismatched unit, a unit where none is declared, or a unit-suffixed string such as `"19mm"` is rejected.
- `generation` is keyed by control (`grain`, `tolerance`, `angleTolerance`, `maxEdgeLength`, `minEdgeLength`); `grain` is exponential and must lie in roughly `0.05..20`.
- `libraries` is keyed by package, then label: `lib:<package>:<label>` in the viewer store.
- Buckets may be omitted. A partial document supplies only the values it lists; everything else keeps its current (declaration or earlier-layer) value. The JSON form encodes the same document.

## Layering and precedence

Later sources override earlier ones, lowest to highest:

1. Declaration defaults.
2. Project `defaultParams` (`tsculpt.config`).
3. Ordered profiles (programmatic layers).
4. Document values (`--params-file`).
5. Explicit inline `--params`.

Resolution exposes the winning source per label — pass `--save-params` to write the effective normalized snapshot, or inspect `resolveParameterLayers` / `resolveParameterSources` from `tsculpt` in code. `--config` project discovery, `--export` selection, and legacy `--params` behave exactly as before when no document is supplied.

## Loading, saving and failure behavior

Both hosts share one strict data-only decoder:

- Duplicate keys (in YAML and JSON alike), unknown keys or labels, incompatible versions, invalid types, units or bounds, custom YAML tags, non-finite numbers, unsafe keys (`__proto__`, `constructor`, `prototype`), anchors/aliases and merge keys are rejected **before** any state change or output write, and every error names the document path.
- Loading is atomic: the viewer retains its prior settings and the CLI exits unsuccessfully leaving a preexisting output file untouched. Geometry and settings are written on separate paths (output STL vs. `--save-params`), each atomically; if both paths resolve to the same file the compile is rejected before anything is written.
- Renamed labels can be migrated with an alias map: set `paramAliases` (`{ "Rod dia": "Rod diameter" }`) in `tsculpt.config`, pass `--param-alias 'Rod dia=Rod diameter'` (repeatable), or use `applyAliases(oldToNew)` / `paramAliases` in code. Aliases apply per layer before merging, so a later layer using the old spelling wins over an earlier canonical one; supplying both spellings in one layer is ambiguous and rejected.

In the viewer, **Save…** downloads the current store as YAML or JSON and **Load…** opens a document; the scope selectors beside them choose the full document or a single bucket (`model` / `generation` / `libraries`) to save or apply. A load either applies completely or reports the error and keeps the last valid values. On the CLI:

```sh
tsculpt compile example/coat-rack.sculpt.ts --params-file rack.yaml -o hub.stl
tsculpt compile example/coat-rack.sculpt.ts --params-file rack.json --params '{"Rod diameter":20}' --save-params effective.yaml -o hub.stl
```

## Try it

Open `example/coat-rack.sculpt.ts` in `npx tsculpt dev`, set **Rod diameter** to 19 and **Show rods** on, then **Save…**. Reload the file, switch to the `foot` export (it receives the diameter without `Show rods`), and compile headlessly:

```sh
tsculpt compile example/coat-rack.sculpt.ts --params-file rack.yaml -e foot -o foot.stl
```

The JSON equivalent produces identical geometry. The embedded demo shows both parts together; the runnable example with matching `rack.yaml`/`rack.json` beside it lives in `example/parameters/parameter-files.sculpt.ts`.

<<< @/demos/parameter-files.sculpt.ts

<Demo name="parameter-files" />

## See also

- [Shared labels](./parameter-controls.md) — one label, one value across exports.
- [Parameter workspace](./parameter-workspace.md) — relevance discovery and scoped library buckets.
