import { ProviderError } from "../lib/errors.js";
/** Private service bridge: never expose untrusted response text or malformed bodies. */
export async function readJson<T>(response: Response, fallback: string): Promise<T> {
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new ProviderError(fallback);
  }
  if (!response.ok) {
    const message = data && typeof data === "object" && "error" in data ? data.error : null;
    throw new ProviderError(typeof message === "string" ? message : fallback);
  }
  // Private producer owns the schema; callers select its typed result.
  return data as T;
}
