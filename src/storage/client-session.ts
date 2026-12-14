import { z } from "zod";
import { logFailure } from "../lib/logging.js";
const sessionSchema = z.object({ token: z.string().min(1), expiry: z.number().finite() });
import { encodeBase64 as sessionEncode, decodeBase64 as sessionDecode } from "../lib/base64.js";
import type { Session, SessionCache } from "../domain/types.js";
import type { Env } from "../env.js";
export interface SessionRecord {
  version: number;
  iv: string;
  ciphertext: string;
}
// Application session ciphertext only; the random encryption key stays in Worker secrets.
export function makeCloudSessionCache(
  env: Pick<Env, "SESSION_ENCRYPTION_KEY" | "FELICITY_USER">,
  read: (key: string) => SessionRecord | null,
  write: (key: string, value: SessionRecord | null) => void,
): SessionCache | null {
  if (!/^[a-f0-9]{64}$/i.test(env.SESSION_ENCRYPTION_KEY || "")) return null;
  const secret = Uint8Array.from(env.SESSION_ENCRYPTION_KEY!.match(/../g)!, (x) => parseInt(x, 16));
  const key = crypto.subtle.importKey("raw", secret, "AES-GCM", false, ["encrypt", "decrypt"]);
  const additionalData = new TextEncoder().encode("felicity-session-v1:" + env.FELICITY_USER);
  return {
    async load() {
      const record = read("vendorSession");
      if (!record?.iv || !record?.ciphertext) return null;
      try {
        const data = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: sessionDecode(record.iv), additionalData },
          await key,
          sessionDecode(record.ciphertext),
        );
        const decoded: unknown = JSON.parse(new TextDecoder().decode(data));
        const parsed = sessionSchema.safeParse(decoded);
        return parsed.success ? parsed.data : null;
      } catch (error) {
        logFailure("vendor_session_decrypt_failed", error);
        return null;
      }
    },
    async save(value: Session | null) {
      if (!value) {
        write("vendorSession", null);
        return;
      }
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData },
        await key,
        new TextEncoder().encode(JSON.stringify(value)),
      );
      write("vendorSession", {
        version: 1,
        iv: sessionEncode(iv),
        ciphertext: sessionEncode(new Uint8Array(data)),
      });
    },
  };
}
