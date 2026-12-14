/** Expected application failure; messages remain compatible with the original MCP server. */
export class ConnectorError extends Error {
  override readonly name: string = "ConnectorError";
  constructor(
    message: string,
    readonly code: "access" | "validation" | "provider",
  ) {
    super(message);
  }
}
export const errorMessage = (error: unknown): string =>
  error instanceof ConnectorError
    ? error.message
    : "An unexpected error occurred. Please retry or check provider availability.";

export class ProviderError extends ConnectorError {
  override readonly name = "ProviderError";
  constructor(message: string) {
    super(message, "provider");
  }
}
export class AccessError extends ConnectorError {
  override readonly name = "AccessError";
  constructor(message: string) {
    super(message, "access");
  }
}
export class ValidationError extends ConnectorError {
  override readonly name = "ValidationError";
  constructor(message: string) {
    super(message, "validation");
  }
}
