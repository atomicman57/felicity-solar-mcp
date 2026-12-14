import {
  escape,
  hasSession,
  issueSession,
  limitLogin,
  loginFields,
  ownerLogin,
  safeHtml,
  sameOrigin,
} from "../auth/consent.js";
import type { WorkerEnv } from "../env.js";
import type { PublicPlan } from "../domain/types.js";
import { readInternal } from "./internal.js";
import { json } from "./responses.js";
import { errorMessage } from "../lib/errors.js";
export async function reviewControl(req: Request, env: WorkerEnv) {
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
