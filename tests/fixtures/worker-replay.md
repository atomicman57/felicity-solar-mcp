The adjacent `worker-replay.json` was recorded against the JavaScript Worker at
PR base commit `0b289840365365df9d8cb5afdd6becf06d92b669` using the test
`tests/legacy-worker.test.ts`. All data, OAuth material and vendor responses are
synthetic. No live vendor or Cloudflare resource is used.

To reproduce the reference, extract that commit into a temporary directory with
access to this checkout's installed dependencies, bundle its Worker with
`wrangler deploy --dry-run --outdir <absolute-bundle-dir>`, then run:

```sh
SKIP_WORKER_BUILD=1 LEGACY_WORKER_BUNDLE=<absolute-bundle-dir> RECORD_LEGACY_WORKER=1 npx vitest run tests/legacy-worker.test.ts
```

Normal CI replays the committed fixture through the current Worker. The replay
pins stored daily/pattern analysis, real vendor-client routing, OAuth refresh,
and the Worker-added control review URL and next-step instructions. Random plan
IDs are replaced with `<id>`; current health and probabilistic forecasts are
excluded from the historical pattern comparison. Vendor endpoints, query parameters, request bodies and ordering are
recorded; the random RSA login payload and current device-local request time are
normalized. The rest of the tool catalog is covered by `mcp-contract.json`.
