# Design

## Context

The preview currently clones packed buffers, reconstructs object meshes, then allocates new GPU upload arrays. Viewer updates also eagerly rebuild edges and grid labels.

The worker currently sends a `MeshPack` through `workerRef.ts`; `EntryViewer.vue` unpacks it before `Viewer.vue` rebuilds attributes. Statistics currently call `viewed.analyze()` from the parameters panel.

## Goals / Non-Goals

**Goals**

- Transfer typed mesh data directly to the preview.

**Non-Goals**

- Changes to unrelated sculpt operations or file formats.

## Decisions

Use worker-owned response buffers and explicit transfer lists in workerRef. Avoid detaching mesh or cache storage. Feed packed attributes to the viewer, compute diagnostics and status off the main thread, and materialize objects on demand for export and editing. Preserve flat and smooth shading. Cache grids by effective bounds/step and lazily build edge overlays per geometry. Measure before adding worker normals. SharedArrayBuffer, LOD and pooling can wait for evidence.

Confirm that STL export remains equivalent and that reference grids, normals, and edge overlays are disposed on a geometry change or unmount.

## Risks / Trade-offs

Transfer detaches buffers. Test consecutive renders and export after preview to detect detached cached geometry.
