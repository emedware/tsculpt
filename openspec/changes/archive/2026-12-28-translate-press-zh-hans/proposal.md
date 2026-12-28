# Proposal

## Why

The `add-press-documentation` change delivered the bilingual site structure with a complete `zh-Hans` page set, but 42 pages still carry `translationPending: true`. Their headings or summaries are available in Chinese, with English instructions or links to the English guide.

## What Changes

- Translate every pending page under `press/zh-Hans/` from its English counterpart under `press/`, preserving headings, links, code samples and demo components.
- Clear `translationPending` from each translated page and make `check:docs` report zero pending pages.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This is a documentation-content follow-up to `press-documentation`; no requirement text changes.

## Impact

Only `press/zh-Hans/**/*.md` and the pending list reported by `press/scripts/check-docs.mjs`; no runtime or English documentation changes.
