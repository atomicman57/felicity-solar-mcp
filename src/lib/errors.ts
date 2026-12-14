import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
/** Expected application failure; messages remain compatible with the original MCP server. */
export class ConnectorError extends Error {
  override readonly name = "ConnectorError";
  constructor(
    message: string,
    readonly code: "access" | "validation" | "provider",
  ) {
    super(message);
  }
}
export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
export function mcpError(error: unknown): CallToolResult {
  return { isError: true, content: [{ type: "text", text: errorMessage(error) }] };
}

export class ProviderError extends ConnectorError {
  constructor(message: string) {
    super(message, "provider");
  }
}
export class AccessError extends ConnectorError {
  constructor(message: string) {
    super(message, "access");
  }
}
export class ValidationError extends ConnectorError {
  constructor(message: string) {
    super(message, "validation");
  }
}
