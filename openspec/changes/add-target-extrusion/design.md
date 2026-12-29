# Design

## Context

The moving-plate workflow needs one affine cap. The earlier prototype solved a broader problem involving multiple intersecting surfaces. Its [backend evaluation](backend-evaluation.md) records that superseded experiment. Its task numbers, kernel choice and regression matrix are historical.

## Goals / Non-Goals

Support a horizontal plane, one selected planar face and signed axial clearance through the existing concrete and computed entry points. Reuse ordinary extrusion's profile support and precision expectations.

Exclude arbitrary mesh targets, nearest-hit searches, finite-face coverage, curved or piecewise caps, competing targets, switch lines, internal step walls and general planar arrangements. Future surface-target work requires a separate proposal.

## Decisions

### Resolve one reference

Keep the existing `extrudeToTarget` and `extrudeToFace` entry points and their concrete counterparts. Use a mutually exclusive options type for a world-Z height or one face selection with its current owner. Follow the existing persistent-selection conventions for owner resolution. The owner provides selection context only. A computed selection must follow the current geometry. Surface a lost or ambiguous reference and suppress stale output.

Represent a horizontal plane by a point at the specified Z and the positive Z normal. For a selected face, derive a point and unit normal from a nondegenerate triangle and check the remaining selected vertices against the same plane using the project's planarity conventions. Accept either winding. Reject nonplanar or degenerate references. Only the supporting plane matters. Document that the cap can extend beyond the physical face.

### Compute one affine height field

Let p be a base point, q a point on the plane, n its normal, v the unit extrusion direction and s the signed offset. Compute in a common local frame.

    t(p) = dot(n, q - p) / dot(n, v)
    cap(p) = p + (t(p) + s) v

Validate the profile frame, finite inputs, direction and plane denominator before division. Reject parallel or numerically indeterminate intersections. Require t and t + s to be positive at every profile vertex. Both are affine, so their extrema over each profile triangle occur at vertices. No interior ray sampling is required. Measure clearance along v even on inclined faces.

### Reuse profile connectivity

Use ordinary extrusion's triangulation, shared indices and ring winding. Replace each top position with the corresponding cap point. Preserve the base and connect corresponding boundary edges, including hole walls. Verify orientation for either extrusion direction. Check cap heights against the analytic plane equation independently of the manifold and volume checks.

### Migrate the prototype selectively

Preserve a recoverable snapshot of the staged prototype before replacing it. Reuse selection adapters, computed plumbing, relevant fixtures and demo scaffolding. Replace the generalized solver and remove its unused coverage module, options, report fields and tests after checking references. Keep unrelated work intact. Update callers and public docs in the same implementation change.

## Risks / Trade-offs

- A small face can define a much larger cap. Make the supporting-plane semantics visible in the demo and test an overhanging profile.
- A moved face can cease to resolve or cross the base. Revalidate on every evaluation and clear the previous result on failure.
- Nearly parallel inputs can amplify rounding. Use local differences and the existing geometry precision policy. Report an indeterminate intersection when a reliable forward distance cannot be established.
