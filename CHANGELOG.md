# Changelog

## 0.2.0

- Rewrite the MCP server, Worker, OAuth/session layer, vendor client, control state machine and analysis in strict TypeScript with inferred Zod inputs and typed domain models.
- Preserve all tool names, schemas, defaults, annotations, wire behavior, storage keys, routes, deployed entrypoint, `SolarStore` class, Wrangler configuration and SQL schema. Record the JavaScript baseline before rewriting and compare all three tool profiles plus deterministic calls.
- Port regression tests to Vitest; exercise the real Worker offline in Miniflare with fake vendor responses and ephemeral storage. Add ESLint, Prettier, typecheck, Node build, dry-run Worker build and secret-free CI.
- Document architecture, authentication, persistence and local development. Local binaries now run from `dist/`; build before launch. The original `src/server.mjs` launcher remains available. The pre-existing owner-specific historical correction remains in its original data file rather than being copied into new fixtures.
- No deployment, Cloudflare resource change or hardware action is included.
