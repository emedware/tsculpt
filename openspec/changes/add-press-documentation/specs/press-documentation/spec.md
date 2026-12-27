# Spec Delta

## Purpose

Publishes what tsculpt implements as a bilingual documentation site whose pages are traceable to the OpenSpec capabilities they describe.

## ADDED Requirements

### Requirement: Site published from `press/` at `tsculpt.emedware.dev`

A static documentation site SHALL be built from `press/` and served at `tsculpt.emedware.dev` from the site root. Its build SHALL be self-contained in `press/`, SHALL fail when an internal link, navigation entry or mapped page is missing, and SHALL NOT include files outside the documentation source in its output.

#### Scenario: Default site build

- **WHEN** the documentation build runs in `press/`
- **THEN** a static site is produced for the `tsculpt.emedware.dev` root with a sitemap naming that host

#### Scenario: Broken internal link fails the build

- **WHEN** a documentation page or navigation entry references a route that does not exist
- **THEN** the documentation build fails and names the offending link

### Requirement: Every spec capability is documented

Every capability directory under `openspec/specs/` SHALL be mapped to at least one documentation page in a committed mapping. A documentation check SHALL fail when a capability has no mapping entry, when a mapping entry names a page that does not exist, or when a mapped page is missing in either locale.

#### Scenario: New capability without documentation

- **WHEN** `openspec/specs/` contains a capability that no mapping entry names
- **THEN** the documentation check fails naming that capability

#### Scenario: Mapping names a missing page

- **WHEN** a mapping entry names a page file that does not exist
- **THEN** the documentation check fails naming the entry and the missing path

### Requirement: Documentation describes implemented behaviour only

A documentation page SHALL describe only behaviour recorded in the OpenSpec capability it is mapped to, and SHALL link to that capability. Planned or unimplemented work SHALL remain in `openspec/` and SHALL NOT be published as documentation.

#### Scenario: Page content traces to a spec

- **WHEN** a mapped page documents an operation, parameter or limit
- **THEN** that behaviour is recorded in the mapped OpenSpec capability and the page links to it

### Requirement: Applied changes update their documentation

An applied OpenSpec change that adds or modifies a capability SHALL update or add the documentation page(s) mapped to that capability in the English tree in the same change. The corresponding `zh-Hans` page SHALL either be updated in the same change or carry an explicit pending-translation marker, and the documentation check SHALL list every page carrying that marker.

#### Scenario: Spec changed without its page

- **WHEN** a change modifies a capability and does not update its mapped English page
- **THEN** the change is not accepted as complete

#### Scenario: Translation left pending

- **WHEN** a changed English page's `zh-Hans` counterpart was not updated
- **THEN** the `zh-Hans` page carries a pending-translation marker and the documentation check reports it

### Requirement: English and `zh-Hans` trees publish the same pages

The site SHALL publish an English tree at the site root and a simplified Chinese (`zh-Hans`) tree that contains the same page set, each with its own language attribute, navigation and search. The documentation check SHALL fail when a page exists in one tree and not the other.

#### Scenario: Page missing in one language

- **WHEN** an English page has no `zh-Hans` counterpart, or the reverse
- **THEN** the documentation check fails naming the page

#### Scenario: Language switch on a translated page

- **WHEN** a reader switches language on a page present in both trees
- **THEN** the site opens the corresponding page in the other language

### Requirement: Existing documentation moves into the site

The files under `docs/` SHALL move to `press/docs/` and `docs/missing.md` SHALL move to `openspec/`. Every reference to the old paths — package contents, README links and OpenSpec configuration — SHALL be updated in the same change, and the documentation check SHALL fail on a reference to a moved path that no longer exists.

#### Scenario: Moved documentation still shipped

- **WHEN** the npm package is packed
- **THEN** the documentation files previously listed from `docs/` are present at their new `press/docs/` paths

#### Scenario: Stale path referenced

- **WHEN** a link or configuration entry names a moved file at its old location
- **THEN** the documentation check fails naming the stale reference
