# Tasks

## 1. Deploy and verify

- [ ] 1.1 Connect the repository to a Vercel project (or run a credentialled deploy) using the committed `press/vercel.json`, so `tsculpt.emedware.dev` serves the built site.
- [ ] 1.2 Verify `https://tsculpt.emedware.dev` is live with a valid certificate and serves `/docs/quickstart.html` and a demo page (no `DEPLOYMENT_NOT_FOUND`).
- [ ] 1.3 Verify responses under `/demos/*` and `/assets/*` carry `Cache-Control: public, max-age=31536000, immutable` and that a second visit serves the demo runtime, viewer and WASM from cache without downloading their bodies.
- [ ] 1.4 Switch the README documentation link from `https://zread.ai/emedware/tsculpt` to the deployed site once it is live.

## 2. Delivery

- [ ] 2.1 Run `npm --prefix press run build`, `npm --prefix press run check:docs` and the press smoke (`npx playwright test --config=e2e/press.playwright.config.ts`); keep the `press-documentation` spec's live-deployment scenario and this change's spec in step.
