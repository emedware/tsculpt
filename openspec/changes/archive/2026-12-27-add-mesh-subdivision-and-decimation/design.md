# Design

## Context

The library has smoothing and primitive-specific subdivisions, but lacks general subdivision and decimation for authored meshes.

## Goals / Non-Goals

**Goals**

- Refine and simplify authored triangle meshes.

**Non-Goals**

- Changes to unrelated sculpt operations or file formats.

## Decisions

Use indexed adjacency and begin with Loop subdivision on triangle meshes and topology-checked edge collapse for decimation. Preserve boundary loops and reject unsupported non-manifold inputs. Expose an iteration count and a triangle target respectively, reporting when topology prevents further reduction.

## Risks / Trade-offs

Topology preservation can stop decimation early. Expose the achieved triangle count.
