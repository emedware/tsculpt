13. add-solid-fillet-chamfer
14. add-shell-hollow
15. add-solid-loft
16. add-text-to-contour
17. add-mesh-projection-and-thickening
18. extend-mesh-repair-topology
19. add-mesh-subdivision-and-decimation
20. add-local-coordinate-frames
21. add-planar-face-with-holes
22. extend-solid-loft-correspondence
23. extend-solid-fillet-selection
24. add-hole-features

## Readable modeling at direct mesh speed

Items 13 and 15 are intermediate milestones. Archive each before applying its extension (23 and 22 respectively). The extensions replace the earlier rejection rules. Complete both before treating solid edge treatments and lofts as ready for general use. Frames precede spatial faces, and both precede holes.

- [Frames](changes/add-local-coordinate-frames/proposal.md) place and reflect parts without manual trigonometry.
- [Planar patches](changes/add-planar-face-with-holes/proposal.md) preserve shared boundaries around cutouts.
- [Loft correspondence](changes/extend-solid-loft-correspondence/proposal.md) joins unequal loops with anchors and persistent through holes.
- [Edge treatments](changes/extend-solid-fillet-selection/proposal.md) cover selected chains, circular rims, recesses and multi-edge junctions for both fillets and chamfers.
- [Hole features](changes/add-hole-features/proposal.md) cover batch, blind, through, tapered and recessed cuts.

### Parity protocol

Keep the current direct coat-rack as a frozen benchmark. At integration, express the hub, foot and rod preview through public operations without per-triangle construction or model-specific kernel branches. Exercise default and extreme depth and tilt, both preview states and the independent fixture for each change. Match sampling and compare dimensions, cross sections, volume and topology against the reference before comparing speed. Require closed printable solids and exact intended boundaries on open patches.

Run paired alternating trials on the same machine and backend, at least 30 pairs per workload. Report cold and warm median and p95 separately, plus triangle counts and Boolean calls. Target parity or better. Investigate any slowdown and block completion if a paired 95% bootstrap interval for the median difference lies entirely above zero. Repeat noisy results with more trials. Keep wall-clock measurements out of cross-machine CI assertions. Move this protocol into docs/benchmarks.md before retiring these roadmap entries.
