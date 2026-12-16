# WIRE Desk

This repository holds three parts of the WIRE platform.

## `site/`

The WIRE web application. Cloudflare Worker backend (Hono-style routes in `site/src/`), static frontend in `site/public/`, and configuration in `site/wrangler.jsonc`. Deploy with Wrangler.

## `docs/`

Project documentation: audit, architecture, security, feature status, API, deployment, roadmap, and changelog.

## `repo/`

The upgraded Rust and Go backend (branch `upgrade/spectral-fixes`): Rust crates in `repo/crates/`, the Artex Go service in `repo/artex/`, migrations, deployment manifests, and supporting scripts. Build artifacts (`target/`, `node_modules/`) are excluded.
