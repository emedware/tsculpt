# press-deployment Specification

## Purpose

Publish the built `press/` documentation site at `tsculpt.emedware.dev` and verify its long-lived asset caching.

## Requirements

### Requirement: Live documentation site with immutable demo assets

The built `press/` site SHALL be published at `https://tsculpt.emedware.dev` so that responses under `/demos/` and `/assets/` carry a long-lived immutable cache rule, and a second visit SHALL serve the demo runtime, viewer and WASM from cache without downloading their bodies again.

#### Scenario: Site is live

- **WHEN** the deployment is published
- **THEN** `https://tsculpt.emedware.dev` serves the built site with a valid certificate and no deployment-not-found response

#### Scenario: Second visit is cached

- **WHEN** a visitor opens the site a second time
- **THEN** the demo runtime, viewer and WASM come from cache and are not downloaded again
