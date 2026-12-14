import { readJson } from "../http/read-json.js";
import { ValidationError } from "../lib/errors.js";
import type { ControlPort, PublicPlan, SettingsSnapshot } from "../domain/types.js";
// The local dashboard owns vendor authentication and hardware approval.
// MCP can prepare and inspect changes, but cannot apply them.
export function localControls({
  baseUrl = "http://127.0.0.1:4317",
  fetcher = fetch,
}: { baseUrl?: string; fetcher?: typeof fetch } = {}): ControlPort {
  const base = new URL(baseUrl);
  if (
    !["127.0.0.1", "localhost"].includes(base.hostname) ||
    base.protocol !== "http:" ||
    base.username ||
    base.password
  )
    throw new ValidationError("Local dashboard must use an HTTP loopback URL");
  const request = async <T>(path: string, body?: unknown): Promise<T> => {
    let r;
    try {
      r = await fetcher(new URL(path, base), {
        method: body ? "POST" : "GET",
        headers: body ? { "Content-Type": "application/json" } : {},
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(90000),
        redirect: "error",
      });
    } catch {
      throw new ValidationError(
        "Local Felicity dashboard is unavailable. Start Felicity Solar, then retry.",
      );
    }
    return readJson<T>(r, "Dashboard request failed");
  };
  return {
    read: (deviceSn) =>
      request<SettingsSnapshot>("/api/inverter-settings?deviceSn=" + encodeURIComponent(deviceSn)),
    prepare: (args) => request<PublicPlan>("/api/inverter-changes", { ...args, action: "prepare" }),
    status: (changeId) =>
      request<PublicPlan>("/api/inverter-changes?id=" + encodeURIComponent(changeId) + "&status=1"),
  };
}
