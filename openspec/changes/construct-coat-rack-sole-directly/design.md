# Design

## Context

The example already intersects three apex edges with the sole plane. Benchmark assertions currently require ts-csg for every fixture.

## Goals / Non-Goals

Keep socket dimensions, orientation, tessellation and printable topology. Avoid changing the general Boolean engine here.

## Decisions

Share the ridge outline and outward cap between modes. Keep the wall profiles and rotations mode-specific. This removes the cut without reducing socket resolution.

Freeze the original pointed construction and explicit ts-csg subtraction in test support before editing the example. Keep the original benchmark ID for that reference and add a direct fixture with the same parameters. Scope backend assertions per fixture and preserve the four-cylinder control.

## Risks / Trade-offs

Different triangulations → compare volume, bounds, sections and oriented edge incidences independently of triangle order. A future accelerated adapter could mask the baseline → force the raw reference path.
