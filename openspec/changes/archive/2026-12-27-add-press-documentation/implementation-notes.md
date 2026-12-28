# Implementation notes

## Demo bundle measurements (task 2.5)

Measured from `npm --prefix press run build-demos` on 2026-12-27 (asset dir
`/demos/v0.1.0-<hash>`):

| Asset | Bytes |
|---|---|
| `boot.js` entry | 536,460 |
| shared runtime chunk | 902,546 |
| opentype chunk (text contours, via registry) | 601,664 |
| clipper2 glue chunk | 71,785 |
| `ts_csg_bg.wasm` | 253,838 |
| `ts_extrude_bg.wasm` | 26,304 |
| `clipper2z.wasm` (site root) | 183,223 |
| per-demo entries (plate largest) | ≤ 2,229 |
| three (VitePress lazy chunks, core+module) | ~693,397 |

Browser verification (Playwright probe against the built site): after the
page displayed, the idle pre-warm downloaded the boot/shared chunks and all
three WASM binaries; scrolling the plate demo into view then rendered in
81 ms with no further network requests (6,698 triangles). The pre-warm did
not block first paint in the smoke test, so no delay-to-intersection
fallback was needed.

## Decisions taken during implementation

- The change proposal says 43 specs; the repository actually contains 42
  capability directories under `openspec/specs/`. All 42 are mapped.
- The `zh-Hans` tree lives in `press/zh-Hans/` with VitePress locale key
  `zh-Hans` (URLs `/zh-Hans/...`). Each zh page carries a Chinese title and
  a translated purpose/introduction; the normative requirement text is
  retained in English and labelled as the original, since the English spec
  stays normative. Round-1 correction: every untranslated zh-Hans page carries `translationPending: true` (47 pages, listed by `check:docs` on every run); task 4.2 is unchecked until the full translation lands.
- Moved `docs/` files keep their content; their relative links to repository
  files outside the site (`../src/...`, `missing.md`, `../openspec/...`) were
  rewritten to GitHub URLs so the site build's dead-link check covers only
  site-internal routes. The former backlog file under the old docs directory moved to `openspec/missing.md`.
- The plate demo cuts its holes in the 2D profile before extrusion and
  unions the axle once: the naive repeated-3D-subtraction form produced
  ~127k faces and multi-minute evaluations.
- `press/public/_headers` declares the `/demos/*` immutable cache rule
  (honoured by Cloudflare Pages / Netlify-style hosts). Actual deployment
  to `tsculpt.emedware.dev` (task 5.5) is not done in this change: it needs
  host credentials, and the deploy provider remains an open question from
  the design. Until then the versioned asset paths keep any host correct.

## Round-1 amendments

- Task 4.2 unchecked: zh-Hans requirement bodies are not yet translated;
  pending markers added to all 47 untranslated zh pages and `check:docs`
  lists them. The 6 demo pages now carry the live demo in zh-Hans too.
- Published moved docs no longer carry backlog/debt text or links to the
  gitignored plans file; the backlog stays in `openspec/` only, enforced
  by `check:docs` on published pages.
- `check:docs` now scans all tracked text files (via `git ls-files`) for
  stale moved-path references, validates nav/sidebar link targets, and
  asserts manifest demo set == demo files and manifest version == root
  package version. Each was verified with a deliberate-failure test.
- Demo asset key now hashes the serialized esbuild config, both demo
  build scripts, and uses repo-root-relative boot imports.
- `clipper2z.wasm` is served from the versioned demo directory
  (`__TSCULPT_CLIPPER_WASM__` override in `src/algorithms/clipper2.ts`,
  default unchanged); `_headers` covers `/demos/*` and `/assets/*`.
- Task 5.5 amended to a recorded deferral (see tasks.md): deployment is
  external and needs host credentials; versioned assets + headers are
  ready so deployment is a publishing step, not a code change.

## Round-2 amendments

- Scanner allowlist: plain moved-path mentions inside `openspec/changes/`
  are historical planning text (this change's own proposal/design/spec
  name the old path when describing the move, wording restored in round
  2); relative-link resolution and all live files remain fully scanned.
- Published moved docs no longer carry deferred-work text (decimation
  complexity debt moved to `openspec/missing.md`; backend-optimization
  follow-up/deferred sections dropped). `check:docs` enforces curated
  deferred-work patterns on published pages.
- Spec delta amended: this change delivers deployment-ready build output
  for `tsculpt.emedware.dev`; live deployment is an explicit follow-up.
  Tasks 3.3 (live README-link resolution), 4.2 (full zh-Hans translation,
  follow-up change `translate-press-zh-hans`), and 5.5 (deployment) are
  honestly unchecked with recorded deferral reasons above.


## Round-3 amendments

- `openspec/missing.md` sibling benchmark links now point at
  `../press/docs/benchmarks.md`; the other stale archived-change links in the
  same moved backlog file (and two archive demo-backlog links) were updated
  after the new general resolver exposed them.
- `check-docs` now resolves relative Markdown links against the containing
  file for every tracked Markdown file (skipping fenced/inline code and
  external/root-absolute URLs), so broken sibling links fail by file and line.
  The plain stale-path exemption was narrowed from all of
  `openspec/changes/` to spec-delta prose on a line describing a move; the
  proposal/design wording was adjusted so only the normative spec sentence
  names the old backlog path.
- README documentation link restored to the currently live third-party site
  (`https://zread.ai/emedware/tsculpt`) until deployment; the change no longer
  presents the undeployed URL as live. Task 3.3 covers the delivered pages;
  switching the README link is recorded in `deploy-press-site` task 1.4.
- Follow-up changes created: `openspec/changes/translate-press-zh-hans/` for
  task 4.2 and `openspec/changes/deploy-press-site/` for task 5.5 (including
  the README link). Each uses `skip_specs: true` (content/operations only).
  Tasks 4.2 and 5.5 remain honestly unchecked and link their follow-up
  changes; tasks.md workflow note records the explicit archive command
  `openspec archive add-press-documentation --yes` acknowledging both deferred
  tasks.
- Quoted the `openspec/config.yaml` `operations.apply.guidance` entries so
  OpenSpec parses them as strings instead of YAML mappings (they were being
  ignored with a warning).

### Round-3 verification

- `npm --prefix press run check:docs`: passed (42 capabilities mapped,
  50 pages per locale, 6 demos, 47 translationPending pages listed).
- Deliberate failures verified and reverted: a broken sibling link in
  `openspec/missing.md` fails with file:line, a stale old path in `README.md`
  and in the change design fails, and a spec-delta line naming the old path
  without relocation wording fails; the normative move sentence still passes.
  Those checks are now committed as `press/scripts/test-check-docs.mjs` (see
  round 4) so no broken fixture lives in the documentation tree.
- `npm --prefix press run typecheck`, `check:demos` and `build`: all passed
  (build emitted the versioned demo bundle and sitemap; `check:demos`
  evaluated every demo at defaults and limits).
- `openspec validate add-press-documentation --strict`: valid;
  `openspec validate --all`: 76 passed, 0 failed (includes both follow-up
  changes). Apply/archive guidance is now parsed (quoted strings).
- Archive dry assessment in a temporary copy: `openspec archive
  add-press-documentation --json` without `--yes` exits with
  `archive_tasks_incomplete` (2 tasks: 4.2 and 5.5) without changing files;
  with `--yes` it archives the change and applies the 16 added requirements
  (`press-documentation`, `press-demos`).


## Round-4 amendments

- Broadened the stale-path relocation exemption from active spec deltas to all
  normative specs: `openspec/specs/**/spec.md`, active change deltas and
  `openspec/changes/archive/**/specs/**/spec.md`. Plain old-path mentions still
  fail outside local relocation prose (including non-relocation text in a
  spec), and relative links are still resolved in every tracked Markdown file.
- Added committed regression tests: `press/scripts/test-check-docs.mjs`, wired
  as `npm --prefix press run test:check-docs` in `press/package.json` and the
  docs CI job. It builds an isolated temporary git fixture and asserts:
  baseline relocation prose passes for active/main/archived specs; broken
  sibling link fails; stale plain path outside relocation fails; stale plain
  path inside an archived spec without relocation fails; stale relative link
  in a main spec fails; stale nav target fails.
- Archive-readiness fix found by simulating the archived layout: after
  `openspec archive --yes`, `press-demos` and `press-documentation` become
  main `openspec/specs/` capabilities, so they are now mapped in
  `press/spec-map.json` (to `docs/contributing-docs.md`, which links both
  normative specs in English and Chinese). `check:docs` accepts spec-map
  entries for capabilities declared by active/archived delta specs until they
  land in main specs, so the map passes before and after archive.
- Simulated archived layout (temp copy, `git add`, `openspec archive
  add-press-documentation --yes`): `check:docs` passes with 44 capabilities
  mapped and 50 pages per locale; `test:check-docs` passes; `openspec
  validate --all` passes (77 items).
