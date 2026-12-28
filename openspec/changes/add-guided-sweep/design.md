# Design

## Context

The path helper alone cannot constrain a changing profile against a rail. Integration points include src/core public and computed geometry APIs. Prerequisites include add-local-coordinate-frames.

## Goals / Non-Goals

Provide advanced sweep through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Transport an orthogonal frame by minimal rotation along sampled arc length. Interpolate profile stations and twist, then correct closed-loop residual rotation.

Project guide offsets onto normal planes and align the designated profile anchor. Validate stations and self-intersections.

Compare a parameter edit against direct mesh construction at equal sampling using press/docs/benchmarks.md. Verify boundary incidence, winding and expected dimensions before timing.

## Risks / Trade-offs

The guide crosses the path at a constrained station. The operation must identify the singular station and request a replacement direction. Test this alongside the success path before enabling the public interface.
