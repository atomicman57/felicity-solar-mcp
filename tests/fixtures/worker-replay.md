`worker-replay.json` is the reference for the JavaScript Worker at base commit
`0b289840365365df9d8cb5afdd6becf06d92b669`. Verify that provenance from the
repository root after `npm ci`:

```sh
python3 scripts/contract/verify-worker-replay.py
```

The script archives that exact Git commit into a temporary directory, links the
current installed dependencies, bundles the original JavaScript Worker with
`wrangler deploy --dry-run`, and runs the current
`tests/contract/legacy-worker.test.ts` against that bundle. The test compares its
results with the committed fixture. The script never overwrites the fixture and
explicitly disables recording. Temporary files are removed on success or failure.
No live vendor or Cloudflare resource is used: Miniflare intercepts vendor calls,
and all storage, OAuth material and vendor responses are synthetic.

Normal CI replays the same fixture through the current TypeScript Worker. The
replay pins stored daily/pattern analysis, real vendor-client routing, OAuth
refresh, and the Worker-added control review URL and next-step instructions.
Random plan IDs are replaced with `<id>`; current health and probabilistic
forecasts are excluded from the historical pattern comparison. Vendor endpoints,
query parameters, request bodies and ordering are recorded; the random RSA login
payload and current device-local request time are normalized. The rest of the
tool catalog is covered by `mcp-contract.json`.
