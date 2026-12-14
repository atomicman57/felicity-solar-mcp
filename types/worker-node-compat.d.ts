/**
 * Minimal Node compatibility surface used by the Worker with nodejs_compat.
 * Keep these declarations local to tsconfig.worker.json: the Worker must not
 * inherit Node globals (process, filesystem paths, or DOM browser APIs).
 * Node builds use the full @types/node declarations instead.
 */
interface ImportMeta {
  readonly url: string;
}
declare module "node:crypto" {
  interface Digest extends Uint8Array {
    toString(encoding?: "hex"): string;
  }
  interface Hash {
    update(data: string): Hash;
    digest(): Digest;
  }
  export function createHash(algorithm: "sha256"): Hash;
  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
  export const constants: { readonly RSA_PKCS1_PADDING: number };
  export function publicEncrypt(
    options: { key: string | Uint8Array; padding: number },
    data: Uint8Array,
  ): Uint8Array & { toString(encoding: "base64"): string };
}
declare module "node:fs/promises" {
  // Only used by the local client's PEM fallback; Workers receive the bundled PEM.
  export function readFile(path: URL): Promise<Uint8Array>;
}
