# Design

## Context

The source sketch in `openspec/parms-refactor.ts` uses a callable defaults object. Today `src/vite/paramMetadata.ts` collects leaves from destructuring and `reconstructParameterArguments` maps flat labels back to nested arguments. Numeric range assertions erase to number, so source metadata must accompany runtime defaults.

## Goals / Non-Goals

Write each design field once. Support ordinary direct TypeScript calls, independently callable parts and host discovery. This change concerns model parameters. Printing context ownership and geometric placement have their own designs.

## Decisions

Use the following position fixture as the public API acceptance example:

```ts
const positionBucket = parameterBucket({
  /** X position */ x: 0,
  /** Y position */ y: 0,
  /** Steps */ steps: 1 as Integer<0, 10>,
})

type PositionInput = typeof positionBucket.Input
export function part(
  { target = {}, ...root }: PositionInput & { target?: PositionInput } = {},
) {
  const from = positionBucket(root)
  const to = positionBucket(target)
  return drawPath(from, to)
}
```

The proposed helper mutates each supplied object. Root rest destructuring creates a fresh object while target references the caller's object. The resolved return type supports arithmetic without a non-null assertion. Calling the helper for side effects also fills a supplied target; TypeScript consumers needing a fully resolved static type use its return. Input is a type witness. Direct calls operate on writable partial inputs. Managed hosts validate external values before invoking the sculpt and build fresh argument objects per evaluation.

Recognize the imported bucket factory, const definitions, calls on root rest and named input bindings, and explicit key projections. Follow local aliases and statically resolvable imports. Carry descriptors with packaged buckets whose source metadata is erased. Unsupported dynamic mounts need an actionable discovery diagnostic. The runtime resolver fills its own fields even when root rest contains fields for another bucket. Validate unknown paths against the complete file schema and reconstruct only the selected export's arguments.

Store identity as path segments. Serialize nested objects for model values and use dotted identifier paths in selectors such as `model:target.x`. Restrict new model keys to safe identifier segments so a literal dotted key cannot collide with nesting. Resolve the property side of destructuring aliases. Reuse existing validation, numeric metadata and namespace handling. CLI example: `--params '{"x":2,"target":{"x":9}}'`. A field's first JSDoc summary line is its caption, additional prose supplies help, and an undocumented field displays its identifier. Apply the same rule to inline scalar declarations.

For the enclosure, mount the board definition under board in each participating export. Use an explicit projection such as `boardBucket.pick('length', 'width')` where only the footprint applies. Discover all fields of the mounted projection even when an operation is conditional. Matching paths across exports share a value. Moving a field into another object deliberately changes its path.

## Risks / Trade-offs

In-place resolution makes ownership observable; cover reference equality and isolation across evaluations. Static discovery must avoid executing arbitrary sculpt code. Use one extracted descriptor for viewer, CLI and batch so metadata and input reconstruction agree. Rewrite shipped CLI examples, configuration, locks and fixtures in the same alpha change. Omit compatibility readers and label aliases.
