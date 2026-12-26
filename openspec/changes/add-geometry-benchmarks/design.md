# Design

## Context

The optimization plan relies on estimates. Comparable geometry and preview measurements are needed to judge proposed changes.

The four-cylinder workload can be measured before the topology fix. A baseline report must expose its open edges so a faster invalid result cannot be mistaken for an improvement.

## Goals / Non-Goals

**Goals**

- Measure representative geometry and preview workloads.

**Non-Goals**

- Changes to unrelated sculpt operations or file formats.

## Decisions

Use fixed parameter sequences and cutter fixtures, separate cold initialization from warmed repeated samples, and record backend, environment, counts and topology with timings. Expose stages for compute, pack/transfer and viewer update when exercised. Keep machine-dependent timings informational.

Run the fixed edit sequence at documented parameter values and report sample counts, median and p95 alongside topology and triangle counts.

## Risks / Trade-offs

Wall-clock timings vary across runs. Keep comparisons tied to the same environment and report distributions and geometry counts.

## Rollout order

Use the Boolean closure changes as the correctness gate for CSG optimization. The harness can capture a pre-fix baseline as long as it reports open edges. Use the resulting measurements to guide typed-array transfer and preview updates first, then cross-parameter caching and any remaining viewer rebuild work. Evaluate backend changes after those measurements are available.
