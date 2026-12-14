import { createHash, timingSafeEqual } from "node:crypto";
import type { Env, WorkerEnv } from "../env.js";
import { readInternal } from "../http/internal.js";
import { json } from "../http/responses.js";
export const escape = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const digest = (s: string) => createHash("sha256").update(s).digest();
export function ownerLogin(env: Env, username: unknown, password: unknown) {
  if (!env.FELICITY_USER || !env.FELICITY_PASS) return false;
  return (
    timingSafeEqual(
      digest(String(username).trim().toLowerCase()),
      digest(env.FELICITY_USER.trim().toLowerCase()),
    ) && timingSafeEqual(digest(String(password)), digest(env.FELICITY_PASS))
  );
}
export const owner = (env: Env) =>
  String(env.FELICITY_USER || "")
    .trim()
    .toLowerCase();
export const cookieName = "__Host-felicity-session";
export const cookie = (req: Request, name: string) =>
  req.headers
    .get("Cookie")
    ?.split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(name + "="))
    ?.slice(name.length + 1);
export function sameOrigin(req: Request) {
  return req.headers.get("Origin") === new URL(req.url).origin;
}
export async function hasSession(req: Request, env: WorkerEnv) {
  const token = cookie(req, cookieName);
  if (!token) return false;
  return (await env.OAUTH_KV.get("session:" + digest(token).toString("hex"))) == owner(env);
}
export async function issueSession(env: WorkerEnv) {
  const token = crypto.randomUUID() + crypto.randomUUID();
  await env.OAUTH_KV.put("session:" + digest(token).toString("hex"), owner(env), {
    expirationTtl: 30 * 86400,
  });
  return `${cookieName}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 86400}`;
}
export async function limitLogin(req: Request, env: Env) {
  const raw = req.headers.get("CF-Connecting-IP") || "local";
  return (
    await readInternal<{ allowed: boolean }>(env, "/limit", { key: digest(raw).toString("hex") })
  ).allowed;
}
export function safeHtml(body: string, headers: HeadersInit = {}, validatedRedirect?: string) {
  // Browsers also apply form-action to the OAuth POST's redirect. Only allow
  // the callback that the provider validated against this client's metadata.
  const callback = validatedRedirect ? new URL(validatedRedirect) : null;
  const callbackSource = callback
    ? ["https:", "http:"].includes(callback.protocol)
      ? callback.origin
      : callback.protocol
    : "";
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "text/html; charset=utf-8");
  responseHeaders.set("Cache-Control", "no-store");
  responseHeaders.set(
    "Content-Security-Policy",
    `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${callbackSource ? " " + callbackSource : ""}; frame-ancestors 'none'; base-uri 'none'`,
  );
  responseHeaders.set("X-Content-Type-Options", "nosniff");
  responseHeaders.set("Referrer-Policy", responseHeaders.get("Referrer-Policy") || "same-origin");
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Felicity Solar</title><style>body{font:16px system-ui;background:#f4f6ef;color:#223329;margin:40px auto;padding:24px;max-width:540px}input,button{font:inherit;padding:12px;margin:8px 0}input:not([type=checkbox]){display:block;width:90%}button{background:#23563c;color:white;border:0;border-radius:8px}a{color:#23563c}small{display:block;color:#576656}</style>${body}</html>`,
    { headers: responseHeaders },
  );
}
export function loginFields() {
  return '<label>Email<input name="username" type="email" autocomplete="username" required></label><label>Felicity Solar password<input name="password" type="password" autocomplete="current-password" required></label>';
}

export async function authorize(req: Request, env: WorkerEnv) {
  const oauth = env.OAUTH_PROVIDER;
  if (req.method === "GET") {
    const auth = await oauth.parseAuthRequest(req),
      details = await oauth.describeConsent(auth),
      consent = await oauth.beginConsent(auth),
      signedIn = await hasSession(req, env);
    const scopes = details.scope.length ? details.scope : ["solar:read"];
    const fields = scopes
      .filter((s) => ["solar:read", "solar:write", "widget:read", "offline_access"].includes(s))
      .map(
        (s) =>
          `<label><input type="checkbox" name="scope" value="${escape(s)}" checked> ${escape(s === "solar:read" ? "Read my plants, devices, measurements and history" : s === "solar:write" ? "Change requested charging-current limits directly; confirm other inverter settings" : s === "widget:read" ? "Read widget summaries" : "Stay connected between visits")}</label><br>`,
      )
      .join("");
    const html = `<h1>Connect Felicity Solar</h1><p><strong>${escape(details.clientName)}</strong> is requesting access.</p><p>Return address: <strong>${escape(details.redirectHost)}</strong>.</p>${details.clientDomain ? `<p>Verified client domain: ${escape(details.clientDomain)}</p>` : "<p>The client name is self-registered, not a verified identity.</p>"}${details.redirectIsLoopback ? "<p>Continue only if you started connecting an app on your computer.</p>" : ""}<form method="post" action="/authorize"><input type="hidden" name="handle" value="${escape(consent.handle)}">${signedIn ? "" : loginFields()}<h2>Permissions</h2>${fields}<p>This service is private to the configured owner. Read permission cannot change inverter settings. Write permission allows requested charging-current limits to be applied directly. Other settings require explicit confirmation in chat; device actions require this service’s owner review page.</p><button name="decision" value="approve">Allow selected access</button> <button name="decision" value="deny" formnovalidate>Deny</button></form><small>Use your Felicity login only on your own deployed service.</small>`;
    return safeHtml(html, consent.headers, auth.redirectUri);
  }
  if (req.method !== "POST" || !sameOrigin(req)) return json({ error: "Origin rejected" }, 403);
  if (!(await limitLogin(req, env)))
    return json({ error: "Try signing in again in a minute." }, 429);
  const form = await req.formData(),
    handle = String(form.get("handle") || "");
  if (form.get("decision") !== "approve") {
    const denied = await oauth.denyConsent(req, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  if (!(await hasSession(req, env)) && !ownerLogin(env, form.get("username"), form.get("password")))
    return safeHtml(
      "<h1>Sign-in failed</h1><p>Check your owner login and start the connection again.</p>",
      {},
    );
  const approved = await oauth.approveConsent(req, handle, {
    scope: form.getAll("scope").map(String),
  });
  const { redirectTo } = await oauth.completeAuthorization({
    request: approved.request,
    userId: owner(env),
    metadata: { label: "Personal solar data" },
    scope: approved.request.scope,
    props: { userId: owner(env) },
    // ChatGPT uses the same client ID and callback for separate app installs
    // (Solar and Controls). Connecting one must not revoke the other's grant.
    revokeExistingGrants: false,
  });
  approved.headers.append("Set-Cookie", await issueSession(env));
  if (req.headers.get("Accept")?.includes("text/html")) {
    approved.headers.set("Referrer-Policy", "no-referrer");
    // A normal link avoids applying the submitting form's CSP to a client's
    // subsequent callback redirects, while keeping the page script-free.
    return safeHtml(
      `<h1>Access approved</h1><p>Return to your app to finish connecting Felicity Solar.</p><p><a id="oauth-continue" href="${escape(redirectTo)}" rel="noreferrer noopener">Continue to your app</a></p>`,
      approved.headers,
    );
  }
  approved.headers.set("Location", redirectTo);
  return new Response(null, { status: 302, headers: approved.headers });
}

export async function revokeSession(env: WorkerEnv, token: string): Promise<void> {
  await env.OAUTH_KV.delete("session:" + digest(token).toString("hex"));
}
