---
name: tsculpt-export
description: "Use the npm tsculpt CLI to select scene functions, override parameters, preview files and export STL or other mesh formats."
---

# Compile and export tsculpt models

Run in the consuming project. Check `tsculpt.config.json` for default parameters. Create output directories first. Specify both format and filename. Avoid redirecting binary stdout into logs.

```sh
npx tsculpt compile src/part.tsculpt.ts -e small --params '{"Radius":4}' -f stl -o small.stl
npx tsculpt compile src/part.tsculpt.ts -f obj -o main.obj
npx tsculpt dev -d . -e small
```

Each selected export must be a function returning a mesh. For “not a function” check spelling, default versus named export and whether the file exported a value directly. For missing output check the exit code, write access and relative paths. Verify actual file contents and reopen with a compatible reader. CLI options include amf, x3d, svg and dxf. Confirm serializer support for the requested geometry before promising a drawing. Preserve the editable TypeScript alongside requested artifacts.

## Working example

Save as `src/part.tsculpt.ts` in the project and run `npx tsculpt compile src/part.tsculpt.ts -f stl -o part.stl`. Use a fresh filename when needed.

```ts
import { sphere } from 'tsculpt'

export default function main() {
  return sphere({ radius: 8 })
}

export function small({ Radius = 3 } = {}) {
  return sphere({ radius: Radius })
}
```
