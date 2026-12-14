export type Tokens = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  client_id: string;
  exchange: string;
};

import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { D1KV } from "../../src/storage/d1-kv.js";
import { fake } from "./fakes.js";
export const origin = "https://solar.example.test";
import { fakeVendor, vendorControls, user, password } from "./vendor.js";

export async function cloudFixture(
  config: { FELICITY_NO_UTILITY_DAYS?: string; FELICITY_TIMEZONE?: string } = {},
) {
  vendorControls.total = 60;
  vendorControls.submissions = [];
  const mf = new Miniflare(
    convertV4MiniflareOptions(
      fake<Parameters<typeof convertV4MiniflareOptions>[0]>({
        name: "main",
        modules: [
          { type: "ESModule", path: "local/cloud-build/worker.js" },
          ...readdirSync("local/cloud-build")
            .filter((f) => f.endsWith(".pem"))
            .map((f) => ({ type: "Text", path: "local/cloud-build/" + f })),
        ],
        modulesRoot: "local/cloud-build",
        compatibilityDate: "2026-10-12",
        compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
        bindings: {
          FELICITY_USER: user,
          FELICITY_PASS: password,
          PUBLIC_ORIGIN: origin,
          ...config,
        },
        d1Databases: ["MCP_STORAGE"],
        durableObjects: {
          SOLAR_STORE: { className: "SolarStore", useSQLite: true },
        },
        outboundService: fakeVendor,
        serviceBindings: {
          ASSETS: async () => new Response("Static dashboard"),
        },
      }),
    ),
  );
  const call = (path: string, options = {}) =>
    mf.dispatchFetch(origin + path, { redirect: "manual", ...options });
  const initialBindings = await mf.getBindings<import("../../src/env.js").StorageEnv>();
  for (const sql of readFileSync("cloud/d1-schema.sql", "utf8")
    .split(";")
    .filter((s) => s.trim()))
    await initialBindings.MCP_STORAGE.prepare(sql).run();
  const loginBody = JSON.stringify({ username: user, password });
  const signedIn = await call("/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: loginBody,
  });
  assert.equal(signedIn.status, 200);
  const ownerCookie = signedIn.headers.get("Set-Cookie")!.split(";")[0]!;
  const bindings = await mf.getBindings<import("../../src/env.js").StorageEnv>();
  bindings.OAUTH_KV = new D1KV(bindings.MCP_STORAGE) as unknown as KVNamespace;
  await bindings.SOLAR_STORE.get(bindings.SOLAR_STORE.idFromName("owner")).fetch(
    "https://solar.internal/collect",
    { method: "POST" },
  );
  let authorizationFlow = 0;
  async function tokenFor(
    scopes: string[],
    redirect = "https://client.example.test/callback",
    browser = false,
    existingClientId: string | null = null,
  ) {
    const reg = existingClientId
      ? null
      : await call("/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            client_name: "Fixture client",
            redirect_uris: [redirect],
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            token_endpoint_auth_method: "none",
          }),
        });
    if (reg) assert.equal(reg.status, 201);
    const { client_id } = existingClientId
        ? { client_id: existingClientId }
        : ((await reg!.json()) as { client_id: string }),
      verifier = "fixture-verifier-abcdefghijklmnopqrstuvwxyz-1234567890",
      challenge = createHash("sha256").update(verifier).digest("base64url");
    const params = new URLSearchParams({
      response_type: "code",
      client_id,
      redirect_uri: redirect,
      scope: scopes.join(" "),
      state: "fixture-state",
      code_challenge: challenge,
      code_challenge_method: "S256",
      resource: origin,
    });
    const consent = await call("/authorize?" + params, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(consent.status, 200);
    assert.equal(consent.headers.get("Referrer-Policy"), "same-origin");
    const callbackUrl = new URL(redirect);
    const callbackSource = ["http:", "https:"].includes(callbackUrl.protocol)
      ? callbackUrl.origin
      : callbackUrl.protocol;
    const csp = consent.headers.get("Content-Security-Policy");
    assert.ok(csp!.includes(`form-action 'self' ${callbackSource};`));
    assert.ok(csp!.includes("default-src 'none'"));
    assert.ok(csp!.includes("frame-ancestors 'none'"));
    assert.ok(!csp!.includes("evil.example"));
    const unregistered = new URLSearchParams(params);
    unregistered.set("redirect_uri", "https://evil.example/callback");
    const rejected = await call("/authorize?" + unregistered, {
      headers: { Cookie: ownerCookie },
    });
    assert.equal(rejected.status, 400);
    assert.ok(!(rejected.headers.get("Content-Security-Policy") || "").includes("evil.example"));
    const html = await consent.text();
    assert.ok(html.includes('name="decision" value="approve"'));
    assert.ok(!html.includes(password));
    const handle = /name="handle" value="([^"]+)"/.exec(html)?.[1]!;
    assert.ok(handle);
    const consentCookie = consent.headers.get("Set-Cookie")!.split(";")[0]!;
    const form = new URLSearchParams({ handle, decision: "approve" });
    for (const scope of scopes) form.append("scope", scope);
    const allowed = await call("/authorize", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: origin,
        // Independent clients in this integration fixture should not share
        // the same synthetic sign-in rate-limit bucket.
        "CF-Connecting-IP": `192.0.2.${++authorizationFlow}`,
        Cookie: ownerCookie + "; " + consentCookie,
        ...(browser ? { Accept: "text/html,application/xhtml+xml" } : {}),
      },
      body: form.toString(),
    });
    let callback;
    if (browser) {
      assert.equal(allowed.status, 200);
      assert.equal(allowed.headers.get("Location"), null);
      assert.equal(allowed.headers.get("Referrer-Policy"), "no-referrer");
      assert.ok(allowed.headers.get("Content-Type")!.startsWith("text/html"));
      assert.ok(allowed.headers.get("Content-Security-Policy")!.includes("default-src 'none'"));
      const handoff = await allowed.text();
      assert.ok(handoff.includes("Access approved"));
      assert.ok(!handoff.includes("<script"));
      assert.ok(!handoff.includes(password));
      const href = /id="oauth-continue" href="([^"]+)"/.exec(handoff)?.[1]!;
      assert.ok(href);
      callback = new URL(href.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))));
      assert.equal(callback.origin, new URL(redirect).origin);
      assert.equal(callback.pathname, new URL(redirect).pathname);
      const sessionCookie = allowed.headers
        .getSetCookie()
        .find((c) => c.startsWith("__Host-felicity-session="));
      assert.ok(sessionCookie);
      assert.equal(
        (
          await call("/api/dashboard", {
            headers: { Cookie: sessionCookie.split(";")[0]! },
          })
        ).status,
        200,
      );
    } else {
      assert.equal(allowed.status, 302);
      callback = new URL(allowed.headers.get("Location")!);
    }
    assert.equal(callback.searchParams.get("state"), "fixture-state");
    const exchange = new URLSearchParams({
      grant_type: "authorization_code",
      client_id,
      code: callback.searchParams.get("code")!,
      redirect_uri: redirect,
      code_verifier: verifier,
      resource: origin,
    });
    const tokens = await call("/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: exchange.toString(),
    });
    assert.equal(tokens.status, 200);
    return {
      ...((await tokens.json()) as Tokens),
      client_id,
      exchange: exchange.toString(),
    };
  }
  async function assertPersistentGrant(tokenSet: Tokens) {
    const [, grantId] = tokenSet.refresh_token.split(":");
    const key = `grant:${user}:${grantId}`;
    const grant = await bindings.OAUTH_KV.get<{ expiresAt?: number }>(key, "json");
    assert.ok(grant, "refresh grant exists");
    assert.equal(grant.expiresAt, undefined, "no absolute or idle grant expiry");
    const grants = await bindings.OAUTH_KV.list({ prefix: key });
    assert.equal(
      grants.keys.find((k) => k.name === key)?.expiration,
      undefined,
      "KV must not silently expire a persistent grant",
    );
    const clients = await bindings.OAUTH_KV.list({ prefix: `client:${tokenSet.client_id}` });
    assert.ok(clients.keys.length);
    assert.ok(
      clients.keys.every((k) => k.expiration === undefined),
      "client registration must outlive renewable access tokens",
    );
  }

  return {
    mf,
    call,
    ownerCookie,
    bindings,
    tokenFor,
    assertPersistentGrant,
    dispose: () => mf.dispose(),
  };
}
