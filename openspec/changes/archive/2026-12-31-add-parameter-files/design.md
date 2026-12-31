# Design

## Context

The compile command merges project defaults and inline JSON. The viewer needs a common portable representation for entire models and individual buckets. Integration points include src/cli/commands/compile.ts, src/cli/compiler.ts and viewer load/save. Prerequisites include add-parameter-buckets and add-parameter-workspace.

## Goals / Non-Goals

Provide portable parameter documents through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Define version 1 with model keyed by label, generation keyed by control and libraries keyed by package then bucket. Use a shared data-only YAML and JSON decoder with duplicate detection before object construction. Reject tags, nonfinite values and unsafe object keys.

Normalize to one typed snapshot before calling an export. Preserve --config project discovery, --export selection and legacy --params when no document is supplied. Include alias migrations for renamed labels and reject ambiguous old/new pairs.

Add full and partial save/load commands in the viewer, CLI --params-file and normalized parameter output via --save-params. Use separate paths for geometry and settings.

## Risks / Trade-offs

A yaml document repeats a model key. Expected handling — the viewer retains prior settings and CLI exits unsuccessfully with no output replacement. Test this alongside the success path before enabling the public interface.
