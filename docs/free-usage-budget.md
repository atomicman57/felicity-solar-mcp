# Collector usage budget

Automatic collection has an 18-second deadline per one-minute cron invocation. Live snapshots run before historical backfill; backfill starts only within the first 12 seconds. Device order advances when a run exhausts its budget. A failed refresh keeps cached measurements and exposes an error rather than claiming the refresh succeeded.

The collector uses a separate client from manual inverter controls, with vendor rate-limit retries disabled. Manual requests retain their existing timeout/retry policy. All request timeout timers and the collection deadline timer are explicitly cleared on completion so they do not keep the Durable Object active after work finishes.

The client can restore its vendor session from AES-GCM encrypted Durable Object state. Provision `SESSION_ENCRYPTION_KEY` as a random 32-byte hex Worker secret; retain the existing value on deployments. The current deployed key has an encrypted central-store backup under `felicity.cloud.session-encryption`. Without the secret, session persistence is disabled and normal authentication still works. Never write plaintext vendor tokens to state or logs.

Fresh durable inventory seeds the clients for one hour. Identical state values are not rewritten. Authenticated `/api/status` includes `sync.collector`, with collection duration, deadline status and counts of successful and failed snapshot reads. Dashboard polling is 15 seconds; open web tabs need to reload to get this change.

Run normal tests with `npm test`. To validate a separately prepared production module bundle, set `SOLAR_SCOPED_BUNDLE_DIRECTORY` to the directory containing `d1-entry.mjs`, `d1-kv.mjs`, `worker.js` and the PEM module before running the tests. The production-bundle test skips when this variable is absent.
