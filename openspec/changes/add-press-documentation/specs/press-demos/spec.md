# Spec Delta

## Purpose

Makes documented operations runnable inside the documentation page from press-owned sculpt files, loaded only after the page is displayed and reused from cache afterwards.

## ADDED Requirements

### Requirement: Demos are press-owned sculpt files shown as their own source

Each interactive demo SHALL come from a `.sculpt.ts` file under `press/demos/`. That file SHALL be both the source displayed on the page and the source compiled for the running demo, so the shown TypeScript cannot drift from the executed geometry. The documentation check SHALL fail when a demo file is not referenced by any page, when a page references a demo that does not exist, or when the displayed source and the compiled source differ.

#### Scenario: Demo not shown anywhere

- **WHEN** `press/demos/` contains a demo file that no documentation page displays
- **THEN** the documentation check fails naming the file

#### Scenario: Displayed source matches compiled source

- **WHEN** a page displays a demo and that demo also runs on the page
- **THEN** the displayed TypeScript and the compiled module originate from the same file content

### Requirement: Demos run from build-time output without a server

A demo SHALL run in the documentation page from build-time output: the sculpt module compiled to a browser module with its parameter metadata, a shared runtime module imported by every demo, and the WASM binaries it needs. A reader SHALL NOT need a development server, and the page SHALL NOT embed the tsculpt viewer application or an iframe.

#### Scenario: Demo page needs no server

- **WHEN** a reader opens a documentation page that contains a demo on a static host
- **THEN** the demo runs there without any tsculpt development server and stays inside the page

### Requirement: Compiled demo output is not published

Compiled demo output SHALL be a build artefact kept out of source control and out of the published npm package.

#### Scenario: Compiled output is not published

- **WHEN** the npm package is packed
- **THEN** the compiled demo bundles are not included in the package

#### Scenario: Building demos leaves the working tree clean

- **WHEN** the documentation build runs
- **THEN** compiled demo output is written only to ignored paths

### Requirement: A demo renders its geometry and controls in the page

Each demo SHALL render its geometry in the page and expose the controls declared by its parameter metadata. Changing a parameter SHALL re-run the demo, and the previously shown geometry SHALL remain visible while the new result computes.

#### Scenario: Parameter change updates the view

- **WHEN** a reader changes a demo parameter within its declared range
- **THEN** the demo recomputes and shows the new geometry

#### Scenario: Previous geometry stays while recomputing

- **WHEN** a parameter change starts a new computation
- **THEN** the previously rendered geometry remains on screen until the new one is ready

### Requirement: A demo shows its status in the page

Each demo SHALL show a status of ready, computing, or an error message shown in place when geometry production fails, leaving the rest of the page usable.

#### Scenario: Failed demo reports its error in place

- **WHEN** a demo's geometry production throws
- **THEN** the demo shows the error message where the demo is displayed, and the rest of the page stays usable

### Requirement: The pre-rendered demo page needs no browser APIs

The demo's server-rendered page SHALL contain the displayed source and parameter controls and SHALL NOT require browser APIs during rendering.

#### Scenario: Page renders without demo JavaScript

- **WHEN** the pre-rendered page is requested before demo JavaScript runs
- **THEN** it contains the demo source and parameter controls and performs no browser-only work during rendering

### Requirement: Demo runtime and all WASM backends load once after display

A documentation page SHALL display its content before downloading demo JavaScript, then pre-emptively download the shared demo runtime, the viewer code and every WASM backend the runtime can use — the WASM set SHALL NOT be narrowed. A demo then starts without further network requests, and further demos on any page reuse the same download. On a connection that requests reduced data use the pre-emptive download SHALL be skipped, and a demo SHALL still be able to load on demand.

#### Scenario: Pre-emption after display

- **WHEN** a page containing a demo has been displayed
- **THEN** the runtime, viewer code and all WASM binaries are downloaded once, after the content is visible

#### Scenario: Second demo reuses the download

- **WHEN** a reader reaches another demo in the same session
- **THEN** the runtime, viewer code and WASM binaries are not downloaded again

#### Scenario: Reduced data use

- **WHEN** the browser requests reduced data use
- **THEN** nothing is pre-emptively downloaded and the demo loads its runtime only when the reader runs it

### Requirement: Demo assets are cached across deployments

Compiled demo modules and WASM binaries SHALL be served from a path that changes when their content changes, and the documentation site SHALL declare them cacheable for a long, immutable lifetime so a returning reader reuses them and a new deployment never mixes old and new assets.

#### Scenario: New build produces new asset paths

- **WHEN** a demo, its build configuration or the tsculpt version it bundles changes and the site is rebuilt
- **THEN** the demo assets are published under new paths and the previous paths are not referenced by the new pages

#### Scenario: Returning reader hits cache

- **WHEN** a reader returns to the site with cached demo assets and the site version is unchanged
- **THEN** the runtime, viewer code and WASM binaries are served without downloading their bodies again

### Requirement: Demos are verified before publication

Every demo SHALL be evaluated outside the browser at defaults and at the limits of its declared parameter ranges as part of the docs checks, and a failure SHALL fail the build. A browser check SHALL load a built documentation page and observe a demo reach a rendered state with its status and controls present.

#### Scenario: Demo fails to evaluate

- **WHEN** a demo's default or limit geometry production fails while checking
- **THEN** the docs check fails naming the demo and the failure

#### Scenario: Built page renders a demo

- **WHEN** the browser check opens the built demo page
- **THEN** the demo shows rendered geometry, its declared controls and a status line

### Requirement: Demos cover documented operations

Each demo SHALL illustrate behaviour recorded in the OpenSpec capability whose page displays it, and parameter controls SHALL use the ranges declared by the demo's own metadata. A page SHALL NOT display a demo whose subject is not within its mapped capability.

#### Scenario: Demo subject inside its capability

- **WHEN** a page mapped to a capability displays a demo
- **THEN** the behaviour the demo exercises is described by that capability
