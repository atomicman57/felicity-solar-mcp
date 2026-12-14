# Changelog

## [Unreleased]

### Changed

- The dashboard now selects the first returned plant when there is no saved
  selection or matching configured default. To choose a default for a private
  installation, set `data-default-plant-id` on the `<html>` element in the locally
  served `cloud/public/index.html`. An existing selection takes precedence; an
  unavailable configured default falls back to the first plant. Keep private
  identifiers out of committed HTML.

### Fixed

- The Mac menu bar launcher logs a value-free diagnostic when the server entry
  is missing, its configured path is relative, Node is unavailable, or launch
  fails. Installations relying on the former hardcoded launcher path must build
  the Node entry and configure its absolute path before upgrading. For example:
  `defaults write com.blessing.FelicitySolar localServerPath "<path>"`, replacing
  `<path>` with a trusted absolute path to `dist/node/server.js`. See the
  [launcher configuration](docs/cloud.md#mac-local-backend-launcher) for precedence.

## 0.2.0

- Rewrite the MCP server, Worker, OAuth/session layer, vendor client, control state machine and analysis in strict TypeScript with inferred Zod inputs and typed domain models.
- Preserve all tool names, schemas, defaults, annotations, supported wire behavior, storage keys, routes, deployed entrypoint, `SolarStore` class, Wrangler configuration and SQL schema. Record the JavaScript baseline before rewriting and compare all three tool profiles plus deterministic calls.
- Port regression tests to Vitest; exercise the real Worker offline in Miniflare with fake vendor responses and ephemeral storage. Add ESLint, Prettier, typecheck, Node build, dry-run Worker build and secret-free CI.
- Document architecture, authentication, persistence and local development. Local binaries now run from `dist/`; build before launch. The original `src/server.mjs` launcher remains available. Private owner-specific historical corrections must now be supplied through configuration; they are no longer bundled with the code. Upgrade requires the secret migration below.
- No deployment, Cloudflare resource change or hardware action is included.

### TypeScript upgrade compatibility fixes

- Include the login public key at the path used by the built Node client.
- Keep `src/server.mjs` as a compatibility launcher; missing compiled output now
  prints `run npm run build:node`.
- Charging-current totals use numeric addition rather than string concatenation.
  Missing optional energy readings are skipped rather than producing NaN.
- Widget loads skip both null and undefined snapshots.

### Required private correction migration and production hardening

- **Upgrade action before deployment/local use:** migrate private exception days into `FELICITY_NO_UTILITY_DAYS`. For Workers, use a **secret** through the same credential-manager path as Felicity credentials: `wrangler secret bulk --config wrangler.local.jsonc`. Never put private IDs in `wrangler.jsonc` vars (commits them) or dashboard vars (deploy wipes them without `keep_vars`). Local launchers must inject the variable into the Node process. Fake examples are included; no private IDs are bundled.
- Deployment now requires a successful secret-name preflight. Explicitly opt out only for installations without exceptions with `FELICITY_NO_UTILITY_DAYS_NONE=1`. Tests mock Wrangler output and never access the Worker.
- Pure generator analysis receives a correction set; one parser validates entries, caches by raw string and warns once with rejected count/positions only. The inference rule version remains unchanged because valid-input semantics are unchanged. The former unconditional behavior-preservation claim does not apply to missing configuration; migrate the secret first.
- Separate collection, queries, routing, settings decoding and review rendering; remove the generator JS shim. Share pure supply analysis between browser and Worker. Centralize configuration, calendar dates, base64 and private JSON-response handling.
- Validate vendor envelopes, inventory and hardware settings/command responses. Use typed application errors, redact protocol failures and log structured value-free diagnostics. Keep existing bounded request timeouts/retries and never retry ambiguous hardware submissions.
- Enable additional TypeScript control-flow/module checks and separate runtime configs. Preserve OAuth/storage contracts and golden/replay/legacy regressions.
