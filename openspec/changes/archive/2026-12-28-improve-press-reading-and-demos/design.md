# Design

## Context

The Guide refactor is reflected in the current capability specs. Published pages still contain normative prose, and the checker enforces visible links on mapped English pages. The demo creates OrbitControls but draws only after computing geometry or resizing. The main viewer redraws on control events. Demo inputs use unrestricted stepping for both Decimal and Integer metadata, including the correctly declared Bézier Segments parameter.

## Goals / Non-Goals

**Goals**

- Preserve technical distinctions while making both locale trees readable.
- Reuse the current renderer and metadata pipeline and keep displayed and executed source identical.

**Non-Goals**

- Geometry changes, a new viewer framework or broader route restructuring.

## Decisions

### Prose and traceability

Rewrite the remaining requirement-heavy passages around what to do, what happens and how to handle limits. Review the English and Simplified Chinese trees, including Internals. Remove the checker rule requiring visible OpenSpec links while retaining capability coverage, mapped-page existence and locale checks. Update contribution and apply guidance to describe the map as the traceability mechanism. Use a residual heading and scenario scan to support editorial review, since a scan alone cannot verify the quality of the explanation.

### Viewport interaction

Use the existing OrbitControls and redraw on camera changes, following the main viewer's event-driven approach. Activation enables camera gestures and makes their scope apparent. Inactive controls must allow normal wheel and touch scrolling, including undoing any canvas touch-action setting imposed by controls. Reuse the camera across parameter recomputations and detach listeners and dispose controls when the component unmounts. Support focus and explicit exit without moving the page unexpectedly.

### Numeric controls and declaration checks

Use the existing metadata types and range arguments to derive input attributes and validate values before updating the state watched by the demo. Separate editable field text from values submitted to the sculpt so clearing a field or typing a partial number does not trigger a recompute. Match the main viewer conventions for numeric ranges and steps where appropriate, and share pure numeric rules if useful. Audit demos for correct labels, numeric kinds, ordered and usable bounds, and valid defaults. Exercise the main viewer's slider, field and emitted values and fix equivalent invalid-value paths while retaining its commit timing.

### Source formatting and layout

Apply Biome to the real demo files and break long imports, argument arrays and nested calls into readable units. Ensure nested content can shrink with the Guide column. Use safe visual wrapping for unusually narrow layouts and keep source copy behavior intact. Validate the built page at 360 CSS pixels and desktop width with the sidebar visible. A formatting pass alone cannot account for the width of nested or syntax-highlighted listings.

## Risks / Trade-offs

- Changing wheel or touch capture can trap scrolling. Test activation and release against actual page scroll and viewport changes.
- Applying one numeric normalization globally can round real decimal inputs. Cover integer, fractional decimal and invalid drafts through the real controls.
- A visual wrap can change how a listing copies. Verify copied source still matches the demo file.

## Migration Plan

Land the rewritten pages and corresponding traceability rule change together. Ship the runtime, declaration and source changes through the existing press build and demo checks. Roll back the associated docs and checker changes together if traceability validation needs to be restored.
