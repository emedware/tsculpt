## When you discover issues unrelated to your task

Append them to `openspec/debt.md` (create the file if missing) as:
`- [ ] <file/area> | <low|med|high> | <one-line summary>`

## Testing tiers

- `npm run test:smoke` — fast tier across all test types (unit, non-heavy integration, two browser smoke specs, Rust workspace). Use it during implementation and review rounds.
- `npm run test:ci` — full CI tier across all test types (all unit/integration including benchmarks/profiles/feature demos, full e2e, packaged skills/init/CLI suites, Rust workspace). Use it for final verification before completing or archiving.
- `npm run test:all` — smoke followed by the full CI tier.
- `npm test` / `npm run test:integration` remain the complete unit / integration suites. Smoke exclusions live in `vite.config.ts` (`*.ci.test.ts`) and `vitest.integration.config.ts` (`CI_ONLY_INTEGRATION`).
