---
title: configuration-loading
---

# configuration-loading

Provide predictable configuration loading behavior across the supported
geometry workflows and their consumers.

## How it works

### Reliable configuration loading
The system satisfies the following observable behavior for supported inputs.

When users select a nondefault config filename with custom defaults, the selected file supplies settings and a later different config does not reuse cached values.

## Try it

Give a project durable defaults in `tsculpt.config.json` at the project root; a nondefault filename selects a different config without reusing cached values from another.

```json
{
  "defaultFormat": "stl",
  "defaultParams": { "Bore diameter": 8 }
}
```

Then `npx tsculpt compile src/parts/washer.sculpt.ts` exports with those defaults, and `--params` overrides still win for one run. See the [quickstart](./quickstart.md) for the keys.

## See also

- [Getting started](./quickstart.md)
