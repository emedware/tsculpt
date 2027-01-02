---
title: parameter-files
translationPending: true
---

# Parameter files

Save a whole configuration — or a single bucket — as a portable version-2 YAML or JSON document and replay it unchanged from the viewer or the CLI. Inactive values (fields belonging to other exports) are preserved, nested arguments are reconstructed per export, and module-global settings stay keyed by module identity.

## Format

```yaml
version: 2
model:
  rodDiameter: 19
  board:
    length: 60
    width: 40
globals:
  tsculpt/generation:
    grain: 0.25
  tsculpt/manufacturing:
    printer: generic-fdm-220
    fit: sliding
```

- `version` is required and must be `2`. Version 1 and legacy `generation:` / `libraries:` buckets or encoded `lib:…` keys fail with an actionable migration error.
- `model` is a nested object keyed by case-sensitive input property paths (`rodDiameter`, `board.length`), one leaf per declared field regardless of export. Keys are safe identifier segments (no literal dotted keys), so nesting cannot collide.
- Values are bare numbers/booleans in the unit declared by the parameter (its presentation unit, e.g. `mm`). A unit-qualified `{value: 19, unit: mm}` object is also accepted — it normalizes to the bare value — but a mismatched unit, a unit where none is declared, or a unit-suffixed string such as `"19mm"` is rejected.
- `globals` maps a module identity (for example `tsculpt/generation` or `tsculpt/manufacturing`) to a bucket of identifier fields. Every bucket is validated against its registered module declaration; unknown modules and fields are rejected. `grain` is exponential and must lie in roughly `0.05..20`.
- Buckets may be omitted. A partial document supplies only the values it lists; everything else keeps its current (declaration or earlier-layer) value. The JSON form encodes the same document.

## Layering and precedence

Later sources override earlier ones, lowest to highest:

1. Declaration defaults.
2. Project `defaultParams` (`tsculpt.config`).
3. Ordered profiles and presets (`--preset` / `--presets-file`, composed
   parents-first with locked fields skipped; see [Presets and
   batches](#presets-and-batches) below).
4. Document values (`--params-file`).
5. Explicit inline `--params`.

Resolution merges nested model objects by leaf (a partial `board: { length: 80 }` keeps the other board fields) and exposes the winning source per property path — pass `--save-params` to write the effective normalized snapshot, or inspect `resolveParameterLayers` / `resolveParameterSources` from `tsculpt` in code. Inline `--params` JSON uses the same nested object shape as the function input. Project `defaultParams` accepts `{ model: { width: 20 }, globals: { "tsculpt/generation": { grain: 0.25 } } }`; model-only defaults can remain a plain model object. Plain inline overrides are validated against the declared model schema even without a document.

## Loading, saving and failure behavior

Both hosts share one strict data-only decoder:

- Duplicate keys (in YAML and JSON alike), unknown keys or property paths (including a caption used as a key), literal dotted keys, incompatible versions, invalid types, units or bounds, custom YAML tags, non-finite numbers, unsafe keys (`__proto__`, `constructor`, `prototype`), anchors/aliases and merge keys are rejected **before** any state change or output write, and every error names the document path and property path.
- Loading is atomic: the viewer retains its prior settings and the CLI exits unsuccessfully leaving a preexisting output file untouched. Geometry and settings are written on separate paths (output STL vs. `--save-params`), each atomically; if both paths resolve to the same file the compile is rejected before anything is written.
- Model identity is the input property path, so moving a field into another object deliberately changes its path; there are no label aliases to migrate old captions. Declarations with conflicting metadata at a shared path fail before evaluation.

In the viewer, **Save…** downloads the current store as YAML or JSON and **Load…** opens a document; the scope selectors beside them choose the full document or a single bucket (**Full** / **Model** / **Globals**) to save or apply. A load either applies completely or reports the error and keeps the last valid values. On the CLI:

```sh
tsculpt compile example/coat-rack.sculpt.ts -e hub --params-file rack.yaml -o hub.stl
tsculpt compile example/coat-rack.sculpt.ts -e hub --params-file rack.json --params '{"rodDiameter":20}' --save-params effective.yaml -o hub.stl
```

## Presets and batches

A **preset** is a named partial parameter document: a subset of the model
and globals values above, optionally inheriting from other presets. A presets
file (version 2, YAML or JSON) collects named presets, finite named **axes**
for batch expansion, explicit named **variants**, and default batch
exports/locks:

```yaml
version: 2
presets:
  base:
    model:
      clearance: 0.2
  pla:
    parents: [base]          # parents expand first; later entries win
    model:
      materialDensity: 1.24
    globals:
      tsculpt/manufacturing:
        compensationEnabled: true
        xyShrinkage: 0.01
axes:
  material: [pla, abs]
exports: [pin, socket]
locks:
  - { scope: model, path: [clearance] }
  - { scope: global, module: tsculpt/manufacturing, path: [compensationEnabled] }
```

Resolution is part-level composition with per-key provenance: parents expand
in declared order (later parents override earlier ones, the preset itself
wins last), shared parents in a diamond apply once, and inheritance **cycles
are rejected by active path** (`cyclic preset inheritance: a -> b -> a`)
before anything is evaluated. Unknown presets/parents and preset values that
violate declarations (unknown property path, wrong type, out of range, library
mismatch) all fail with the presets path before evaluation — an incompatible
profile never writes output.

**Locks** block preset writes per field. Fields use structured addresses
(`{ scope: 'model', path: [...] }`, `{ scope: 'global', module, path: [...] }`)
persisted as objects; CLI locks also accept `model:<path>` or a JSON-encoded
address. In the viewer, each parameter has a Lock button; applying a preset
keeps locked values and lists the skips (attempted and kept values) above the
parameter list. On the CLI, repeat `--lock model:clearance` or
`--lock model:board.length` (locked fields are reported on stderr). Locks
never block document or inline values — presets are the layer they guard.

**Compare and reset.** Snapshots compare by stable id and declared unit, so
reordered-but-equal settings are identical. Resetting a field, a bucket, or
the whole model removes that override layer and reveals declaration defaults
(the per-field reset button, the section reset buttons, and — for saved
documents — the removed keys simply fall back to defaults at evaluation).
In the viewer, open the **Parameter actions** menu beside search and choose
**Presets**. Use **Load presets…** to open a presets file, then choose a
preset to apply it immediately. Use **Save preset…** to save the current
settings as a named preset. The scope comes from the **Save parameters**
mode (Full, Model, or Globals).

**Last-used (viewer only).** The opt-in *Restore last-used* toggle stores
your current overrides in browser storage scoped to the sculpt file and the
parameter schema version, and restores them on the next visit to that file.
Unknown property paths from an older schema are filtered out rather than restored.
The CLI never reads browser storage, so headless and batch builds are always
determined by project, presets, document and inline layers alone.

### Batch compiles

`--batch` expands the presets document over the selected exports — axes in
declaration order (later axes vary fastest), or explicit `variants:` when
declared — into one output per combination × export, named by the output
pattern (default `{variant}-{export}.{ext}`; placeholders `{variant}`,
`{export}`, `{ext}`, `{axis:<name>}`):

```bash
tsculpt compile example/parameters/presets.sculpt.ts \
  --presets-file example/parameters/presets.yaml \
  --batch --out-dir out-presets
# 2 sizes x 3 materials x 2 exports = 12 files + out-presets/manifest.json
```

Every combination is **preflighted before any evaluation**: presets resolved
(cycle/unknown/incompatible fail here), exports checked, output names
rendered and checked for duplicates (the error names both colliding
combinations and writes nothing), and paths kept inside `--out-dir`.
Evaluation then runs variant by variant with isolated snapshots: a failing
variant is reported by name, the others still compile, and the exit code is
non-zero. `manifest.json` maps each successful output (in repeatable plan
order) to its variant, export, resolved values and winning layer per field
(`preset:pla`, `params-file:…`, …); failed variants are recorded under
`failures`. `--variant <name>` (repeatable) restricts a batch to named
combinations; single builds use `--preset <name>` (repeatable, composed in
order) without `--batch`.

Runnable example: [`presets.sculpt.ts`](https://github.com/emedware/tsculpt/blob/main/example/parameters/presets.sculpt.ts)
with [`presets.yaml`](https://github.com/emedware/tsculpt/blob/main/example/parameters/presets.yaml)
beside it.

<<< @/demos/configuration-presets.sculpt.ts

<Demo name="configuration-presets" />

## Try it

Open `example/coat-rack.sculpt.ts` in `npx tsculpt dev`, set **Rod diameter** to 19 and **Show rods** on, then **Save…**. Reload the file, switch to the `foot` export (it receives the diameter without `Show rods`), and compile headlessly:

```sh
tsculpt compile example/coat-rack.sculpt.ts --params-file rack.yaml -e foot -o foot.stl
```

The JSON equivalent produces identical geometry. The embedded demo shows both parts together; the runnable example with matching `rack.yaml`/`rack.json` beside it lives in `example/parameters/parameter-files.sculpt.ts`.

<<< @/demos/parameter-files.sculpt.ts

<Demo name="parameter-files" />

## See also

- [Shared parameters](./parameter-controls.md) — one property path, one value across exports.
- [Parameter workspace](./parameter-workspace.md) — relevance discovery and scoped library buckets.
