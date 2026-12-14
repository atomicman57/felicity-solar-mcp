import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  authorize,
  cookie,
  cookieName,
  escape,
  hasSession,
  issueSession,
  limitLogin,
  loginFields,
  owner,
  ownerLogin,
  revokeSession,
  safeHtml,
  sameOrigin,
} from "./auth/consent.js";
import type { DailySummary } from "./domain/analytics.js";
import type { PublicPlan, SettingsSnapshot } from "./domain/types.js";
import type { Env, GrantProps, WorkerEnv } from "./env.js";
import { clientProxy, internal, readDashboard, readInternal } from "./http/internal.js";
import { json } from "./http/responses.js";
import { errorMessage } from "./lib/errors.js";
import { cleanupD1Storage, withD1Storage } from "./storage/d1-kv.js";
import { createServer } from "./tools/control-tools.js";
export { ownerLogin, sameOrigin } from "./auth/consent.js";
export { SolarStore } from "./storage/solar-store.js";

const apiHandler = {
  async fetch(req: Request, env: WorkerEnv, ctx: ExecutionContext) {
    if ((ctx.props as GrantProps | undefined)?.userId !== owner(env))
      return json({ error: "Owner access required" }, 403);
    const u = new URL(req.url),
      scopes =
        (ctx as ExecutionContext<GrantProps> & { auth?: { scope: string[] } }).auth?.scope || [];
    if (u.pathname === "/api/widget") {
      if (!scopes.some((s) => ["widget:read", "solar:read"].includes(s)))
        return json({ error: "Widget read permission required" }, 403);
      return internal(env, "/widget" + u.search);
    }
    if (u.pathname !== "/mcp") return json({ error: "Not found" }, 404);
    if (!scopes.includes("solar:read"))
      return json({ error: "Solar read permission required" }, 403);
    const c = clientProxy(env),
      control = <T = PublicPlan>(action: string, args: unknown) =>
        readInternal<T>(env, "/control", { action, args }),
      server = createServer(
        c,
        {
          get_grid_patterns: (a) =>
            readInternal(
              env,
              "/patterns?" +
                new URLSearchParams({
                  plant: String(a.plantId),
                  start: String(a.startDate),
                  end: String(a.endDate),
                  samples: String(a.includeSamples),
                }),
            ),
          get_daily_analysis: (a) =>
            readInternal(
              env,
              "/day?" +
                new URLSearchParams({
                  plant: String(a.plantId),
                  date: (a.date as string) || c.stamp().slice(0, 10),
                  samples: String(a.includeSamples),
                }),
            ),
          get_inverter_settings: (a) => control<SettingsSnapshot>("read", a),
        },
        scopes.includes("solar:write")
          ? {
              read: (deviceSn) => control<SettingsSnapshot>("read", { deviceSn }),
              prepare: async (a) => {
                const p = await control("prepare", a);
                return {
                  ...p,
                  reviewUrl: new URL("/controls/review?id=" + p.id, req.url).href,
                  next: p.requiresOwnerReview
                    ? "Owner must open reviewUrl and confirm this device action within five minutes. Never open or submit owner approval on their behalf."
                    : "Show the owner the exact device, setting, before/after values and units. Ask for explicit confirmation, then call confirm_inverter_change within five minutes. Do not treat the original change request as confirmation. The review URL is an optional fallback.",
                };
              },
              setChargingCurrent: (a) => control("setChargingCurrent", a),
              confirmChange: (a) => control("confirmChange", a),
              status: (changeId) => control("status", { changeId }),
            }
          : null,
      );
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
      maxRequestBodySize: 1024 * 1024,
    });
    await server.connect(transport);
    const response = await transport.handleRequest(req);
    ctx.waitUntil(Promise.all([transport.close(), server.close()]));
    return response;
  },
};

async function reviewControl(req: Request, env: WorkerEnv) {
  const u = new URL(req.url);
  if (!["GET", "POST"].includes(req.method)) return json({ error: "Method not allowed" }, 405);
  if (req.method === "POST" && !sameOrigin(req)) return json({ error: "Origin rejected" }, 403);
  const form = req.method === "POST" ? await req.formData() : null;
  const id = String(form?.get("id") || u.searchParams.get("id") || "");
  if (!/^[a-f0-9-]{36}$/.test(id)) return json({ error: "Invalid change ID" }, 400);
  const signedIn = await hasSession(req, env);
  // Don't disclose device settings to someone holding only a leaked review link.
  if (!signedIn) {
    if (!form)
      return safeHtml(
        `<h1>Review inverter change</h1><p>Sign in as the owner to view the exact proposed change.</p><form method="post" action="/controls/review"><input type="hidden" name="id" value="${escape(id)}">${loginFields()}<button name="decision" value="review">Sign in and review</button></form>`,
      );
    if (!(await limitLogin(req, env))) return json({ error: "Try again in a minute" }, 429);
    if (!ownerLogin(env, form.get("username"), form.get("password")))
      return json({ error: "Owner sign-in required" }, 401);
    return new Response(null, {
      status: 303,
      headers: {
        Location: "/controls/review?id=" + id,
        "Set-Cookie": await issueSession(env),
        "Cache-Control": "no-store",
      },
    });
  }
  const control = (action: string) =>
    readInternal<PublicPlan>(env, "/control", { action, args: { changeId: id } });
  try {
    if (form?.get("decision") === "apply") {
      if (form.get("confirmed") !== "yes")
        return json({ error: "Confirm the exact change first" }, 400);
      const result = await control("apply");
      return safeHtml(
        `<h1>${escape(result.state === "submitted" ? "Command submitted" : "Change not verified")}</h1><p>${escape(result.error || "The command has been sent. Submission is not proof it was applied. Ask your MCP client to check this change's status and fresh device read-back.")}</p><p>Change ID: ${escape(id)}</p><p>State: ${escape(result.state)}</p><p><a href="/">Return to dashboard</a></p>`,
      );
    }
    const p = await control("review");
    const option = (v: unknown) =>
      p.options?.find((o: { value: number; label: string }) => o.value === v)?.label ||
      `${v}${p.unit ? " " + p.unit : ""}`;
    const active = p.state === "awaiting_owner_approval" && Date.now() <= p.expiresAt;
    return safeHtml(
      `<h1>Review inverter change</h1><p>Inverter: <strong>${escape(p.deviceSn)}</strong> (${escape(p.model)})</p><p>Setting: <strong>${escape(p.label)}</strong></p><p>From: <strong>${escape(option(p.before))}</strong><br>To: <strong>${escape(option(p.value))}</strong></p><p>Charging currents apply to this inverter. If inverters share batteries, check their combined current against the battery/BMS rating. Priorities affect when grid and batteries supply or charge your system.</p>${active ? `<form method="post" action="/controls/review"><input type="hidden" name="id" value="${escape(id)}"><input type="hidden" name="confirmed" value="yes"><p><button name="decision" value="apply">Apply inverter change</button></p></form><p>This approval expires five minutes after preparation.</p>` : `<p>This change is ${escape(p.state)} or expired. Prepare a new change if needed.</p>`}<p><a href="/">Cancel and return to dashboard</a></p>`,
    );
  } catch (e) {
    return safeHtml(`<h1>Change unavailable</h1><p>${escape(errorMessage(e))}</p>`);
  }
}

const defaultHandler = {
  async fetch(req: Request, env: WorkerEnv, ctx: ExecutionContext) {
    const u = new URL(req.url);
    if (u.pathname === "/health")
      return json({
        service: "Felicity Solar",
        ready: Boolean(env.FELICITY_USER && env.FELICITY_PASS),
        cloud: true,
      });
    if (u.pathname === "/authorize") return authorize(req, env);
    if (u.pathname === "/controls/review") return reviewControl(req, env);
    if (u.pathname === "/api/login" && req.method === "POST") {
      if (!sameOrigin(req)) return json({ error: "Origin rejected" }, 403);
      if (!(await limitLogin(req, env)))
        return json({ error: "Try signing in again in a minute." }, 429);
      const b = (await req.json()) as { username?: unknown; password?: unknown };
      if (!ownerLogin(env, b.username, b.password))
        return json({ error: "Owner sign-in required" }, 401);
      ctx.waitUntil(internal(env, "/collect", {}));
      return json({ connected: true, cloud: true }, 200, {
        "Set-Cookie": await issueSession(env),
      });
    }
    if (u.pathname === "/api/status" && !(await hasSession(req, env)))
      return json({
        connected: false,
        cloud: true,
        plants: [],
        sync: {
          running: false,
          completed: 0,
          total: 0,
          error: null,
          lastSync: null,
        },
      });
    if (u.pathname.startsWith("/api/")) {
      if (!(await hasSession(req, env)))
        return json({ error: "Sign in to your cloud dashboard" }, 401);
      if (req.method !== "GET" && !sameOrigin(req)) return json({ error: "Origin rejected" }, 403);
      if (u.pathname === "/api/inverter-settings" && req.method === "GET")
        return json(
          await readInternal(env, "/control", {
            action: "read",
            args: { deviceSn: u.searchParams.get("deviceSn") },
          }),
        );
      if (u.pathname === "/api/inverter-changes") {
        if (req.method === "GET")
          return json(
            await readInternal(env, "/control", {
              action: u.searchParams.get("status") === "1" ? "status" : "review",
              args: { changeId: u.searchParams.get("id") },
            }),
          );
        if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
        const b = (await req.json()) as { action: string; confirmed?: boolean };
        if (b.action === "apply" && b.confirmed !== true)
          return json({ error: "Review and confirm the exact change first" }, 400);
        if (!["prepare", "apply"].includes(b.action)) return json({ error: "Unknown action" }, 400);
        const result = await readInternal<PublicPlan>(env, "/control", {
          action: b.action,
          args: b,
        });
        return json(
          b.action === "prepare"
            ? { ...result, reviewUrl: new URL("/#settings?change=" + result.id, req.url).href }
            : result,
        );
      }
      if (u.pathname === "/api/logout" && req.method === "POST") {
        const t = cookie(req, cookieName);
        if (t) await revokeSession(env, t);
        return json({ loggedOut: true }, 200, {
          "Set-Cookie": `${cookieName}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`,
        });
      }
      if (u.pathname === "/api/export") {
        const d = await readDashboard(env, u.search);
        return new Response(
          "date,time,pv_w,grid_w,load_w,battery_percent,grid_voltage_v,grid_present\n" +
            d.days
              .flatMap((day: DailySummary) =>
                day.samples!.map((s) =>
                  [s.date, s.time, s.pv, s.grid, s.load, s.soc, s.voltage, s.gridOn].join(","),
                ),
              )
              .join("\n"),
          {
            headers: {
              "Content-Type": "text/csv",
              "Content-Disposition": 'attachment; filename="felicity-solar.csv"',
              "Cache-Control": "no-store",
            },
          },
        );
      }
      if (u.pathname === "/api/dashboard") return json(await readDashboard(env, u.search));
      const paths: Record<string, string> = {
        "/api/status": "/status",
        "/api/dashboard": "/dashboard",
        "/api/widget": "/widget",
        "/api/sync": "/sync",
        "/api/import": "/import",
      };
      if (paths[u.pathname]) {
        if (Number(req.headers.get("Content-Length") || 0) > 4 * 1024 * 1024)
          return json({ error: "Request too large" }, 413);
        return internal(
          env,
          paths[u.pathname] + u.search,
          req.method === "POST" ? await req.json() : undefined,
        );
      }
      return json({ error: "Not found" }, 404);
    }
    return env.ASSETS.fetch(req);
  },
};

export default {
  async fetch(req: Request, env: WorkerEnv, ctx: ExecutionContext) {
    env = withD1Storage(env) as WorkerEnv;
    const origin = env.PUBLIC_ORIGIN || new URL(req.url).origin;
    if (env.PUBLIC_ORIGIN && new URL(req.url).origin !== origin)
      return json({ error: "Host rejected" }, 403);
    // Explicit undefined overrides provider TTL defaults. Omitting these keys would
    // expire previously long-lived grants. The SDK predates exact optional typing.
    const unlimitedLifetimes = {
      refreshTokenTTL: undefined,
      clientRegistrationTTL: undefined,
    } as unknown as Pick<
      import("@cloudflare/workers-oauth-provider").OAuthProviderOptions<WorkerEnv>,
      "refreshTokenTTL" | "clientRegistrationTTL"
    >;
    const provider = new OAuthProvider<WorkerEnv>({
      ...unlimitedLifetimes,
      apiRoute: ["/mcp", "/api/widget"],
      apiHandler,
      defaultHandler,
      authorizeEndpoint: "/authorize",
      tokenEndpoint: "/oauth/token",
      clientRegistrationEndpoint: "/register",
      scopesSupported: ["solar:read", "solar:write", "widget:read", "offline_access"],
      requiredScopes: ["solar:read", "solar:write"],
      resourceMetadata: {
        resource: origin,
        authorization_servers: [origin],
        resource_name: "Felicity Solar",
      },
      // Long-lived access as requested by the owner; connections can also
      // rotate refresh tokens indefinitely, until the owner revokes access.
      accessTokenTTL: 365 * 86400,

      clientIdMetadataDocumentEnabled: true,
      allowPrivateUseRedirectUris: true,
    });
    try {
      return await provider.fetch(req, env, ctx);
    } catch {
      return json({ error: "Connection could not be completed. Please restart sign-in." }, 400);
    }
  },
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    if (Math.floor(controller.scheduledTime / 60000) % 60 === 0)
      ctx.waitUntil(cleanupD1Storage(env));
    ctx.waitUntil(internal(env, "/collect", {}));
  },
};
