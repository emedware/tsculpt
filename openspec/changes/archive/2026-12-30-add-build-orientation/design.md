# Design

## Context

Orientation trades bed adhesion against supports and fit quality. Integration points include the optional manufacturing library and viewer diagnostics. Prerequisites include add-print-feature-analysis.

## Goals / Non-Goals

Provide orientation and supports through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Transform each candidate into print coordinates and compare successive layer footprints. Classify bridges by supported endpoints and islands by missing preceding contact.

Rank by explicit weights and show raw contact, bridge spans, unsupported area and affected mating faces. Keep optional hole changes and detachable support bodies separate.

Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## Risks / Trade-offs

A requested support would block a protected fit surface. The operation must flag the conflict before adding geometry. Test this alongside the success path before enabling the public interface.
