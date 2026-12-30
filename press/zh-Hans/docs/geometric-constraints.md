---
title: 几何约束
translationPending: true
---

# 几何约束

`createConstraintSystem(options)`（有状态基础接口）与
`solveConstraints(options)`（计算接口）在标量变量和 2D/3D 点变量上求解具名线性与角度约束残差。有状态系统在编辑过程中维持尺寸关系、对齐、同心、相切与垂直约束，报告自由度和冲突约束，并在求解冲突时保留上一次有效解。

<<< @/demos/constraints.sculpt.ts

<Demo name="constraints" />

## API

```ts
import { createConstraintSystem } from 'tsculpt'

const system = createConstraintSystem({
  variables: { radius: 5 },
  constraints: [
    { name: 'shaft diameter', kind: 'linear', terms: { radius: 2 }, value: 10 },
  ],
})
const result = system.solve()
system.setConstraintValue('shaft diameter', 8)
const resized = system.solve()
```

变量为具名有限数字（标量）或非空数组（2D/3D 点）。每个约束可带唯一 `name`（默认 `<kind>-<index>`）：

- `dimension` — `{ variable, value }` 设置标量目标值（模型单位）。
- `distance` — `{ from, to, value }` 固定两个等维点之间的距离（非负）。
- `align` — `{ a, axis, b | value }` 将点 `a` 的某个坐标与点 `b` 或数值对齐，轴可为 `0/1/2` 或 `'x'/'y'/'z'`。
- `concentric` — `{ a, b }` 使两个点变量或圆引用 `{ center, radius }` 同心。
- `tangent` — `{ a, b, mode? }` 使两个圆相切；`mode: 'external'`（默认）使用 `r₁ + r₂`，`'internal'` 使用 `|r₁ − r₂|`。
- `perpendicular` — `{ a: [from, to], b: [from, to] }` 约束两条点对连线成 90°（弧度残差）。
- `linear` — `{ terms: { variable: coefficient }, value? }` 计算标量系数和与目标值之差（默认目标 `0`）。
- `residual` — `{ variables, evaluate, unit? }` 定义具名自定义残差，单位可为 `'linear'`（默认）或 `'angular'`。

## 容差、分组与报告

线性残差以模型单位计，`tolerance` 默认 `1e-6`；角度残差以弧度计，`angleTolerance` 默认 `1e-6`。`maxIterations` 默认 `100`，`stepTolerance` 默认 `1e-12`，`rankTolerance` 默认 `1e-7`。非法选项、未知或重名约束、维数不匹配、非有限值、负距离以及格式错误的约束定义会抛出包含名称的描述性错误。

相连变量组使用确定性种子（已提交值加上通过 `setVariable` 暂存的种子）独立求解。仅当每个残差都在对应单位容差内时才提交。雅可比秩将自由变量与不相容约束区分开：

- `status: 'solved'` — 收敛且 `degreesOfFreedom === 0`。
- `status: 'underconstrained'` — 已收敛但仍有自由度；解会提交并报告剩余自由度（例如仅沿一条线约束的平面点报告 1 个自由度）。
- `status: 'conflict'` — 至少一个残差超出容差；`ok` 与 `committed` 为 `false`，`conflictingConstraints` 给出最小冲突约束核心，`violatedConstraints` 列出所有违反约束，省略 `solution`，`values` 保留上一次有效解，`attemptedValues` 给出最小二乘尝试值。

`solve()` 返回 `ok`、`status`、`converged`、`committed`、`degreesOfFreedom`、`rank`、`variableCount`、`namedVariableCount`、`constraintCount`、`values`、`attemptedValues`、`conflictingConstraints`、`violatedConstraints`、逐约束 `residuals`、逐组 `groups`、容差及可读 `message`。

`updateConstraint(name, patch)` 更新约束字段（不能改 `name`/`kind`），`setConstraintValue(name, value)` 更新 `dimension`、`distance`、`linear` 或单点 `align` 的数值目标；`setVariable(name, value)` 暂存初始种子直到收敛提交。计算接口 `solveConstraints(options)` 解析计算变量/约束/选项并观察普通选项对象的变更；它每次都从传入值重新求解，若需跨冲突编辑保留上一次有效解，请使用 `createConstraintSystem`。

## 示例与命令

`example/features/constraints.sculpt.ts` 默认导出在同心套筒内调整 32 段轴径（轴高 20、套筒高 12、径向间隙 2、壁厚 3），并在控制台或 CLI stderr 输出中心、间隙与直径误差；`free` 导出添加一个自由平面点以报告 1 个剩余自由度；`conflict` 导出在半径尺寸仍为 5 时将直径改为 14，报告两个冲突约束并保留上一次有效的 10 mm 轴。

## 延伸阅读

- [参数控制](./parameter-controls.md)
- [实体变形](./solid-deformation.md)
- [基准测试](./benchmarks.md)
