# Design

## Context

`add-press-documentation` created the mirrored locale tree and marked untranslated pages with `translationPending: true`. The English tree stays normative; `press/spec-map.json` and navigation are already complete for both locales.

## Goals / Non-Goals

Translate all pending zh-Hans pages faithfully from their English sources. Keep locale page parity, links, code examples and `<Demo>`/`<<<` source references unchanged. Do not edit English content or add new capabilities.

## Decisions

- Work page by page, mirroring the English structure and keeping technical identifiers and code verbatim. Remove the `translationPending: true` line only after the body is translated.
- Preserve useful localized navigation and source links. Use the capability map for OpenSpec traceability.
- Verify with `npm --prefix press run check:docs` (no `translationPending` pages) and spot-check at least three pages against their English sources.

## Risks / Trade-offs

- Translation drift if the English page changes concurrently → update the zh page in the same change as required by the `press-documentation` applied-change rule.

## Migration Plan

1. Translate pending zh-Hans pages and clear their markers.
2. Run `npm --prefix press run check:docs` and `npm --prefix press run build`.

## Open Questions

None.
