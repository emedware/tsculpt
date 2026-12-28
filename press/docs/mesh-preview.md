---
title: mesh-preview
---

# mesh-preview

The mesh preview can consume transferable typed geometry data directly while preserving display modes, statistics and export.

## How it works

### Typed mesh preview transport

The mesh preview consumes transferable typed geometry data directly while preserving display modes, statistics and export.

When a user changes a mesh parameter and then exports the preview, the viewer updates from transferred attributes, displays statistics and exports the latest geometry without detaching reusable data.

### Conditional preview rebuilds

The viewer updates geometry-dependent overlays only when their inputs change or the active display mode requests them.

When new geometry arrives with the same effective grid and edges hidden, the grid is reused and hidden edge geometry is deferred.

### Crease-aware shading

Solid and solid-with-edges previews smooth shading across shared edges whose face normals differ by less than 30°, and keep a sharp crease at 30° or more. The split is render-only: the original mesh is unchanged, so statistics and export still use the source triangles.

The 30° cutoff keeps a finely tessellated curve (for example the 7.5° steps of a 48-sided cylinder wall) smooth while separating a flat cap from the vertical wall below it. A coarser curve whose facets step by 30° or more shows visible facets at the cutoff — that is the trade-off of a fixed threshold.

Prepared shading is computed once when the displayed geometry changes and reused across display-mode switches; wireframe mode follows the original source triangles.

### Single initial render
The viewer renders each newly selected entry once with resolved defaults and overrides.

When entry parameters arrive after global settings, only the combined values trigger a render.

### Latest pending edit
Each viewer keeps at most one running and one pending preview, and ignores superseded results and errors. If you need every intermediate result, wait for each preview to finish before editing again; rapid edits deliberately drop all but the latest pending one.

When B and C arrive while A is running, C runs next and B never starts; an export requested after C uses C, the latest pending edit. Discard B's result rather than waiting for it; B is never shown.

### Deferred preview statistics
Geometry is displayable before analysis completes and only matching statistics appear.

When analysis of A finishes after B appears, A statistics stay hidden and B receives its own analysis.

### Delayed progress
The cog appears only after 100 ms of continuous pending geometry and clears on completion, failure or navigation.

When geometry and statistics both arrive after 60 ms, the cog never appears. If geometry arrives quickly but analysis alone remains pending past 100 ms, the cog, elapsed time and **Cancel render** appear for the analysis stall instead.

When a refresh remains pending past 100 ms, the cog appears over the previous mesh until the latest geometry settles.

### Elapsed progress and cancellation

If a render or analysis is still pending past the 100 ms indicator, the viewer also shows the elapsed time in seconds while work is in flight, next to a **Cancel render** button. The elapsed display clears as soon as the latest geometry and statistics settle, on failure, or when you navigate away; short renders show nothing extra.

Choosing **Cancel render** discards the running job and any queued pending edit by restarting the render worker, keeps the previous displayed mesh and statistics on screen, and shows a short *Render cancelled* status that clears on the next render. Results arriving from the discarded worker are ignored, so a stale result cannot replace what you see, and your next edit renders normally on the fresh worker. Cancel again if a later render also stalls — each cancel replaces the worker. Cancelling during an analysis-only stall similarly restarts the analysis worker and keeps the displayed geometry. Exporting or repairing immediately after a cancel uses the preserved mesh and its statistics.

Worker requests have a finite timeout (120 seconds by default, configurable by the host): if a request receives no response within that time it fails with a descriptive `Worker request <type> timed out after <ms>ms` error, the viewer leaves the pending state showing that error, and the timed-out worker is replaced so the next edit can render. Very long legitimate renders may exceed 120 seconds on a slow device — raise the configured timeout for heavy models rather than disabling it, or cancel and retry the edit.

## Try it

Preview a sculpt interactively and export what you see: start the viewer, select the entry, and the preview renders once with resolved defaults; edits show one running and one pending render (superseded results are ignored), statistics appear when analysis matches the displayed geometry, and **Export** downloads the currently displayed mesh.

```bash
npx tsculpt dev   # default port 5573; open the printed URL
```

Change a parameter, export STL from the viewer, and compare with `npx tsculpt compile` of the same file — both use the latest geometry.

## See also

- [Getting started](./quickstart.md)
