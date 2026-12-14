# Felicity Solar Data MCP

An independent, MIT-licensed MCP server for the Felicity Solar Shine cloud. Ask your assistant about grid availability, solar generation, battery health, consumption, alarms and historical patterns. Cloud deployments also support owner-approved inverter controls.

![Offline Felicity Solar MCP demo listing 16 tools and calling list_plants against fake data](docs/media/offline-demo.gif)

Local fixture demo: the real MCP server with fake data, no provider connection or credentials.

![MCP Inspector listing 16 Felicity Solar tools from the local fixture server](docs/media/inspector-tools.png)

![MCP Inspector result for list_plants showing a synthetic solar demo with online status and capacity 5](docs/media/inspector-plants.png)

[Media capture notes](docs/media/README.md).

Supports inverters, batteries and every device type returned by your account. Raw telemetry is preserved instead of reducing devices to a fixed set of battery properties. This is an unofficial integration, not a Felicity Solar product.

## Tools

| Tool                   | Data                                                                                |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `list_plants`          | All accessible plants, following pagination                                         |
| `get_plant`            | Plant details, timezone, capacity and capabilities                                  |
| `list_devices`         | All accessible devices, models, firmware and metadata                               |
| `get_device_snapshot`  | Latest complete raw telemetry for any device                                        |
| `get_all_snapshots`    | Fleet telemetry with explicit individual failures                                   |
| `get_energy_flow`      | Plant grid, PV, battery and load flow                                               |
| `get_grid_status`      | Grid presence, voltage, measurement age, reporting interval                         |
| `get_available_fields` | Vendor measurement fields, display definitions and units                            |
| `get_chart`            | Intraday, monthly or yearly raw charts with selectable fields                       |
| `get_history_rows`     | Complete pageable raw measurements for a device/date                                |
| `get_device_alarms`    | Pageable device alarms with date filters                                            |
| `get_alarm_summary`    | Grouped plant alarms with date filters                                              |
| `get_daily_analysis`   | Grid hours, PV energy/peak, peak duration, battery minimum and energy totals        |
| `get_grid_patterns`    | Daily/week totals, weekday/hour probability map, best PV day and likely next window |
| `get_inverter_settings` | Model-specific settings, units, limits and reasons for locked fields |
| `get_battery_charging` | Measured DC current, BMS limits and configured inverter limits |
| `prepare_inverter_change` | Prepare one change; cloud write scope or local dashboard required |
| `get_inverter_change_status` | Inspect submission, acknowledgment and fresh read-back |
| `set_charging_current` | Cloud write scope only: one explicitly requested charging limit |
| `confirm_inverter_change` | Cloud write scope only: apply an exact prepared plan after owner confirmation |


## Inverter controls (cloud)

Read-only connections expose telemetry and `get_inverter_settings`. A cloud OAuth connection explicitly granted `solar:write` additionally exposes `set_charging_current`, `prepare_inverter_change`, `confirm_inverter_change` and `get_inverter_change_status`.

Stable aliases include `max_charging_current`, `max_grid_charging_current`, `charging_priority` and `output_priority`; other keys come from model-specific vendor metadata. Current limits and priority choices are read from each inverter's vendor metadata and account permissions. Grid charging cannot exceed total charging; complex or unknown formats fail closed. Current limits apply to each inverter, so shared battery banks require considering combined current and the battery/BMS rating.

1. Reconnect a cloud MCP client requesting `solar:read solar:write offline_access` and approve the write permission. Existing tokens remain read-only; refreshing a token does not add permission. Widgets stay read-only.
2. Ask the client to read the inverter settings, then prepare one exact change, for example grid charging current to 40 A on a specified inverter.
3. For an explicitly requested total or grid charging-current limit, the client can call `set_charging_current` directly, with no separate approval link. For other editable settings, the client shows the prepared device, setting, before/after values and units, asks for a subsequent explicit confirmation, then calls `confirm_inverter_change` with those exact values. Proposals expire after five minutes. Device actions (including reset, shutdown and clearing records) still require you to open the review URL, sign in if needed, and click **Apply inverter change** yourself; clients must never submit that page on your behalf. The page remains an optional fallback for ordinary settings.
4. Ask for change status. A submission receipt is not success: status separates pending, device rejection, acknowledgment, and a matching fresh read-back. Stale values never count as verified.

Each plan submits at most once, checks the previous value and current limits again, and records the outcome in private cloud storage. Ambiguous/time-out submissions are not automatically retried. No live inverter changes are made by the test suite. The direct and chat-confirmation tools are cloud-only; local clients retain their dashboard approval workflow. Chat confirmation relies on the trusted client's conversation and permissions: the server validates the exact plan and `confirmed: true`, but cannot independently prove a human clicked a ChatGPT prompt. ChatGPT may still ask for its own write-tool permission. Refresh the connected app's tool definitions after deployment to discover new tools.

## Install

Requires Node.js 22 or newer.

```sh
npm ci --ignore-scripts
npm run build:node
npm test
npm start
```

Provide `FELICITY_USER` and `FELICITY_PASS` through your secret manager's process launcher. The server reads these at startup; it never writes them to disk. Do not put credentials in source, committed `.env` files, MCP configuration, URLs or logs. `FELICITY_TIMEZONE` defaults to `Africa/Lagos` and controls API wall-clock queries.

`FELICITY_NO_UTILITY_DAYS` (secret-manager-injected process environment or Worker **secret**) is a comma-separated list of owner-confirmed no-utility-power exceptions, for example `plant-demo-1:2026-10-20,plant-demo-2:2026-10-21`. An unset value has no corrections; upgrading an existing installation requires migrating its private exceptions before the next local run or deployment. Matching plant/date pairs exclude AC input from grid totals while preserving raw observations.

For Claude, Cursor, Codex or another stdio client, configure a secret-manager launcher that injects credentials and `FELICITY_NO_UTILITY_DAYS` and executes `node /absolute/path/to/dist/node/server.js`:

```json
{
  "mcpServers": {
    "felicity-solar": {
      "command": "/absolute/path/to/your-secret-manager-launcher",
      "args": []
    }
  }
}
```

Codex equivalent:

```toml
[mcp_servers.felicity-solar]
command = "/absolute/path/to/your-secret-manager-launcher"
args = []
startup_timeout_sec = 30
tool_timeout_sec = 180
```

Reload the client's MCP configuration or start a new session. Stdio starts the server automatically; it does not require the dashboard to be running.

## ChatGPT and remote clients

The included [Cloudflare deployment](docs/cloud.md) runs the dashboard, collection, MCP and widget API independently of your Mac. Remote clients use its HTTPS `/mcp` endpoint with OAuth; widgets can receive a narrower summary-only scope. Deploy it in your own account and provide credentials as Worker secrets.

ChatGPT cannot directly launch a local stdio command. A local server can alternatively connect through OpenAI Secure MCP Tunnel, but that route still requires the host computer to run. A loopback-only Streamable HTTP transport is included:

```sh
npm start -- --http
```

It listens at `http://127.0.0.1:4318/mcp` (`FELICITY_MCP_PORT` overrides the port). It rejects browser-origin requests and unexpected Host headers. It deliberately cannot bind to a public interface. A tunnel or deployment must provide authenticated access; do not expose the private endpoint with an unauthenticated public tunnel. The local endpoint itself relies on the local OS trust boundary and has no bearer authentication.

## Example questions

- Is there grid power now? How old is that reading?
- Show every battery's cell voltages, temperatures, SOC and SOH.
- How many hours did we have grid power each day last month?
- Which weekdays and hours usually have power? Show the evidence coverage.
- Which day produced the most solar energy, and when did PV output peak?
- What was the lowest battery percentage, and how long was it below 20%?
- Show the inverter fault history and the vendor's fault descriptions.

## What “all data” means

All fields returned by the supported read endpoints are retained, except authentication material. Plant/device lists automatically follow pagination. Measurement rows and alarms expose pagination so clients can retrieve every page. Charts accept historical dates: use consecutive date/month queries to retrieve all history the provider retains. `get_grid_patterns` accepts up to 31 days per call; longer history is retrieved in adjacent ranges. The server does not automatically download your entire account history at installation.

Some fields may be missing, unsupported or restricted by your model/account. Nulls and missing reports are unknown, not zero. Cloud inverter controls require separate write permission. Requested charging-current limits can be applied directly; other settings require confirmation and device actions retain owner-page review. Arbitrary vendor commands are not exposed.

## Measurement and analysis limits

- “Live” means the latest uploaded cloud reading. Device upload intervals determine freshness; fast polling cannot make the hardware report faster. Snapshots are cached for 15 seconds.
- Grid presence is inferred from AC input voltage >=90 V. Readings older than 15 minutes are unknown. Numeric vendor timestamps can use a different encoding from device-local `dataTimeStr`; grid status uses the explicit plant UTC offset.
- Raw tools support account devices in any timezone. Derived daily/pattern analysis currently supports `Africa/Lagos` and the observed five-minute chart cadence. Other timezones must use raw charts until analysis is generalized.
- PV energy uses the vendor's reported daily kWh when available, otherwise integrates observed samples. Watts are instantaneous power; kWh is accumulated energy. Peak duration means time at least 90% of that day's measured maximum, not time at exactly the maximum.
- Historical grid probabilities are estimates, not utility schedules. The next-window suggestion requires at least three observed days in that weekday/hour bucket and >=60% observed grid presence.
- SOC in plant charts may be an aggregate across batteries; use individual battery snapshots/history to compare battery banks.

Requests are paced, authentication is renewed in memory, responses are recursively filtered for credential fields, and tests use synthetic data only. No analytics, tracking, external logging or account telemetry is bundled.

## Architecture

```mermaid
flowchart TD
  MCP[MCP clients] --> OAuth[OAuth provider and consent]
  Owner[Owner browser] --> Auth[Owner session and review]
  OAuth --> Routes[Worker routes]
  Auth --> Routes
  Routes --> Tools[Typed Zod tool handlers]
  Tools --> RPC[Private client proxy]
  Routes --> RPC
  RPC --> Store[SolarStore Durable Object]
  Store --> Client[Paced Felicity client]
  Client --> Vendor[Felicity Shine API]
  Store --> SQLite[SQLite state, compressed history and telemetry]
  OAuth --> Adapter[D1 KV adapter]
  Adapter --> D1[MCP_STORAGE D1]
  Store --> Domain[Pure analysis, prediction and battery estimates]
  CLI[Local stdio or loopback HTTP] --> Tools
```

- `cloud/worker.mjs` preserves the deployed entrypoint and re-exports `src/index.ts` and `SolarStore`. Wrangler bindings, routes, migrations, compatibility settings, assets and schema SQL are unchanged.
- `src/auth/` owns consent, constant-time owner checks, hashed session cookies, local dashboard handoff and AES-GCM vendor-session caching. `src/http/` owns private RPC and response serialization. `src/index.ts` wires the provider and routes.
- `src/tools/` registers typed Zod shapes through one MCP result/error mapper. Handler argument types are inferred from each shape. `src/domain/` contains pure analysis and the single-submit control state machine. `src/lib/errors.ts` distinguishes access, validation and provider failures without changing wire messages.
- `src/vendor/felicity-client.ts` owns vendor authentication, serialized requests, retries, membership checks, pagination and memoization. `src/storage/` owns `SolarStore` SQLite and D1 persistence. `src/node/server.ts` provides the local transports; `src/server.mjs` remains a compatibility launcher after building.

### Authentication and storage

OAuth clients register and request scopes; `/authorize` verifies the configured owner or a secure owner session, then records grants through the D1-backed `OAUTH_KV` adapter. Read and widget access cannot submit inverter changes. `solar:write` enables the existing control workflow. Explicitly unlimited refresh/client registration lifetimes are retained; removing an explicit `undefined` would reinstate provider defaults. Owner review POSTs require the same origin.

`MCP_STORAGE` retains the `kv_entries` table and expiry index from `cloud/d1-schema.sql`. The unchanged `SOLAR_STORE` binding reaches the unchanged `SolarStore` class with SQLite tables `state`, `daily`, `telemetry`, `pending` and `login_limits`. Existing serialized records, compressed history and control-plan keys remain readable. Vendor session ciphertext stays in the object; its AES key comes from the existing Worker secret. No resource setup is required. The private no-utility-day correction must be migrated to a Worker secret before deploying (see upgrade instructions below).

Dynamic vendor JSON and versioned SQLite JSON are explicit, documented permissive boundaries (`VendorData` and `StoredValue`). Domain samples, devices, control plans, client ports and inferred tool inputs use concrete types. No type-check suppression is used.

## Development and verification

Requires Node 22 or newer. No account credentials are required for checks.

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm start
```

`typecheck` enables `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch` and `verbatimModuleSyntax` for runtime and tests. ESLint uses typescript-eslint and Prettier. `build` emits the local Node distribution and invokes **only** `wrangler deploy --dry-run`; it does not deploy or access live storage. `npm test` builds a local Worker bundle automatically. After an existing build, `SKIP_WORKER_BUILD=1 npm test` avoids rebuilding it. CI performs all four checks on pushes and pull requests using Node 22 and no secrets.

Vitest runs the typed regression suite and a real bundled Worker in Miniflare with ephemeral D1/SQLite and a fake outbound vendor service. Global live fetch is disabled. Tests cover OAuth consent/CSRF, cookies, token refresh/expiry, scope separation, inaccessible plants/devices, collectors, session encryption, command freshness, exact confirmation, duplicate submissions, uncertain outcomes, read-back verification and analytical edge cases. One retained optional test requires a separately supplied scoped production artifact and is skipped by default; production access is never required.

Before rewriting, commit [`ce3c8373b6b21e89a36430517d075c59bea3fd95`](../../commit/ce3c8373b6b21e89a36430517d075c59bea3fd95) recorded `tests/fixtures/mcp-contract.json` from the original JavaScript at base `171cd7147b148f254bb5dcf893a21faf29b501b6`. The contract suite uses actual MCP SDK transports to compare **every** name, JSON schema, default, description, annotation and ordering in all three profiles: 16 read tools, 18 local-control tools and 20 cloud-write tools. It also replays 63 deterministic calls and compares their results and vendor requests. The golden file must not be regenerated from the TypeScript implementation. To reproduce it, use a separate checkout at the characterization commit and run `node scripts/contract/record.mjs` there.

### Deployment boundary

Version 0.2.0 changes implementation and local build paths; live connectors keep their current code until a separate deployment is approved and performed. This PR requires no D1 migration, binding, route or Durable Object class change. It **does require** migrating private exception days to `FELICITY_NO_UTILITY_DAYS` before deployment or the next local run. Rebuild local launchers before switching clients. A future operator should compare deployed bindings/settings, verify existing OAuth grant continuity and stored history, and smoke-test read tools before separately approving any hardware write. Offline tests prove compatibility for recorded cases; they cannot prove vendor availability or the contents of production storage.

## Inspiration

Thanks to [RicardoSantos/mcp-fsolar](https://github.com/RicardoSantos/mcp-fsolar) for demonstrating Felicity battery data through MCP. This project has its own implementation and broader plant/inverter/grid/history tools. The login encryption key is Felicity's public cloud key, not a user secret.

Contributions for additional read endpoints, device models, sampling cadences and timezones are welcome.


### Inverter settings and charging current

Open **Settings** in the dashboard. Everyday editable controls appear first; **Show more** reveals additional controls, and search/categories cover every currently editable setting. Locked and inapplicable fields are hidden. Select an inverter, choose **Change**, then review the exact device and before/after values before confirming. Commands are sent once; uncertain submissions are never automatically retried. Check status for device acknowledgment and fresh matching read-back.

The charging summary shows measured DC amps per battery and total, BMS-reported maximum current per battery and total, and configured inverter charging limits. Missing/stale telemetry and incomplete totals remain unknown. BMS limits are readings, not writable inverter controls.

MCP exposes `get_inverter_settings`, `prepare_inverter_change`, `get_inverter_change_status`, and `get_battery_charging`. Use a setting key returned by the read tool; stable charging/priority aliases remain supported. Numeric values use displayed units; schedules use `HH:MM`. Hosted MCP adds direct `set_charging_current` and exact-plan `confirm_inverter_change` tools. Preparation also returns an owner review URL as a fallback (required for device actions). Local MCP uses the local dashboard for review; restart the MCP connection after updating. Hosted MCP requires deployment of the Worker and may require refreshing the client's cached tool definitions.

### Existing local launch configurations

After updating, run `npm ci && npm run build:node`, then restart your MCP client.
Use `node dist/node/server.js` for local stdio. The legacy `src/server.mjs`
launcher remains supported and prints `run npm run build:node` if compiled
output is missing. The build includes the public RSA key used for vendor login.

### Required upgrade: private no-utility days

Before deploying, set `FELICITY_NO_UTILITY_DAYS` as a **Worker SECRET**, through the same secret-manager path as `FELICITY_USER` and `FELICITY_PASS`, using `wrangler secret bulk --config wrangler.local.jsonc`. Do not put it in `wrangler.jsonc` `vars`: that would re-commit private plant identifiers. Do not use a dashboard variable: `wrangler deploy` wipes dashboard vars without `keep_vars`. The existing Wrangler configuration stays unchanged.

The following illustrates the exact bulk command with a placeholder; use your secret manager to supply the actual JSON to stdin without exposing it in terminal output or shell history. Do not run the placeholder command against a real Worker:

```sh
<secret-manager-cmd> | npx wrangler secret bulk --config wrangler.local.jsonc
```

`npm run cloud:deploy` runs a required preflight using `wrangler secret list --format json --config wrangler.local.jsonc` and checks names only. Missing secrets, authentication failure and malformed list output block deployment. If the installation truly has **no** exception days, use the explicit per-deployment opt-out `python3 scripts/deploy-cloud.py --no-exceptions`. The flag prints a loud bypass line. Direct `wrangler deploy` bypasses preflight; use `scripts/deploy-cloud.py` for deployment. The preflight cannot inspect secret contents; verify the intended exception dates through read-only analysis after a separately authorized deploy. The preflight checks the same local configuration file as deployment.

For local launchers, inject `FELICITY_NO_UTILITY_DAYS` along with credentials into the launched process. See `.env.example` and `examples/local-mcp.json` for fake examples. `.env` files are not automatically loaded. Empty local configuration explicitly means no corrections. Unset configuration emits one value-free `no_utility_days_unset` warning. `/health` and local Node startup report only the boolean `exceptionsConfigured`, which is true for an explicitly empty value. Entries are trimmed, must use `plant:YYYY-MM-DD` with a real calendar date, and invalid entries produce one structured warning containing only rejected count and one-based positions. Parsing is cached by the current raw value.

`generatorRuleVersion` remains `load500-soc10-solar-bracketed-gaps-v2`: inference thresholds, gap rules and summary semantics are unchanged for the same validated correction set. This change relocates configuration and rejects malformed entries that could never match a real plant/date. Stored summaries are rebuilt from archived samples with the current configuration; losing the configured correction is prevented by the deployment gate rather than a rule-version bump.

The store composition lives in `src/storage/solar-store.ts`; collection, queries, routing and compression have separate modules. Vendor settings decoding lives in `src/vendor/settings.ts`, approval state transitions in `src/domain/controls.ts`, and MCP composition in `src/tools/server.ts`. Shared supply and grid-energy logic lives in `src/domain/`; `npm run build:browser` generates the browser ES modules from those sources. Tests are grouped by unit, integration and contract responsibilities. CI installs dependencies, typechecks, lints, tests and builds without production credentials.
