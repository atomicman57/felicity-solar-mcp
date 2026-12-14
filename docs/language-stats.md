# GitHub language statistics audit

Audit base: `a62ea47` (2026-12-14). Sizes come from `git ls-files -z`
and the byte size of each tracked file in a fresh checkout. These are raw
extension totals, not a local run of GitHub Linguist.

| Extension | Files at base | Before bytes | After bytes (existing files) |
| --- | ---: | ---: | ---: |
| `.json` | 12 | 413,857 | 413,857 |
| `.ts` | 84 | 303,244 | 303,244 |
| `.swift` | 7 | 63,945 | 63,945 |
| `.js` | 9 | 58,543 | 58,543 |
| `.md` | 8 | 49,877 | 49,877 |
| `.css` | 1 | 32,981 | 32,981 |
| `.html` | 1 | 14,774 | 14,774 |
| `.mjs` | 6 | 11,185 | 11,185 |
| `.py` | 5 | 7,499 | 7,499 |
| `.yml` | 2 | 3,259 | 3,259 |
| `.plist` | 2 | 1,858 | 1,858 |
| `(no extension)` | 3 | 1,386 | 1,386 |
| `.entitlements` | 2 | 915 | 915 |
| `.jsonc` | 1 | 863 | 863 |
| `.pem` | 1 | 445 | 445 |
| `.svg` | 1 | 362 | 362 |
| `.example` | 1 | 341 | 341 |
| `.sql` | 1 | 312 | 312 |
| `.mts` | 1 | 256 | 256 |
| `.webmanifest` | 1 | 244 | 244 |

This metadata-only change adds this document and `.gitattributes`; existing
file contents and byte totals are unchanged. `.ts` plus `.mts` total 303,500
bytes; `.js` plus `.mjs` total 69,728 bytes.

## Classification evidence

- All eight `cloud/public/*.js` files are handwritten browser source (57,772
  bytes), including `app.js` (37,827) and `settings.js` (14,872). They remain
  counted. Compact formatting alone does not make source generated.
- The remaining JavaScript consists of handwritten ESLint configuration,
  compatibility entrypoints, contract recording/replay scripts and a test helper.
- No tracked `dist/`, `node_modules/`, or vendored JavaScript was found.
  `dist/` and `node_modules/` are already ignored. `src/vendor/` contains this
  project's own TypeScript API client, not third-party vendored code.
- `tests/fixtures/mcp-contract.json` (201,662 bytes) is generated golden data:
  `scripts/contract/record.mjs` writes it using `JSON.stringify(await replay(...))`.
  Only this exact path is marked `linguist-generated`. The handwritten fixture
  helper scripts and other fixtures retain their current classification.
- No `.gitattributes` existed at the audit base.

At audit time, GitHub's languages API returned JavaScript 192,606 bytes,
Swift 62,978, HTML 14,774 and Python 1,024, with no TypeScript. That API result
does not describe the current checkout's raw source inventory and may reflect
an earlier Linguist analysis. The API is not a byte-for-byte extension counter.
The older JavaScript implementation was replaced by TypeScript before this PR.

JSON is normally a data language and already excluded from the language bar.
Marking the generated contract makes its provenance explicit, but does not
promise to change the language percentages. No handwritten source is excluded
or relabeled, and no `linguist-language` or `linguist-detectable` override is used.
The authoritative post-merge language breakdown must be checked on GitHub after
its analysis refreshes; it cannot be measured from an unmerged PR's default-branch
languages endpoint.

## Reproduce

From the checkout, enumerate `git ls-files -z`, group by the final extension,
and sum each tracked file's byte size. Inspect the exact generated-path rule:

```sh
git check-attr linguist-generated -- tests/fixtures/mcp-contract.json cloud/public/app.js cloud/public/settings.js src/vendor/felicity-client.ts
```
