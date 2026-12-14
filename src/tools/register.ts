import type { McpServer, ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { mcpError } from "../lib/errors.js";
import { redact } from "../services/client.js";

/** The SDK validates the raw shape before invoking the inferred handler. */
export function registerTool<S extends z.ZodRawShape>(
  server: McpServer,
  name: string,
  description: string,
  inputSchema: S,
  fn: (args: z.infer<z.ZodObject<S>>) => unknown,
  write = false,
) {
  const callback = async (args: z.infer<z.ZodObject<S>>): Promise<CallToolResult> => {
    try {
      return { content: [{ type: "text", text: JSON.stringify(redact(await fn(args))) }] };
    } catch (error) {
      return mcpError(error);
    }
  };
  // The SDK's conditional callback type cannot reduce for a generic Zod raw shape.
  // Both sides infer their input from the same S; no runtime conversion is performed.
  return server.registerTool(
    name,
    {
      description,
      inputSchema,
      annotations: {
        readOnlyHint: !write,
        destructiveHint: write,
        idempotentHint: !write,
        openWorldHint: true,
      },
    },
    callback as unknown as ToolCallback<S>,
  );
}
