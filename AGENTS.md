## When you discover issues unrelated to your task

Append them to `openspec/debt.md` (create the file if missing) as:
`- [ ] <file/area> | <low|med|high> | <one-line summary>`

## Testing tiers

- `npm run test:smoke` — local fast tier across all test types (unit, non-heavy integration, two browser smoke specs, Rust workspace). Use it during implementation and review rounds, plus targeted tests for changed areas.
- `npm run test:ci` — full CI tier, reserved for GitHub Actions. Do not run it locally in the OpenSpec loop; GitHub runs it on push/PR.
- `npm test` / `npm run test:integration` remain the complete unit / integration suites. Smoke exclusions live in `vite.config.ts` (`*.ci.test.ts`) and `vitest.integration.config.ts` (`CI_ONLY_INTEGRATION`).
