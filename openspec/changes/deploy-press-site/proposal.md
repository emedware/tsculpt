# Proposal

## Why

The `press/` documentation site builds as deployment-ready output, but live publishing at `tsculpt.emedware.dev` was deferred from `add-press-documentation` (task 5.5) because host credentials and provider selection were unavailable then. The domain currently resolves to Vercel and answers `DEPLOYMENT_NOT_FOUND`: nothing is deployed.

## What Changes

- Publish the built `press/` site to `tsculpt.emedware.dev` through the committed Vercel configuration (`press/vercel.json`), which installs both package roots, builds the three WASM targets and the site, and sets immutable cache headers for `/demos/*` and `/assets/*`.
- Verify the site is live with a valid certificate, and that a second visit serves the runtime, viewer and WASM from cache without downloading their bodies again.
- Switch the README documentation link from the third-party mirror (`https://zread.ai/emedware/tsculpt`) to the deployed site once it is live.

## Capabilities

### New Capabilities

- `press-deployment` — live publishing of the documentation site and its immutable asset caching.

### Modified Capabilities

None.

## Impact

Affects the external Vercel project and domain credentials, `press/vercel.json` (already committed) and README links. Follows `add-press-documentation` task 5.5 and the `press-documentation` specification.
