# Run independently of your computer

The Cloudflare deployment serves the dashboard, authenticated MCP endpoint and widget summaries. A scheduled Worker collects data into a SQLite Durable Object every minute; collection continues while your Mac is asleep or off. The Mac menu bar app still needs the Mac to be on to display updates. An iPhone client fetches the cloud service independently, subject to iOS background-refresh limits.

This is a single-owner deployment. Use your own Cloudflare account and one Felicity account. It is not a shared service for multiple unrelated users.

## Resources and configuration

- One Worker with static dashboard assets and a once-per-minute Cron Trigger.
- One SQLite Durable Object, `SolarStore`, holding inventory, compressed measurements, daily analysis and the collection queue.
- One D1 database, `MCP_STORAGE`, holding OAuth clients, grants and owner sessions.
- Worker secrets `FELICITY_USER` and `FELICITY_PASS` for the owner account, plus `FELICITY_NO_UTILITY_DAYS` for private exception days.
- Variable `PUBLIC_ORIGIN`, the canonical HTTPS origin, without a trailing slash or path.

The committed `wrangler.jsonc` contains a placeholder D1 database ID. Copy it to the ignored `wrangler.local.jsonc`, replace that ID with your D1 database ID and add your personal `account_id` and `vars.PUBLIC_ORIGIN`. Keep the Durable Object binding and migration intact. Do not commit your local configuration or private account data.

Authenticate Wrangler through your credential manager. Inject `CLOUDFLARE_API_TOKEN` into the child process rather than saving it in a shell profile or repository. A scoped token needs permission to deploy Workers scripts and manage the selected account's D1 database; Wrangler may also need account-read permission to discover the account. Restrict the token to the account used by this deployment. No DNS permission is needed for a `workers.dev` address.

For a new deployment, create and initialize the D1 database using authenticated Wrangler:

```sh
npx wrangler d1 create felicity-solar-storage
# Set the returned database ID in wrangler.local.jsonc, then initialize:
npx wrangler d1 execute MCP_STORAGE --remote --config wrangler.local.jsonc --file cloud/d1-schema.sql
```

Supply the Felicity credentials and private exception-day secret through your secret manager to `wrangler secret bulk --config wrangler.local.jsonc` on standard input, as a JSON object with keys `FELICITY_USER`, `FELICITY_PASS` and `FELICITY_NO_UTILITY_DAYS`. Do not create a plaintext credential file, include secret values in command arguments, or print the JSON. A central encrypted credential helper can launch Wrangler with the Cloudflare token and stream the Felicity object directly to its stdin. A first deployment without the Felicity secrets is safe: account data remains inaccessible and `/health` reports `ready: false`.

After configuration and secrets are in place:

```sh
npm run cloud:deploy
```

Check your Cloudflare plan's current [Worker limits](https://developers.cloudflare.com/workers/platform/limits/) and [Durable Object limits](https://developers.cloudflare.com/durable-objects/platform/limits/), plus D1 quotas before enabling continuous collection. This project does not automatically purchase or upgrade a plan.

## Sign in and connect clients

Open the HTTPS dashboard and sign in with the Felicity login configured in the Worker secrets. This checks the deployment's owner credentials; it does not allow arbitrary visitors to attach another Felicity account. The browser receives a secure, HTTP-only, same-site session cookie valid for 30 days. Logging out invalidates that browser session.

Use `https://YOUR-CLOUD-ORIGIN/mcp` as the remote MCP URL in clients that support Streamable HTTP with OAuth. Choose OAuth authentication and approve access on your dashboard origin. OAuth discovery, dynamic client registration and PKCE are handled by the Worker. A local stdio configuration continues to depend on the local computer until it is replaced by a remote connection.

| Scope            | Access                                                                                         |
| ---------------- | ---------------------------------------------------------------------------------------------- |
| `solar:read`     | The 16 read-only MCP tools, including raw account telemetry and history; also widget summaries |
| `solar:write` | Apply explicitly requested charging-current limits directly; prepare other settings for exact in-chat confirmation (five-minute expiry). Device actions retain owner-page approval. |
| `widget:read`    | `/api/widget` summaries only; cannot call MCP tools                                            |
| `offline_access` | Allows the connection to request a refresh token                                               |

Access tokens last one year and clients can renew them with rotating refresh tokens. New OAuth grants and client registrations have no scheduled or idle expiry: they persist until revoked. Existing access tokens keep their issued lifetime until renewed; existing grants retain their original expiry until reauthorized once after this policy change. Revocation, deleted account data, lost client tokens or upstream account changes can still require reconnecting. Browser dashboard sessions remain valid for 30 days independently of the MCP connection. The native sign-in flow registers its app callback, uses PKCE and keeps tokens in Keychain. Sharing a token with a WidgetKit extension requires correctly signed app and extension entitlements; an unsigned or ad-hoc build does not establish an iPhone installation.

Authorizations are independent even when multiple app installations share a client ID, callback and resource. Connecting Felicity Solar Controls does not revoke Felicity Solar, or vice versa. Revoking a grant still invalidates that grant's tokens.

The dashboard shell and `/health` are public. Account API responses require owner sign-in or a suitable OAuth token. Never connect this service using “No authentication.”

## What is collected

The collector refreshes plant/device inventory hourly and attempts a snapshot of every account device each minute. It preserves all returned raw measurement fields and stores each distinct observed snapshot in compressed form. A minute of polling does not guarantee a new minute of hardware data: the provider's upload interval still determines freshness.

At startup it queues the latest 30 days for each plant. Each collection run processes one queued plant/day, with power, SOC and inverter voltage charts. Today's charts are queued again every five minutes. The protected dashboard sync endpoint can request up to 180 recent days; the initial backfill is gradual, and availability depends on what Felicity retains. Existing daily records can be imported through the owner-only `/api/import` endpoint, up to 180 records per request.

Daily/pattern MCP tools read the cloud archive. Until backfill completes, historical coverage is incomplete. Pattern requests accept 1–31 days per call; use adjacent ranges for longer comparisons. Raw history, alarms and chart tools still query Felicity on demand, with pagination where available. Deployment does not automatically copy every historical row or alarm. The complete snapshot archive begins when cloud collection starts; it has no automatic retention cleanup in this version.

Derived analysis currently assumes `Africa/Lagos` and five-minute chart samples. Grid status is inferred from AC input voltage of at least 90 V; missing or stale readings remain unknown. Historical probabilities describe observed availability and are not promises about the next utility supply window.

## Verify before switching clients

The test command builds the Worker bundle before running the cloud tests:

```sh
npm ci --ignore-scripts
npm test
```

The cloud tests use synthetic data and exercise owner sign-in, private API access, OAuth/PKCE, token refresh, widget scope isolation, collection and the MCP protocol. After deployment, verify the actual HTTPS dashboard, authorize a remote MCP client, and check that observed cloud data continues to update while the local dashboard backend is stopped. A successful bundle or local test alone does not prove a live deployment.

## Owner-approved inverter changes

See the [controls workflow](../README.md#inverter-controls-cloud). Read-only grants cannot write; `solar:write` grants allow direct requested current changes and exact-plan chat-confirmed setting changes. Refresh connected app tool definitions after deployment. Confirmation relies on client behavior, not independent proof of a human interaction. Device actions still require the owner-only `/controls/review` page, signed-in owner session, same-origin request and explicit confirmation. The private Durable Object revalidates metadata, permissions, model limits, current values and measurement age before submitting one vendor command. Receipts and outcomes are retained privately. No generic vendor write RPC is exposed. API failures after submission are marked uncertain and are never automatically retried.

Discovery advertises both solar scopes so clients connecting to the full MCP can request control proposals. Consent still lists both permissions separately; explicit read-only grants and existing tokens stay read-only.


### Deployment from the owner's Mac

Run `npm run cloud:deploy`. The helper reads the existing `cloudflare-deploy` document from the encrypted central credential store and supplies the API key and account email only to the Wrangler child process. It does not print or save credentials. The separate `cloudflare-felicity-solar` token was rejected by Cloudflare and is not used by this deployment helper. The helper uses `wrangler.local.jsonc`, preserving the existing Worker, D1 database, Durable Object, secrets, and schedule.


### Required private exception preflight

Before upgrading, migrate the private exception list to a Worker **secret** through the same credential-manager path as the Felicity credentials: `wrangler secret bulk --config wrangler.local.jsonc`. Do not use `wrangler.jsonc` vars (would commit plant IDs), or dashboard vars (`wrangler deploy` wipes them without `keep_vars`). `npm run cloud:deploy` builds shared browser logic and checks `wrangler secret list --format json` names, never values, before deploying. Authentication/list failures and a missing secret block deployment. Only an installation without exceptions should use `python3 scripts/deploy-cloud.py --no-exceptions`. See the [upgrade instructions](../README.md#required-upgrade-private-no-utility-days) for a placeholder command. The flag prints a loud bypass line. Direct `wrangler deploy` bypasses preflight; use `scripts/deploy-cloud.py` for deployment.


### Local configuration security

`AGENT_CREDENTIAL_HELPER` overrides the Python credential helper path used by
`scripts/deploy-cloud.py`. Loading the helper executes whatever Python file that
path points to with the deploying user's privileges. Use only a trusted path and
protect the file and its parent directories from untrusted writes. Never accept
this path from request data or another untrusted source.

### Dashboard default plant

The dashboard reads an optional `data-default-plant-id` attribute on the `<html>`
element in `cloud/public/index.html`. Keep the committed default unset. For a
private installation, supply an accessible plant ID in the locally served HTML;
do not commit private plant IDs. An existing selection takes precedence, then a
matching configured ID, then the first returned plant. An unavailable configured
ID also falls back to the first plant.

### Mac local backend launcher

The menu bar app reads the absolute server entry path from the
`FELICITY_SERVER_PATH` environment variable, then the `localServerPath` UserDefaults
string in the app's standard defaults. Empty values are ignored. The default is
`~/code/felicity-solar-mcp/dist/node/server.js`; build the Node entry first.
The working directory is the entry's parent. Configure only a trusted local
JavaScript entry: launching it executes code with the app user's privileges.
The existing launchd agent takes precedence over this fallback launcher.

Existing installations that relied on the former hardcoded launcher path must
build the Node entry and set its absolute path before upgrading:

```sh
defaults write com.blessing.FelicitySolar localServerPath "<path>"
```

Replace `<path>` with the trusted absolute path to `dist/node/server.js`.
Restart the app after changing this setting. Missing entries, relative configured
paths, unavailable Node executables and launch failures produce diagnostics
without logging the configured path or exception details.
