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

## Implementation notes (round 1)

- Canonical stats: `packMeshForTransfer` attaches `analyzePack(pack)` — stats of
  the unpacked (`MeshBase`-deduped) form that export produces, not of the source
  mesh. A non-indexed soup (36v, open) therefore reports the watertight 8v box
  it exports as; see the duplicate-vertex regression test in `pack.test.ts`.
- Stage benchmark (ad-hoc `tsx` run, sphere 162v/320f, 30 iters, machine-local,
  indicative only): old pack+structured-clone+unpack ≈0.31ms/iter; new
  packForTransfer (incl. worker stats)+transfer ≈0.60ms/iter; +unpack ≈0.65ms.
  The worker unpack+analyze dominates the pack stage; transfer itself is
  negligible. The win is removing unpack + (repeated) analyze from the main
  thread, not raw pack speed — hence no worker-computed normals were added
  ("measure before adding worker normals"); the viewer still computes normals.
