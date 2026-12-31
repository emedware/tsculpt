# Design

## Context

The single-mesh file handler cannot retain independent body placement. Integration points include src/io, CLI and viewer export. Prerequisites include add-local-coordinate-frames.

## Goals / Non-Goals

Provide multi-part export through reusable public interfaces. Keep existing unconfigured models working. Avoid special cases tied to one example or printer.

## Decisions

Add an assembly writer beside src/io file handlers with stable part IDs, millimeter units, names, instancing and separate assembly and print transforms.

Write 3MF object resources and build items with a companion placement manifest for both coordinate sets. Offer separate part files with the same manifest. Preserve existing single-mesh writers.

Validate package structure with an independent reader and compare each transformed part with its source.

## Risks / Trade-offs

Duplicate ids or nonfinite transforms are supplied. The operation must reject before writing any package or part files. Test this alongside the success path before enabling the public interface.
