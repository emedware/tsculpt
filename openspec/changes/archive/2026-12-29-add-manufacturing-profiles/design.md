# Design

## Context

Printable parts require process settings that would clutter unrelated models and can double-count slicer corrections. Integration points include optional tsculpt/manufacturing entry point, package exports and profile editor. Prerequisites include add-configuration-presets.

## Goals / Non-Goals

Provide optional printer and material catalogs through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Publish fit, printers and materials via the library descriptor contract. Use stable catalog IDs, editable user copies, explicit units and versioned calibration records keyed by printer, material, process, orientation and feature class.

Resolve input allowance independently of process corrections. Apply opt-in compensation in build coordinates once after placement. Record applied corrections and flag slicer overlap when supplied. Avoid inferring actual slicer state.

Generate labeled coupon pairs from candidate gaps in the target orientation. Save user measurements separately from nominal values and show effective corrections in the viewer.

## Risks / Trade-offs

A corrected mesh is previewed then exported with the same profile. Expected handling — the export applies the corrections once and lists nominal and compensated dimensions. Test this alongside the success path before enabling the public interface.
