# Design

## Context

A final seated view misses collisions during insertion. Integration points include the optional manufacturing library and viewer diagnostics. Prerequisites include add-mating-fits.

## Goals / Non-Goals

Provide assembly checks through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Traverse part bounding hierarchies at sampled poses and both tolerance extremes. Refine near contact and compute signed separation and witness points.

Distinguish intentional press zones from collisions. Report pose spacing, uncertainty and unresolved travel intervals.

Expose measurements in the part frame and test the same assembly in a rotated build frame. Keep calibration scoped to the current evaluation.

## Risks / Trade-offs

The sampling budget runs out near contact. The operation must mark that interval unresolved rather than declaring the path clear. Test this alongside the success path before enabling the public interface.
