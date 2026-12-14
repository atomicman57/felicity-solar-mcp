import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
export interface Env {
  MCP_STORAGE: D1Database;
  SOLAR_STORE: DurableObjectNamespace;
  ASSETS: Fetcher;
  FELICITY_TIMEZONE?: string;
  FELICITY_USER?: string;
  FELICITY_PASS?: string;
  FELICITY_NO_UTILITY_DAYS?: string;
  SESSION_ENCRYPTION_KEY?: string;
  PUBLIC_ORIGIN?: string;
}
export interface StorageEnv extends Env {
  OAUTH_KV: KVNamespace;
}
export interface WorkerEnv extends StorageEnv {
  OAUTH_PROVIDER: OAuthHelpers;
}
export interface GrantProps {
  userId: string;
}
