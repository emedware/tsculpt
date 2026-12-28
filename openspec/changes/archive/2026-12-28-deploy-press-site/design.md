# Design

## Context

`press/` builds a static VitePress site for the `tsculpt.emedware.dev` root. `press/vercel.json` (committed) pins the provider build: it installs the root and `press/` packages, builds the three WASM targets (`ts-extrude`, `ts-math`, `ts-csg`), runs `npm --prefix press run build`, outputs `.vitepress/dist`, and declares immutable `Cache-Control` for `/demos/:path*` and `/assets/:path*`. `press/public/_headers` carries the same immutable rules for hosts that honour `_headers`.

## Goals / Non-Goals

Goals: a live deployment at `https://tsculpt.emedware.dev` whose demo runtime, viewer and WASM are served from cache on a second visit. Non-goals: changing site content, build output or the WASM set on pre-warm; adding a CI deployment pipeline beyond what the host configuration provides.

## Decisions

Provider selection is Vercel: the domain already resolves to Vercel and the deployment configuration is committed in `press/vercel.json`. Publishing needs a credentialled Vercel session or repository connection; both are external to the repository and unavailable in the automated environment.

The cache verification reuses the press Playwright smoke (`e2e/press.spec.ts`, "reuses runtime") against the deployed origin once it is live, checking that a second demo page renders without a fresh body for `boot.js` and the WASM assets.

## Risks / Trade-offs

Deployment and live cache verification depend on host credentials that cannot be committed; until they are supplied the site stays unpublished and the README link stays on the current mirror.
