import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { errorMessage } from "../lib/errors.js";
export function mcpError(error: unknown): CallToolResult {
  return { isError: true, content: [{ type: "text", text: errorMessage(error) }] };
}
