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
  "defaultParams": {
    "model": { "bore": 8 },
    "globals": { "tsculpt/generation": { "grain": 0.25 } }
  }
}
```

Model-only defaults may also use `"defaultParams": { "bore": 8 }`. To configure globals, use the structured `model`/`globals` form above; it layers each global field below profiles, presets and parameter documents. Inline `--params` supplies model fields only and is validated even without a parameter document.

Then `npx tsculpt compile src/parts/washer.sculpt.ts` exports with those defaults, and `--params` overrides still win for one run. See the [quickstart](./quickstart.md) for the keys.

## See also

- [Getting started](./quickstart.md)
